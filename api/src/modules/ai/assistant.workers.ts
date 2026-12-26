import { apiError } from '../../http-error';
import type { AssistantModel, AssistantModelMessage, AssistantModelTurn, AssistantToolCall, AssistantToolDefinition } from './assistant.config';
import { gemmaToolCallsFromText, stripGemmaToolCalls } from './assistant.gemma';
import { ASSISTANT_WORKERS_AI_MODEL, type WorkersAiBinding } from './workers-ai';

const INVALID = 'The assistant returned an unusable response. Nothing was saved.';

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : undefined;
}

function unwrap(response: unknown): Record<string, unknown> {
  const body = asRecord(response) ?? {};
  const result = asRecord(body.result);
  return result ?? body;
}

function argumentsOf(value: unknown): unknown {
  if (typeof value !== 'string') return value ?? {};
  try { return JSON.parse(value) as unknown; } catch { throw apiError(502, 'ASSISTANT_OUTPUT_INVALID', INVALID); }
}

/**
 * The provider sometimes joins the arguments of several calls to one tool: `{"query":"labour"}{"query":"callout"}`.
 * Each object is its own call. Anything that is not whole objects end to end is still an unusable reply.
 */
function argumentObjects(value: unknown): unknown[] {
  if (typeof value !== 'string' || !/\}\s*\{/.test(value)) return [argumentsOf(value)];
  try { return [JSON.parse(value)]; } catch { /* Joined, or broken. */ }
  const found: unknown[] = [];
  let start = 0;
  for (let end = value.indexOf('}'); end >= 0; end = value.indexOf('}', end + 1)) {
    try {
      found.push(JSON.parse(value.slice(start, end + 1)));
      start = end + 1;
    } catch { /* This brace closes something inside the object. */ }
  }
  if (!found.length || value.slice(start).trim()) throw apiError(502, 'ASSISTANT_OUTPUT_INVALID', INVALID);
  return found;
}

function messageOf(body: Record<string, unknown>): Record<string, unknown> | undefined {
  return asRecord(asRecord((body.choices as unknown[] | undefined)?.[0])?.message);
}

function toolCallsOf(body: Record<string, unknown>): AssistantToolCall[] {
  const choice = messageOf(body);
  const direct = body.tool_calls ?? body.toolCalls;
  const nested = choice?.tool_calls ?? choice?.toolCalls;
  const legacy = asRecord(choice?.function_call);
  const calls = Array.isArray(direct) ? direct : Array.isArray(nested) ? nested : legacy ? [legacy] : [];
  return calls.flatMap((call, index) => {
    const record = asRecord(call) ?? {};
    const fn = asRecord(record.function);
    const name = typeof record.name === 'string' ? record.name : typeof fn?.name === 'string' ? fn.name : '';
    const id = typeof record.id === 'string' ? record.id : `call_${index + 1}`;
    return argumentObjects(record.arguments ?? fn?.arguments).map((args, at) => ({ id: at ? `${id.slice(0, 70)}_${at + 1}` : id, name, arguments: args }));
  });
}

function textOf(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (!Array.isArray(value)) return undefined;
  const text = value.map((part) => {
    if (typeof part === 'string') return part;
    const record = asRecord(part);
    return typeof record?.text === 'string' ? record.text : '';
  }).join('');
  return text.length ? text : undefined;
}

function usageOf(body: Record<string, unknown>): { inputTokens: number; outputTokens: number } {
  const usage = asRecord(body.usage) ?? {};
  const input = Number(usage.prompt_tokens ?? usage.input_tokens ?? body.input_tokens ?? 0);
  const output = Number(usage.completion_tokens ?? usage.output_tokens ?? body.output_tokens ?? 0);
  return {
    inputTokens: Number.isFinite(input) && input > 0 ? Math.floor(input) : 0,
    outputTokens: Number.isFinite(output) && output > 0 ? Math.floor(output) : 0,
  };
}

export function workersAiToolRequest(tools: readonly AssistantToolDefinition[]) {
  return {
    tools: tools.map((tool) => ({
      type: 'function' as const,
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      },
    })),
    tool_choice: 'auto' as const,
  };
}

/**
 * The whole request for one step. Gemma's template drops a tool result that does not follow
 * the assistant message that called the tool, and the model then repeats the same call.
 */
export function workersAiAssistantRequest(
  model: string,
  messages: readonly AssistantModelMessage[],
  tools: readonly AssistantToolDefinition[],
) {
  return {
    // A past reply holds its call and what it showed. On the wire those are two messages.
    messages: messages.flatMap((message): AssistantModelMessage[] => (message.toolCalls?.length && message.content
      ? [{ ...message, content: '' }, { role: 'tool', name: message.toolCalls[0].name, toolCallId: message.toolCalls[0].id, content: message.content }]
      : [message])).map(({ role, content, name, toolCalls, toolCallId }) => ({
      role,
      content,
      ...(name ? { name } : {}),
      ...(toolCallId ? { tool_call_id: toolCallId } : {}),
      ...(toolCalls ? {
        tool_calls: toolCalls.map((call) => ({
          id: call.id,
          type: 'function' as const,
          function: { name: call.name, arguments: typeof call.arguments === 'string' ? call.arguments : JSON.stringify(call.arguments ?? {}) },
        })),
      } : {}),
    })),
    ...workersAiToolRequest(tools),
    // Choosing a tool needs no hidden reasoning, which took 15 to 25 seconds on ordinary requests.
    ...(model.includes('/gemma-4') ? { chat_template_kwargs: { enable_thinking: false } } : {}),
  };
}

