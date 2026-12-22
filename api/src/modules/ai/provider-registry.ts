import type { ChatCompletionRequest } from '@ledgercraft/contracts';
import type { AiProviderEnv } from '../../env';
import { apiError } from '../../http-error';
import { createExtractionProvider, type ExtractionEnv } from '../invoice-imports/extraction/provider-factory';
import type { InvoiceImportExtractionProvider } from '../invoice-imports/extraction/types';
import type { AssistantModel } from './assistant.config';
import { createWorkersAiAssistantModel } from './assistant.workers';
import {
  azureDocIntelConfigFromEnv,
  createAzureDocumentIntelligenceExtractionProvider,
  createAzureDocumentIntelligenceReceiptScanner,
  type AzureDocIntelOptions,
} from './azure-document-intelligence';
import {
  azureFoundryConfigFromEnv,
  createAzureFoundryAssistantModel,
  createAzureFoundryChatCompleter,
  createOpenAiAssistantModel,
  type AzureFoundryClientOptions,
} from './azure-foundry';
import { AiProviderConfigError, requiredSecret } from './azure-http';
import type { ChatCompleter } from './chat';
import { createOpenAiChatCompleter, createOpenAiReceiptScanner } from './openai';
import type { ReceiptScanner } from './scanner';
import { DEFAULT_WORKERS_AI_TEXT_MODEL, isWorkersAiLimitError, type WorkersAiBinding } from './workers-ai';

export { AiProviderConfigError } from './azure-http';

/**
 * Config-driven AI provider registry, split by job.
 *
 * AI_CHAT_PROVIDER selects the AI Assistant model and /api/ai/chat.
 * AI_DOCUMENT_PROVIDER selects receipt scanning and invoice-import extraction.
 *
 * Unset values keep the existing behaviour exactly ("cloudflare" by default):
 * the assistant uses the Workers AI binding, /api/ai/chat uses OPENAI_API_KEY then
 * XAI_API_KEY, and documents use OpenAI, then xAI, then Workers AI (honouring
 * INVOICE_IMPORT_AI_PROVIDER). An explicit selection uses only that provider and
 * fails closed when its configuration is incomplete. Errors name variables, never values.
 *
 * To add a provider (for example Anthropic or Gemini), add its id to the list and
 * one entry to the matching definition map below.
 */

export const AI_CHAT_PROVIDERS = ['cloudflare', 'azure_foundry', 'openai'] as const;
export const AI_DOCUMENT_PROVIDERS = ['cloudflare', 'azure_document_intelligence', 'openai'] as const;

export type AiChatProvider = typeof AI_CHAT_PROVIDERS[number];
export type AiDocumentProvider = typeof AI_DOCUMENT_PROVIDERS[number];
export type DocumentExtractionProvider = InvoiceImportExtractionProvider;
export type Availability = 'available' | 'unavailable';

export type AiRegistryEnv = AiProviderEnv & ExtractionEnv & {
  ASSISTANT_ENABLED?: string;
  ASSISTANT_WORKERS_AI_MODEL?: string;
};

export type AiProviderBuildOptions = {
  fetchImpl?: typeof fetch;
  azureFoundry?: AzureFoundryClientOptions;
  azureDocumentIntelligence?: AzureDocIntelOptions;
};

export type ProviderSelection<T extends string> = { provider: T; explicit: boolean };

type ChatProviderDefinition = {
  /** Throws AiProviderConfigError when an explicit selection is incomplete. */
  validate(env: AiRegistryEnv): void;
  assistantModel(env: AiRegistryEnv, options: AiProviderBuildOptions): AssistantModel | undefined;
  chatCompleter(env: AiRegistryEnv, options: AiProviderBuildOptions): ChatCompleter | undefined;
};

type DocumentProviderDefinition = {
  validate(env: AiRegistryEnv): void;
  receiptScanner(env: AiRegistryEnv, options: AiProviderBuildOptions): ReceiptScanner | undefined;
  extractionProvider(env: AiRegistryEnv, options: AiProviderBuildOptions): DocumentExtractionProvider;
};

function production(env: AiRegistryEnv): boolean {
  return env.NODE_ENV === 'production' || env.APP_ENV === 'production';
}

function requireWorkersAi(env: AiRegistryEnv, variable: string): void {
  if (!env.AI) throw new AiProviderConfigError(`${variable}=cloudflare requires the Workers AI binding (AI)`);
}

/** /api/ai/chat over the Workers AI binding, used only for an explicit AI_CHAT_PROVIDER=cloudflare. */
export function createWorkersAiChatCompleter(ai: WorkersAiBinding, model = DEFAULT_WORKERS_AI_TEXT_MODEL): ChatCompleter {
  return {
    async complete(messages: ChatCompletionRequest['messages']) {
      let response: unknown;
      try {
        response = await ai.run(model, { messages, max_tokens: 500, temperature: 0.3 });
      } catch (error) {
        if (isWorkersAiLimitError(error)) throw apiError(429, 'AI_RATE_LIMITED', 'Cloudflare Workers AI is rate limiting requests. Try again later.');
        throw apiError(502, 'AI_ERROR', 'Chat completion failed');
      }
      const content = (response as { response?: unknown } | null)?.response;
      if (typeof content !== 'string') throw apiError(502, 'AI_ERROR', 'Chat completion returned no content');
      return content;
    },
  };
}

