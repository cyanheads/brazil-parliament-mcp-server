/** Fetch fixtures and wire assertions for parliamentary roster and bill contracts. */
import {
  createFetchMock,
  type FetchMockRoute,
  type runToolContract,
} from '@cyanheads/mcp-ts-core/testing';
import { afterEach, expect } from 'vitest';

export const camara = 'https://dadosabertos.camara.leg.br/api/v2';
export const senado = 'https://legis.senado.leg.br/dadosabertos';

type WireResult = Awaited<ReturnType<typeof runToolContract>>;

export function route(
  url: string,
  body: unknown,
  options: {
    status?: number;
    total?: number;
    query?: Record<string, string>;
    retryAfter?: string;
  } = {},
): FetchMockRoute {
  const headers = new Headers({ 'cache-control': 'no-store' });
  if (options.total !== undefined) headers.set('x-total-count', String(options.total));
  if (options.retryAfter !== undefined) headers.set('retry-after', options.retryAfter);
  return {
    method: 'GET',
    match: (request) => {
      const actual = new URL(request.url);
      return (
        actual.origin + actual.pathname === url &&
        Object.entries(options.query ?? {}).every(
          ([key, value]) => actual.searchParams.get(key) === value,
        )
      );
    },
    respond: Response.json(body, { headers, status: options.status ?? 200 }),
  };
}

let installed: ReturnType<typeof createFetchMock> | undefined;

afterEach(() => {
  installed?.restore();
  installed = undefined;
});

export function upstream(...routes: FetchMockRoute[]) {
  installed = createFetchMock(routes);
  installed.install();
  return installed;
}

export function wireText(result: WireResult): string {
  return result.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n');
}

export function success(result: WireResult, expected: object, text: string[]) {
  expect(result.isError, wireText(result)).not.toBe(true);
  expect(result.structuredContent).toMatchObject(expected);
  const rendered = wireText(result);
  for (const value of text) expect(rendered).toContain(value);
  return rendered;
}
