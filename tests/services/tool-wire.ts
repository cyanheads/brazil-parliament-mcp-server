/** Assertions for the structured and Markdown surfaces of a public tool call. */
import type { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect } from 'vitest';

export function success(result: Awaited<ReturnType<typeof runToolContract>>) {
  expect(result.isError).not.toBe(true);
  const text = result.content
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('\n');
  expect(text).not.toBe('');
  return { data: result.structuredContent, text };
}