const CHAT_PROVIDERS: Record<AiChatProvider, ChatProviderDefinition> = {
  cloudflare: {
    validate: (env) => requireWorkersAi(env, 'AI_CHAT_PROVIDER'),
    assistantModel: (env) => env.AI ? createWorkersAiAssistantModel(env.AI, env.ASSISTANT_WORKERS_AI_MODEL || undefined) : undefined,
    chatCompleter: (env) => env.AI ? createWorkersAiChatCompleter(env.AI) : undefined,
  },
  azure_foundry: {
    validate: (env) => { azureFoundryConfigFromEnv(env); },
    assistantModel: (env, options) => createAzureFoundryAssistantModel(env, { fetchImpl: options.fetchImpl, ...options.azureFoundry }),
    chatCompleter: (env, options) => createAzureFoundryChatCompleter(env, { fetchImpl: options.fetchImpl, ...options.azureFoundry }),
  },
  openai: {
    validate: (env) => { requiredSecret(env.OPENAI_API_KEY, 'OPENAI_API_KEY'); },
    assistantModel: (env, options) => createOpenAiAssistantModel(requiredSecret(env.OPENAI_API_KEY, 'OPENAI_API_KEY'), { fetchImpl: options.fetchImpl }),
    chatCompleter: (env, options) => createOpenAiChatCompleter({ openAiApiKey: requiredSecret(env.OPENAI_API_KEY, 'OPENAI_API_KEY'), fetchImpl: options.fetchImpl }),
  },
};

const DOCUMENT_PROVIDERS: Record<AiDocumentProvider, DocumentProviderDefinition> = {
  cloudflare: {
    validate: (env) => {
      if (!env.AI && !(env.WORKERS_AI_FAKE === '1' && !production(env))) requireWorkersAi(env, 'AI_DOCUMENT_PROVIDER');
    },
    receiptScanner: (env) => env.AI
      ? createOpenAiReceiptScanner({ env: { AI: env.AI, WORKERS_AI_MODEL: env.WORKERS_AI_MODEL }, workersAiOnly: true })
      : undefined,
    extractionProvider: (env, options) => createExtractionProvider({
      env: { ...env, INVOICE_IMPORT_AI_PROVIDER: 'workers-ai' }, fetchImpl: options.fetchImpl,
    }),
  },
  azure_document_intelligence: {
    validate: (env) => { azureDocIntelConfigFromEnv(env); },
    receiptScanner: (env, options) => createAzureDocumentIntelligenceReceiptScanner(env, { fetchImpl: options.fetchImpl, ...options.azureDocumentIntelligence }),
    extractionProvider: (env, options) => createAzureDocumentIntelligenceExtractionProvider(env, { fetchImpl: options.fetchImpl, ...options.azureDocumentIntelligence }),
  },
  openai: {
    validate: (env) => { requiredSecret(env.OPENAI_API_KEY, 'OPENAI_API_KEY'); },
    receiptScanner: (env, options) => createOpenAiReceiptScanner({
      openAiApiKey: requiredSecret(env.OPENAI_API_KEY, 'OPENAI_API_KEY'), fetchImpl: options.fetchImpl,
    }),
    extractionProvider: (env, options) => createExtractionProvider({
      env: { ...env, INVOICE_IMPORT_AI_PROVIDER: 'openai' }, fetchImpl: options.fetchImpl,
    }),
  },
};

function select<T extends string>(raw: string | undefined, variable: string, known: readonly T[], fallback: T): ProviderSelection<T> {
  const value = raw?.trim().toLowerCase();
  if (!value) return { provider: fallback, explicit: false };
  const provider = known.find((candidate) => candidate === value);
  // The unknown value is not echoed: it may be a secret pasted into the wrong variable.
  if (!provider) throw new AiProviderConfigError(`${variable} must be one of: ${known.join(', ')}`);
  return { provider, explicit: true };
}

/** Resolves AI_CHAT_PROVIDER and validates an explicit selection's required variables. */
export function resolveChatProvider(env: AiRegistryEnv): ProviderSelection<AiChatProvider> {
  const selection = select(env.AI_CHAT_PROVIDER, 'AI_CHAT_PROVIDER', AI_CHAT_PROVIDERS, 'cloudflare');
  if (selection.explicit) CHAT_PROVIDERS[selection.provider].validate(env);
  return selection;
}

/** Resolves AI_DOCUMENT_PROVIDER and validates an explicit selection's required variables. */
export function resolveDocumentProvider(env: AiRegistryEnv): ProviderSelection<AiDocumentProvider> {
  const selection = select(env.AI_DOCUMENT_PROVIDER, 'AI_DOCUMENT_PROVIDER', AI_DOCUMENT_PROVIDERS, 'cloudflare');
  if (selection.explicit) DOCUMENT_PROVIDERS[selection.provider].validate(env);
  return selection;
}

