import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

function source(relativePath: string): string {
  return readFileSync(resolve(process.cwd(), relativePath), 'utf8');
}

describe('legacy chat removal', () => {
  it('keeps the routed assistant and the compatibility chat route', () => {
    const routes = source('src/routes.tsx');
    const app = source('src/context/StableAppContext.tsx');
    const api = source('api/src/modules/ai/ai.routes.ts');

    expect(routes).toContain('AssistantPage');
    expect(routes).toContain('path: "assistant"');
    expect(routes).not.toContain('AIAssistantButton');
    expect(routes).not.toContain('ChatInterface');
    expect(app).not.toContain('conversationManager');
    expect(api).toContain('/ai/assistant');
    expect(api).toContain('/ai/chat');
  });
});
