/** Tests pagination through the HTTP boundary with controllable page completion. */
import { setImmediate as advanceTurn } from 'node:timers/promises';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { camaraPages } from '@/services/shared/camara-pages.js';

const path = '/deputados/8001/despesas';

function pageResponse(page: number, count?: number, nextPage = page < 6 ? page + 1 : undefined) {
  const offset = (page - 1) * 100;
  const length = page === 6 ? 1 : 100;
  return Response.json(
    {
      dados: Array.from({ length }, (_, index) => offset + index + 1),
      links:
        nextPage === undefined
          ? []
          : [
              {
                rel: 'next',
                href: `https://dadosabertos.camara.leg.br/api/v2${path}?pagina=${nextPage}&itens=100`,
              },
            ],
    },
    { headers: count === undefined ? {} : { 'x-total-count': String(count) } },
  );
}

async function runUntilStarted(started: number[], count: number) {
  for (let turn = 0; turn < 12 && started.length < count; turn++) await advanceTurn();
}

afterEach(() => vi.unstubAllGlobals());

it('parallelizes known pages within the four-request budget and preserves page order', async () => {
  const started: number[] = [];
  const deferred = new Map<number, (response: Response) => void>();
  let releaseAll = false;
  vi.stubGlobal('fetch', (url: URL) => {
    const page = Number(url.searchParams.get('pagina'));
    started.push(page);
    if (page === 1 || releaseAll) return Promise.resolve(pageResponse(page, 501));
    return new Promise<Response>((resolve) => deferred.set(page, resolve));
  });

  const pending = camaraPages(createMockContext(), path, {}, (row) => row);
  try {
    await runUntilStarted(started, 5);
    expect(started).toEqual([1, 2, 3, 4, 5]);
    for (const page of [5, 4, 3, 2]) deferred.get(page)?.(pageResponse(page, 501));
    await runUntilStarted(started, 6);
    expect(started).toEqual([1, 2, 3, 4, 5, 6]);
    deferred.get(6)?.(pageResponse(6, 501));
    await expect(pending).resolves.toMatchObject({
      items: Array.from({ length: 501 }, (_, index) => index + 1),
      total: 501,
    });
  } finally {
    releaseAll = true;
    for (const [page, resolve] of deferred) resolve(pageResponse(page, 501));
    await pending;
  }
});

it('follows an unknown total one link at a time until the count becomes known', async () => {
  const started: number[] = [];
  let completeSecond = () => {};
  vi.stubGlobal('fetch', (url: URL) => {
    const page = Number(url.searchParams.get('pagina'));
    started.push(page);
    if (page !== 2) return Promise.resolve(pageResponse(page));
    return new Promise<Response>((resolve) => {
      completeSecond = () => resolve(pageResponse(2));
    });
  });
  const pending = camaraPages(createMockContext(), path, {}, (row) => row);
  try {
    await runUntilStarted(started, 2);
    expect(started).toEqual([1, 2]);
  } finally {
    completeSecond();
    await pending;
  }
  await expect(pending).resolves.toMatchObject({ total: 501 });
  expect(started).toEqual([1, 2, 3, 4, 5, 6]);
});

it('rejects a changed total even when each parallel response is internally consistent', async () => {
  vi.stubGlobal('fetch', async (url: URL) => {
    const page = Number(url.searchParams.get('pagina'));
    return pageResponse(page, page === 3 ? 502 : 501);
  });
  await expect(camaraPages(createMockContext(), path, {}, (row) => row)).rejects.toMatchObject({
    code: JsonRpcErrorCode.ServiceUnavailable,
  });
});
