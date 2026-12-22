import { HTTPException } from 'hono/http-exception';
import { describe, expect, it, vi } from 'vitest';
import {
  AI_CHAT_PROVIDERS,
  AI_DOCUMENT_PROVIDERS,
  aiCapabilities,
  AiProviderConfigError,
  buildAssistantModel,
  buildChatCompleter,
  buildDocumentExtractionProvider,
  buildReceiptScanner,
  createAiRuntime,
  lazyDocumentExtractionProvider,
  resolveChatProvider,
  resolveDocumentProvider,
  type AiRegistryEnv,
} from './provider-registry';

const FOUNDRY_KEY = 'foundry-secret-value-1234';
const DOC_KEY = 'doc-intel-secret-value-5678';
const OPENAI_KEY = 'sk-openai-secret-value-9012';
const SECRETS = [FOUNDRY_KEY, DOC_KEY, OPENAI_KEY];

const FOUNDRY = {
  AZURE_FOUNDRY_ENDPOINT: 'https://kauri.openai.azure.com',
  AZURE_FOUNDRY_API_KEY: FOUNDRY_KEY,
  AZURE_FOUNDRY_CHAT_DEPLOYMENT: 'gpt-4o-mini',
};
const DOC_INTEL = {
  AZURE_DOC_INTEL_ENDPOINT: 'https://kauri-docs.cognitiveservices.azure.com',
  AZURE_DOC_INTEL_API_KEY: DOC_KEY,
};
const FILE = { bytes: new TextEncoder().encode('Kiwi Supplies Ltd\nTotal NZD 115.00'), mimeType: 'text/plain', filename: 'invoice.txt', sha256: 'a'.repeat(64) };
const CONTEXT = { organisationName: 'Kauri Plumbing' };

function workersAi(response: unknown = { response: 'ok' }) {
  return { run: vi.fn(async () => response) };
}

function configMessage(work: () => unknown): string {
  try {
    work();
  } catch (error) {
    expect(error).toBeInstanceOf(AiProviderConfigError);
    const message = (error as Error).message;
    for (const secret of SECRETS) expect(message).not.toContain(secret);
    return message;
  }
  throw new Error('expected a configuration error');
}

const completion = (content: string) => Response.json({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content } }], usage: { prompt_tokens: 3, completion_tokens: 2 } });