/** AI Assistant model, or undefined when the default provider has nothing configured. */
export function buildAssistantModel(env: AiRegistryEnv, options: AiProviderBuildOptions = {}): AssistantModel | undefined {
  const { provider } = resolveChatProvider(env);
  return CHAT_PROVIDERS[provider].assistantModel(env, options);
}

/** /api/ai/chat completer. The unset default keeps the existing OpenAI-then-xAI completer. */
export function buildChatCompleter(env: AiRegistryEnv, options: AiProviderBuildOptions = {}): ChatCompleter | undefined {
  const selection = resolveChatProvider(env);
  if (!selection.explicit) {
    return env.OPENAI_API_KEY?.trim() || env.XAI_API_KEY?.trim() ? createOpenAiChatCompleter({ env, fetchImpl: options.fetchImpl }) : undefined;
  }
  return CHAT_PROVIDERS[selection.provider].chatCompleter(env, options);
}

/** /api/ai/receipt-scan scanner. The unset default keeps OpenAI, then xAI, then Workers AI. */
export function buildReceiptScanner(env: AiRegistryEnv, options: AiProviderBuildOptions = {}): ReceiptScanner | undefined {
  const selection = resolveDocumentProvider(env);
  if (!selection.explicit) {
    return env.OPENAI_API_KEY?.trim() || env.XAI_API_KEY?.trim() || env.AI ? createOpenAiReceiptScanner({ env, fetchImpl: options.fetchImpl }) : undefined;
  }
  return DOCUMENT_PROVIDERS[selection.provider].receiptScanner(env, options);
}

/**
 * Invoice-import extraction. The unset default is the existing factory, so
 * INVOICE_IMPORT_AI_PROVIDER keeps working. An explicit AI_DOCUMENT_PROVIDER wins.
 */
export function buildDocumentExtractionProvider(env: AiRegistryEnv, options: AiProviderBuildOptions = {}): DocumentExtractionProvider {
  const selection = resolveDocumentProvider(env);
  if (!selection.explicit) return createExtractionProvider({ env, fetchImpl: options.fetchImpl });
  return DOCUMENT_PROVIDERS[selection.provider].extractionProvider(env, options);
}

/**
 * Resolves the extraction provider per call, so configuration is read at request time and
 * an incomplete explicit provider becomes a 503 with a safe message instead of a crash.
 */
export function lazyDocumentExtractionProvider(env: AiRegistryEnv, options: AiProviderBuildOptions = {}): DocumentExtractionProvider {
  return {
    extractDocument(file, context) {
      let provider: DocumentExtractionProvider;
      try {
        provider = buildDocumentExtractionProvider(env, options);
      } catch (error) {
        if (error instanceof AiProviderConfigError) throw apiError(503, 'AI_PROVIDER_MISCONFIGURED', error.message);
        throw error;
      }
      return provider.extractDocument(file, context);
    },
  };
}

function attempt<T>(build: () => T, errors: string[]): T | undefined {
  try {
    return build();
  } catch (error) {
    if (error instanceof AiProviderConfigError) {
      errors.push(error.message);
      return undefined;
    }
    throw error;
  }
}

export type AiRuntime = {
  assistantModel?: AssistantModel;
  chatCompleter?: ChatCompleter;
  receiptScanner?: ReceiptScanner;
  invoiceImportExtractor: DocumentExtractionProvider;
  capabilities: { ai: Availability; assistant: Availability };
  /** Safe configuration messages (variable names only) for operator logs. */
  configErrors: string[];
};

/**
 * Builds every AI dependency for one request scope. Never throws on configuration:
 * an incomplete explicit provider is reported as unavailable (fail closed, no fallback).
 */
export function createAiRuntime(env: AiRegistryEnv, options: AiProviderBuildOptions = {}): AiRuntime {
  const configErrors: string[] = [];
  const assistantModel = attempt(() => buildAssistantModel(env, options), configErrors);
  const chatCompleter = attempt(() => buildChatCompleter(env, options), configErrors);
  const receiptScanner = attempt(() => buildReceiptScanner(env, options), configErrors);
  return {
    assistantModel,
    chatCompleter,
    receiptScanner,
    invoiceImportExtractor: lazyDocumentExtractionProvider(env, options),
    capabilities: {
      ai: receiptScanner ? 'available' : 'unavailable',
      assistant: env.ASSISTANT_ENABLED === '1' && assistantModel ? 'available' : 'unavailable',
    },
    configErrors: [...new Set(configErrors)],
  };
}

/** Health-check capabilities. Never throws; an incomplete explicit provider is unavailable. */
export function aiCapabilities(env: AiRegistryEnv): AiRuntime['capabilities'] {
  return createAiRuntime(env).capabilities;
}