export function redactAssistantLog(value: string): string {
  return value.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]').slice(0, 500);
}

function assistantDebugEnabled(env: { ASSISTANT_DEBUG?: string; NODE_ENV?: string }): boolean {
  return env.ASSISTANT_DEBUG === '1' && (env.NODE_ENV === 'development' || env.NODE_ENV === 'test');
}

function debugSnippet(text: string): string {
  const hidden = text
    .replace(/<\|tool_call>[\s\S]*?<tool_call\|>/g, '[tool-call]')
    .replace(/call:[A-Za-z_][A-Za-z0-9_]*\{[\s\S]*\}/g, '[tool-call]');
  return redactAssistantLog(hidden).slice(0, 120);
}

export function logAssistantModelTurn(turn: AssistantModelTurn, env: { ASSISTANT_DEBUG?: string; NODE_ENV?: string } = process.env): void {
  if (!assistantDebugEnabled(env)) return;
  const text = turn.text ?? '';
  console.info(JSON.stringify({
    source: 'assistant_model',
    toolCalls: turn.toolCalls.map((call) => call.name),
    textLength: text.length,
    snippet: debugSnippet(text),
  }));
}

function toolNamesOnly(body: Record<string, unknown>): string[] {
  const choice = messageOf(body);
  const direct = body.tool_calls ?? body.toolCalls;
  const nested = choice?.tool_calls ?? choice?.toolCalls;
  const legacy = asRecord(choice?.function_call);
  const calls = Array.isArray(direct) ? direct : Array.isArray(nested) ? nested : legacy ? [legacy] : [];
  return calls.flatMap((call) => {
    const record = asRecord(call) ?? {};
    const fn = asRecord(record.function);
    const name = typeof record.name === 'string' ? record.name : typeof fn?.name === 'string' ? fn.name : '';
    return name ? [name] : [];
  });
}

export function logAssistantParseFailure(response: unknown, env: { ASSISTANT_DEBUG?: string; NODE_ENV?: string } = process.env): void {
  if (!assistantDebugEnabled(env)) return;
  const body = unwrap(response);
  const text = textOf(body.response ?? body.text ?? messageOf(body)?.content) ?? '';
  console.info(JSON.stringify({
    source: 'assistant_model',
    toolCalls: toolNamesOnly(body),
    textLength: text.length,
    snippet: debugSnippet(text),
  }));
}

export function parseWorkersAiAssistantTurn(response: unknown, untrustedText = ''): AssistantModelTurn {
  const body = unwrap(response);
  let toolCalls = toolCallsOf(body);
  let text = textOf(body.response ?? body.text ?? messageOf(body)?.content);
  if (!toolCalls.length && text) {
    const gemma = gemmaToolCallsFromText(text).filter((call) => !untrustedText.includes(call.raw));
    if (gemma.length) {
      toolCalls = gemma.map((call, index) => ({ id: `call_${index + 1}`, name: call.name, arguments: call.arguments }));
      const bare = text.trim().startsWith('call:');
      text = bare ? undefined : stripGemmaToolCalls(text);
    }
  }
  if (!toolCalls.length && text == null) {
    throw apiError(502, 'ASSISTANT_OUTPUT_INVALID', INVALID);
  }
  if (toolCalls.some((call) => !call.name)) {
    throw apiError(502, 'ASSISTANT_OUTPUT_INVALID', INVALID);
  }
  const usage = usageOf(body);
  return { text, toolCalls, ...usage };
}

export function createWorkersAiAssistantModel(
  ai: WorkersAiBinding,
  model = process.env.ASSISTANT_WORKERS_AI_MODEL || ASSISTANT_WORKERS_AI_MODEL,
): AssistantModel {
  return {
    async complete({ messages, tools, signal, untrustedText }) {
      const timedOut = () => apiError(504, 'ASSISTANT_TIMEOUT', 'The assistant took too long. Nothing was saved. Use Invoices to continue.');
      if (signal.aborted) throw timedOut();
      const response = await new Promise<unknown>((resolve, reject) => {
        const onAbort = () => reject(timedOut());
        signal.addEventListener('abort', onAbort, { once: true });
        Promise.resolve(ai.run(model, workersAiAssistantRequest(model, messages, tools), { signal })).then(
          (value) => { signal.removeEventListener('abort', onAbort); resolve(value); },
          (error) => { signal.removeEventListener('abort', onAbort); reject(signal.aborted ? timedOut() : error); },
        );
      });
      try {
        const turn = parseWorkersAiAssistantTurn(response, untrustedText ?? '');
        logAssistantModelTurn(turn);
        return turn;
      } catch (error) {
        logAssistantParseFailure(response);
        throw error;
      }
    },
  };
}