describe('provider selection', () => {
  it('defaults both jobs to cloudflare without requiring any variables', () => {
    expect(resolveChatProvider({})).toEqual({ provider: 'cloudflare', explicit: false });
    expect(resolveDocumentProvider({})).toEqual({ provider: 'cloudflare', explicit: false });
    expect(resolveChatProvider({ AI_CHAT_PROVIDER: '  ' })).toEqual({ provider: 'cloudflare', explicit: false });
  });

  it('accepts every registered provider when its configuration is complete', () => {
    const env: AiRegistryEnv = { ...FOUNDRY, ...DOC_INTEL, OPENAI_API_KEY: OPENAI_KEY, AI: workersAi() };
    for (const provider of AI_CHAT_PROVIDERS) {
      expect(resolveChatProvider({ ...env, AI_CHAT_PROVIDER: provider })).toEqual({ provider, explicit: true });
    }
    for (const provider of AI_DOCUMENT_PROVIDERS) {
      expect(resolveDocumentProvider({ ...env, AI_DOCUMENT_PROVIDER: provider })).toEqual({ provider, explicit: true });
    }
    expect(resolveChatProvider({ ...env, AI_CHAT_PROVIDER: ' Azure_Foundry ' }).provider).toBe('azure_foundry');
  });

  it('rejects unknown providers without echoing the configured value', () => {
    expect(configMessage(() => resolveChatProvider({ AI_CHAT_PROVIDER: OPENAI_KEY })))
      .toBe('AI_CHAT_PROVIDER must be one of: cloudflare, azure_foundry, openai');
    expect(configMessage(() => resolveDocumentProvider({ AI_DOCUMENT_PROVIDER: 'azure_foundry' })))
      .toBe('AI_DOCUMENT_PROVIDER must be one of: cloudflare, azure_document_intelligence, openai');
  });

  it.each([
    [{ AI_CHAT_PROVIDER: 'azure_foundry', ...FOUNDRY, AZURE_FOUNDRY_API_KEY: undefined }, 'AZURE_FOUNDRY_API_KEY is required'],
    [{ AI_CHAT_PROVIDER: 'azure_foundry', ...FOUNDRY, AZURE_FOUNDRY_ENDPOINT: undefined }, 'AZURE_FOUNDRY_ENDPOINT is required'],
    [{ AI_CHAT_PROVIDER: 'azure_foundry', ...FOUNDRY, AZURE_FOUNDRY_CHAT_DEPLOYMENT: '' }, 'AZURE_FOUNDRY_CHAT_DEPLOYMENT is required'],
    [{ AI_CHAT_PROVIDER: 'azure_foundry', ...FOUNDRY, AZURE_FOUNDRY_ENDPOINT: 'http://kauri.openai.azure.com' }, 'AZURE_FOUNDRY_ENDPOINT must use https://'],
    [{ AI_CHAT_PROVIDER: 'openai', XAI_API_KEY: 'xai' }, 'OPENAI_API_KEY is required'],
    [{ AI_CHAT_PROVIDER: 'cloudflare', OPENAI_API_KEY: OPENAI_KEY }, 'AI_CHAT_PROVIDER=cloudflare requires the Workers AI binding (AI)'],
  ])('fails closed for an incomplete chat provider (%#)', (env, message) => {
    expect(configMessage(() => resolveChatProvider(env as AiRegistryEnv))).toContain(message);
  });

  it.each([
    [{ AI_DOCUMENT_PROVIDER: 'azure_document_intelligence', ...DOC_INTEL, AZURE_DOC_INTEL_API_KEY: ' ' }, 'AZURE_DOC_INTEL_API_KEY is required'],
    [{ AI_DOCUMENT_PROVIDER: 'azure_document_intelligence', AZURE_DOC_INTEL_API_KEY: DOC_KEY }, 'AZURE_DOC_INTEL_ENDPOINT is required'],
    [{ AI_DOCUMENT_PROVIDER: 'azure_document_intelligence', ...DOC_INTEL, AZURE_DOC_INTEL_API_VERSION: 'v4' }, 'AZURE_DOC_INTEL_API_VERSION must look like'],
    [{ AI_DOCUMENT_PROVIDER: 'openai' }, 'OPENAI_API_KEY is required'],
    [{ AI_DOCUMENT_PROVIDER: 'cloudflare', NODE_ENV: 'production', WORKERS_AI_FAKE: '1' }, 'AI_DOCUMENT_PROVIDER=cloudflare requires the Workers AI binding (AI)'],
  ])('fails closed for an incomplete document provider (%#)', (env, message) => {
    expect(configMessage(() => resolveDocumentProvider(env as AiRegistryEnv))).toContain(message);
  });
});

