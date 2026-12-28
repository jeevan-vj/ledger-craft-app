import { decimal } from '../invoices/money';

export const ASSISTANT_DEFAULTS = {
  dailyMessages: 100,
  perMinute: 20,
  previewPerMinute: 60,
  dailyCostUsd: '2.00',
  inputUsdPerMillion: '0.10',
  outputUsdPerMillion: '0.30',
  callReserveUsd: '0.05',
  maxSteps: 4,
  timeoutMs: 30_000,
  retentionDays: 90,
} as const;

/** A running row older than the turn budget plus this margin is treated as timed out. */
export const ASSISTANT_TURN_STALE_MARGIN_MS = 5_000;

export function assistantTurnStaleAfterMs(): number {
  return ASSISTANT_DEFAULTS.timeoutMs + ASSISTANT_TURN_STALE_MARGIN_MS;
}

export type AssistantLimits = {
  dailyMessages: number;
  perMinute: number;
  previewPerMinute: number;
  dailyCostUsd: string;
  inputUsdPerMillion: string;
  outputUsdPerMillion: string;
  callReserveUsd: string;
};

export type AssistantToolDefinition = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};

export type AssistantModelMessage = {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  name?: string;
  /** On an assistant message: the tools it called. A model sees a tool result only when it follows its call. */
  toolCalls?: AssistantToolCall[];
  /** On a tool message: the call it answers. */
  toolCallId?: string;
};

export type AssistantToolCall = { id: string; name: string; arguments: unknown };

export type AssistantModelTurn = {
  text?: string;
  toolCalls: AssistantToolCall[];
  inputTokens: number;
  outputTokens: number;
};

export type AssistantModel = {
  complete(input: {
    messages: AssistantModelMessage[];
    tools: readonly AssistantToolDefinition[];
    signal: AbortSignal;
    untrustedText?: string;
  }): Promise<AssistantModelTurn>;
};

export type AssistantRuntime = {
  model?: AssistantModel;
  now?: Date;
  limits?: Partial<AssistantLimits>;
  maxSteps?: number;
  timeoutMs?: number;
  retentionDays?: number;
};

export function resolveAssistantTurnBudget(runtime?: Pick<AssistantRuntime, 'maxSteps' | 'timeoutMs'>): { maxSteps: number; timeoutMs: number } {
  const requestedSteps = runtime?.maxSteps;
  const requestedTimeout = runtime?.timeoutMs;
  const maxSteps = typeof requestedSteps === 'number' && Number.isFinite(requestedSteps) && requestedSteps >= 1
    ? Math.min(Math.floor(requestedSteps), ASSISTANT_DEFAULTS.maxSteps)
    : ASSISTANT_DEFAULTS.maxSteps;
  const timeoutMs = typeof requestedTimeout === 'number' && Number.isFinite(requestedTimeout) && requestedTimeout >= 1
    ? Math.min(Math.floor(requestedTimeout), ASSISTANT_DEFAULTS.timeoutMs)
    : ASSISTANT_DEFAULTS.timeoutMs;
  return { maxSteps, timeoutMs };
}

export function assistantLimitsFromEnv(env: NodeJS.ProcessEnv = process.env): AssistantLimits {
  const daily = Number(env.ASSISTANT_DAILY_MESSAGES ?? ASSISTANT_DEFAULTS.dailyMessages);
  const perMinute = Number(env.ASSISTANT_PER_MINUTE ?? ASSISTANT_DEFAULTS.perMinute);
  const previewPerMinute = Number(env.ASSISTANT_PREVIEW_PER_MINUTE ?? ASSISTANT_DEFAULTS.previewPerMinute);
  return {
    dailyMessages: Number.isFinite(daily) && daily >= 0 ? Math.floor(daily) : ASSISTANT_DEFAULTS.dailyMessages,
    perMinute: Number.isFinite(perMinute) && perMinute >= 0 ? Math.floor(perMinute) : ASSISTANT_DEFAULTS.perMinute,
    previewPerMinute: Number.isFinite(previewPerMinute) && previewPerMinute >= 0 ? Math.floor(previewPerMinute) : ASSISTANT_DEFAULTS.previewPerMinute,
    dailyCostUsd: env.ASSISTANT_DAILY_COST_USD || ASSISTANT_DEFAULTS.dailyCostUsd,
    inputUsdPerMillion: env.ASSISTANT_INPUT_USD_PER_MILLION || ASSISTANT_DEFAULTS.inputUsdPerMillion,
    outputUsdPerMillion: env.ASSISTANT_OUTPUT_USD_PER_MILLION || ASSISTANT_DEFAULTS.outputUsdPerMillion,
    callReserveUsd: env.ASSISTANT_CALL_RESERVE_USD || ASSISTANT_DEFAULTS.callReserveUsd,
  };
}

export function resolveLimits(runtime?: AssistantRuntime): AssistantLimits {
  return { ...assistantLimitsFromEnv(), ...runtime?.limits };
}

export function tokenCostUsd(inputTokens: number, outputTokens: number, limits: AssistantLimits): string {
  const cost = decimal(inputTokens).mul(limits.inputUsdPerMillion).div('1000000')
    .add(decimal(outputTokens).mul(limits.outputUsdPerMillion).div('1000000'));
  return cost.toFixed(6);
}

export function assistantEnabled(assistant: 'available' | 'unavailable' | undefined): boolean {
  return assistant === 'available';
}
