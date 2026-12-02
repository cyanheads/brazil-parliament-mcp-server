/** Exercise shared HTTP paging, retry, and cache behavior through the public expense tool. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { searchExpensesTool } from '@/mcp-server/tools/definitions/search-expenses.tool.js';
import { success } from './tool-wire.js';

vi.mock('node:timers/promises', () => ({
  setTimeout: (ms: number, value: undefined, options?: { signal?: AbortSignal }) =>
    new Promise((resolve, reject) => {
      const signal = options?.signal;
      if (signal?.aborted) {
        reject(signal.reason);
        return;
      }
      const cancel = () => {
        clearTimeout(timer);
        reject(signal?.reason);
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', cancel);
        resolve(value);
      }, ms);
      signal?.addEventListener('abort', cancel, { once: true });
    }),
}));

const fetchMock = vi.fn<(url: URL, init?: RequestInit) => Promise<Response>>();
const input = { chamber: 'camara', member_id: '8001' } as const;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  fetchMock.mockReset().mockRejectedValue(new Error('Unexpected request'));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('retries a 429 once after the capped Retry-After interval and preserves the final retry advice', async () => {
  fetchMock.mockImplementation(async () =>
    Response.json({}, { status: 429, headers: { 'retry-after': '90' } }),
  );
  const pending = runToolContract(searchExpensesTool, input);
  await vi.advanceTimersByTimeAsync(0);
  expect(vi.getTimerCount()).toBe(1);
  await vi.advanceTimersByTimeAsync(4_999);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  const result = await pending;
  expect(result).toMatchObject({
    isError: true,
    structuredContent: { error: { code: JsonRpcErrorCode.RateLimited, data: { retryAfter: 90 } } },
  });
  expect(JSON.stringify(result.content)).toContain('429');
});

it('does not retry a successful response with an invalid representation', async () => {
  fetchMock.mockResolvedValueOnce(new Response('<html>Not a receipt list</html>'));
  const result = await runToolContract(searchExpensesTool, { ...input, member_id: '8002' });
  expect(result).toMatchObject({
    isError: true,
    structuredContent: { error: { code: JsonRpcErrorCode.ServiceUnavailable } },
  });
  expect(JSON.stringify(result.content)).toContain('Upstream returned HTML');
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('rejects incomplete receipt totals and treats Retry-After on a successful page as informational', async () => {
  fetchMock.mockResolvedValueOnce(
    Response.json({ dados: [] }, { headers: { 'x-total-count': '1', 'retry-after': '90' } }),
  );
  const result = await runToolContract(searchExpensesTool, { ...input, member_id: '8003' });
  expect(result).toMatchObject({
    isError: true,
    structuredContent: { error: { code: JsonRpcErrorCode.ServiceUnavailable } },
  });
  expect(JSON.stringify(result.content)).toContain('inconsistent page rows, links, or totals');
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

it('honors explicit no-store and does not reuse the result on a later call', async () => {
  fetchMock.mockImplementation(async () =>
    Response.json({ dados: [] }, { headers: { 'cache-control': 'public, no-store' } }),
  );
  const request = { ...input, member_id: '8004' };
  const result = success(await runToolContract(searchExpensesTool, request));
  expect(result.data).toMatchObject({ total: 0, items: [] });
  expect(result.text).toContain('brparl_search_members');
  await runToolContract(searchExpensesTool, request);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('cancels independent waiters and aborts shared fetch only when the last waiter cancels', async () => {
  const request = { ...input, member_id: '8005' };
  const first = new AbortController();
  const second = new AbortController();
  const attached = Promise.withResolvers<AbortSignal>();
  fetchMock.mockImplementationOnce((_url, init) => {
    const signal = init?.signal;
    if (!signal) throw new Error('Fetch requires cancellation');
    attached.resolve(signal);
    return new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  });
  const a = runToolContract(searchExpensesTool, request, { context: { signal: first.signal } });
  const b = runToolContract(searchExpensesTool, request, { context: { signal: second.signal } });
  const signal = await attached.promise;

  first.abort();
  expect(await a).toMatchObject({
    isError: true,
    structuredContent: { error: { code: JsonRpcErrorCode.RequestCancelled } },
  });
  expect(signal.aborted).toBe(false);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  second.abort();
  expect(await b).toMatchObject({
    isError: true,
    structuredContent: { error: { code: JsonRpcErrorCode.RequestCancelled } },
  });
  expect(signal.aborted).toBe(true);

  fetchMock.mockResolvedValueOnce(Response.json({ dados: [] }));
  expect(success(await runToolContract(searchExpensesTool, request)).data).toMatchObject({
    total: 0,
  });
  expect(fetchMock).toHaveBeenCalledTimes(2);
});