describe('builders', () => {
  it('keeps the Workers AI assistant by default and has no model without the binding', async () => {
    expect(buildAssistantModel({})).toBeUndefined();
    const ai = workersAi({ response: 'Hello' });
    const model = buildAssistantModel({ AI: ai, ASSISTANT_WORKERS_AI_MODEL: '@cf/test/model' });
    const turn = await model!.complete({ messages: [{ role: 'user', content: 'hi' }], tools: [], signal: new AbortController().signal });
    expect(turn.text).toBe('Hello');
    expect(ai.run).toHaveBeenCalledWith('@cf/test/model', expect.anything(), expect.anything());
  });

  it('builds an Azure AI Foundry assistant model and chat completer', async () => {
    const fetchImpl = vi.fn(async () => completion('Kia ora'));
    const env = { AI_CHAT_PROVIDER: 'azure_foundry', ...FOUNDRY, AI: workersAi() };
    const model = buildAssistantModel(env, { fetchImpl });
    expect((await model!.complete({ messages: [{ role: 'user', content: 'hi' }], tools: [], signal: new AbortController().signal })).text).toBe('Kia ora');
    expect(await buildChatCompleter(env, { fetchImpl })!.complete([{ role: 'user', content: 'hi' }])).toBe('Kia ora');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(String((fetchImpl.mock.calls[0] as unknown[])[0])).toContain('kauri.openai.azure.com/openai/deployments/gpt-4o-mini/chat/completions');
    expect(env.AI.run).not.toHaveBeenCalled();
  });

  it('builds an OpenAI assistant model for AI_CHAT_PROVIDER=openai', async () => {
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => completion('Done'));
    const model = buildAssistantModel({ AI_CHAT_PROVIDER: 'openai', OPENAI_API_KEY: OPENAI_KEY }, { fetchImpl });
    await model!.complete({ messages: [{ role: 'user', content: 'hi' }], tools: [], signal: new AbortController().signal });
    expect(String(fetchImpl.mock.calls[0]![0])).toBe('https://api.openai.com/v1/chat/completions');
    expect(new Headers(fetchImpl.mock.calls[0]![1]?.headers).get('authorization')).toBe(`Bearer ${OPENAI_KEY}`);
    expect(JSON.parse(String(fetchImpl.mock.calls[0]![1]?.body))).toMatchObject({ model: 'gpt-4o-mini' });
  });

  it('keeps the legacy OpenAI-then-xAI chat completer when AI_CHAT_PROVIDER is unset', async () => {
    expect(buildChatCompleter({ AI: workersAi() })).toBeUndefined();
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL) => completion('legacy'));
    expect(await buildChatCompleter({ XAI_API_KEY: 'xai-key' }, { fetchImpl })!.complete([{ role: 'user', content: 'hi' }])).toBe('legacy');
    expect(String(fetchImpl.mock.calls[0]![0])).toBe('https://api.x.ai/v1/chat/completions');
  });

  it('uses only Workers AI for an explicit cloudflare chat selection', async () => {
    const ai = workersAi({ response: 'from workers' });
    const fetchImpl = vi.fn();
    const completer = buildChatCompleter({ AI_CHAT_PROVIDER: 'cloudflare', AI: ai, OPENAI_API_KEY: OPENAI_KEY }, { fetchImpl });
    expect(await completer!.complete([{ role: 'user', content: 'hi' }])).toBe('from workers');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('keeps the legacy receipt scanner selection when AI_DOCUMENT_PROVIDER is unset', () => {
    expect(buildReceiptScanner({})).toBeUndefined();
    expect(buildReceiptScanner({ AI: workersAi() })).toBeDefined();
    expect(buildReceiptScanner({ OPENAI_API_KEY: OPENAI_KEY })).toBeDefined();
  });

  it('never falls back to OpenAI for an explicit cloudflare document selection', async () => {
    const ai = workersAi({ response: { merchantName: 'Kiwi', items: [], confidence: 90 } });
    const fetchImpl = vi.fn();
    const scanner = buildReceiptScanner({ AI_DOCUMENT_PROVIDER: 'cloudflare', AI: ai, OPENAI_API_KEY: OPENAI_KEY }, { fetchImpl });
    const result = await scanner!.scan({ imageBase64: 'abc', contentType: 'image/png' });
    expect(result.provider).toBe('workers-ai');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('builds the Azure Document Intelligence receipt scanner and invoice extractor', () => {
    const env = { AI_DOCUMENT_PROVIDER: 'azure_document_intelligence', ...DOC_INTEL };
    expect(buildReceiptScanner(env)).toBeDefined();
    expect(buildDocumentExtractionProvider(env)).toBeDefined();
  });

  it('keeps INVOICE_IMPORT_AI_PROVIDER when AI_DOCUMENT_PROVIDER is unset', async () => {
    const draft = await buildDocumentExtractionProvider({ NODE_ENV: 'test', INVOICE_IMPORT_AI_PROVIDER: 'mock' }).extractDocument(FILE, CONTEXT);
    expect(draft).toMatchObject({ provider: 'mock', mock: true });
  });

  it('lets an explicit AI_DOCUMENT_PROVIDER win over INVOICE_IMPORT_AI_PROVIDER', () => {
    expect(configMessage(() => buildDocumentExtractionProvider({ NODE_ENV: 'test', INVOICE_IMPORT_AI_PROVIDER: 'mock', AI_DOCUMENT_PROVIDER: 'openai' })))
      .toBe('OPENAI_API_KEY is required');
  });

  it('maps a lazy extraction configuration error to a safe 503', async () => {
    const extractor = lazyDocumentExtractionProvider({ AI_DOCUMENT_PROVIDER: 'azure_document_intelligence', AZURE_DOC_INTEL_ENDPOINT: 'https://kauri-docs.cognitiveservices.azure.com' });
    const error = await Promise.resolve().then(() => extractor.extractDocument(FILE, CONTEXT)).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(HTTPException);
    expect((error as HTTPException).status).toBe(503);
    expect((error as HTTPException).cause).toEqual({ code: 'AI_PROVIDER_MISCONFIGURED' });
    expect((error as HTTPException).message).toBe('AZURE_DOC_INTEL_API_KEY is required');
  });
});

describe('runtime capabilities', () => {
  it('matches the existing worker capabilities when nothing new is configured', () => {
    expect(aiCapabilities({})).toEqual({ ai: 'unavailable', assistant: 'unavailable' });
    expect(aiCapabilities({ AI: workersAi() })).toEqual({ ai: 'available', assistant: 'unavailable' });
    expect(aiCapabilities({ AI: workersAi(), ASSISTANT_ENABLED: '1' })).toEqual({ ai: 'available', assistant: 'available' });
    expect(aiCapabilities({ OPENAI_API_KEY: OPENAI_KEY, ASSISTANT_ENABLED: '1' })).toEqual({ ai: 'available', assistant: 'unavailable' });
  });

  it('reports configured Azure providers as available', () => {
    expect(aiCapabilities({ AI_CHAT_PROVIDER: 'azure_foundry', AI_DOCUMENT_PROVIDER: 'azure_document_intelligence', ASSISTANT_ENABLED: '1', ...FOUNDRY, ...DOC_INTEL }))
      .toEqual({ ai: 'available', assistant: 'available' });
  });

  it('fails closed without throwing or falling back when an explicit provider is incomplete', () => {
    const env: AiRegistryEnv = {
      AI_CHAT_PROVIDER: 'azure_foundry',
      AI_DOCUMENT_PROVIDER: 'azure_document_intelligence',
      ASSISTANT_ENABLED: '1',
      AZURE_FOUNDRY_API_KEY: FOUNDRY_KEY,
      AZURE_DOC_INTEL_API_KEY: DOC_KEY,
      OPENAI_API_KEY: OPENAI_KEY,
      AI: workersAi(),
    };
    const runtime = createAiRuntime(env);
    expect(runtime.assistantModel).toBeUndefined();
    expect(runtime.chatCompleter).toBeUndefined();
    expect(runtime.receiptScanner).toBeUndefined();
    expect(runtime.capabilities).toEqual({ ai: 'unavailable', assistant: 'unavailable' });
    expect(runtime.configErrors).toEqual(['AZURE_FOUNDRY_ENDPOINT is required', 'AZURE_DOC_INTEL_ENDPOINT is required']);
    for (const secret of SECRETS) expect(JSON.stringify(runtime.configErrors)).not.toContain(secret);
  });

  it('reports an unknown provider as unavailable', () => {
    const runtime = createAiRuntime({ AI_CHAT_PROVIDER: 'anthropic', AI: workersAi(), ASSISTANT_ENABLED: '1' });
    expect(runtime.capabilities.assistant).toBe('unavailable');
    expect(runtime.configErrors).toEqual(['AI_CHAT_PROVIDER must be one of: cloudflare, azure_foundry, openai']);
  });
});
