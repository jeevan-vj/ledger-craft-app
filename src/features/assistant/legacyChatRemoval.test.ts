import { existsSync, readFileSync } from 'node:fs';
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

  it('drops deleted legacy chat files from the lint allowlist', () => {
    const eslint = source('eslint.config.js');
    const start = eslint.indexOf('const existingTombstoneImporters = [');
    const end = eslint.indexOf('];', start);
    const listed = [...eslint.slice(start, end).matchAll(/"([^"]+)"/g)].map((match) => match[1]);
    const removed = [
      'src/context/SimpleAppContext.tsx',
      'src/services/__tests__/conversationService.simple.test.ts',
      'src/services/__tests__/conversationService.test.ts',
      'src/services/aiConversationService.ts',
      'src/services/conversationService.ts',
    ];

    for (const file of removed) {
      expect(listed).not.toContain(file);
    }
    for (const file of listed) {
      expect(existsSync(resolve(process.cwd(), file)), file).toBe(true);
    }
  });
});
