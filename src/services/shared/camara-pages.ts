/** Validates Câmara pagination metadata and projects returned rows. */
import { type Context, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { camaraGet, type ParliamentQuery, startOperation } from '../parliament-client.js';
import { camaraBase } from './parliament-wire.js';
import { projectionFreshness } from './projection-cache.js';

const envelopeSchema = z.object({
  dados: z.array(z.unknown()),
  links: z.array(z.object({ rel: z.string(), href: z.string() })).optional(),
});
const positiveInteger = /^[1-9]\d*$/;
const pageSize = 100;
const maxConcurrentPages = 4;

interface ReadOptions {
  bypass?: boolean;
  signal?: AbortSignal;
}

function inconsistentPage() {
  return new McpError(
    JsonRpcErrorCode.ServiceUnavailable,
    'Câmara returned inconsistent page rows, links, or totals.',
  );
}

function readNext(href: string, path: string, page: number, size: number): number {
  const url = URL.parse(href, camaraBase + path);
  const next = url?.searchParams.get('pagina');
  if (
    !url ||
    url.origin !== new URL(camaraBase).origin ||
    url.pathname !== new URL(camaraBase + path).pathname ||
    url.username ||
    url.password ||
    !next ||
    !positiveInteger.test(next) ||
    Number(next) !== page + 1 ||
    !Number.isSafeInteger(Number(next)) ||
    (url.searchParams.has('itens') && Number(url.searchParams.get('itens')) !== size)
  ) {
    throw inconsistentPage();
  }
  return Number(next);
}

/** Fetches one page and validates its next link without following its URL. */
export async function camaraPage<T>(
  ctx: Context,
  path: string,
  query: ParliamentQuery,
  decode: (row: unknown) => T,
  options: ReadOptions & { page: number; size: number },
): Promise<{ items: T[]; total: number | null; nextPage: number | null; headers: Headers }> {
  const { page, size, signal, bypass } = options;
  const { data, headers } = await camaraGet(
    ctx,
    path,
    { ...query, pagina: page, itens: size },
    {
      ...(signal && { signal }),
      ...(bypass && { cache: 'bypass' }),
    },
  );
  const envelope = envelopeSchema.safeParse(data);
  if (!envelope.success) {
    throw new McpError(
      JsonRpcErrorCode.ServiceUnavailable,
      'Câmara returned an invalid list envelope.',
    );
  }

  const { dados, links } = envelope.data;
  const countHeader = headers.get('x-total-count');
  const total = countHeader === null ? null : Number(countHeader);
  if (
    total !== null &&
    (!/^(?:0|[1-9]\d*)$/.test(countHeader ?? '') || !Number.isSafeInteger(total))
  ) {
    throw inconsistentPage();
  }

  const nextLinks = links?.filter((link) => link.rel === 'next') ?? [];
  if (nextLinks.length > 1) throw inconsistentPage();
  const next = nextLinks[0];
  const nextPage = next ? readNext(next.href, path, page, size) : null;
  if (nextPage !== null && dados.length !== size) throw inconsistentPage();

  if (total !== null) {
    const offset = (page - 1) * size;
    if (
      dados.length !== Math.max(0, Math.min(size, total - offset)) ||
      (nextPage !== null) !== offset + dados.length < total
    )
      throw inconsistentPage();
  }
  return { items: dados.map(decode), total, nextPage, headers };
}

/** Exhausts locally constructed pages, returning the verified complete count. */
export async function camaraPages<T>(
  ctx: Context,
  path: string,
  query: ParliamentQuery,
  decode: (row: unknown) => T,
  options?: ReadOptions,
): Promise<{ items: T[]; total: number; headers: Headers }> {
  const signal = options?.signal ?? startOperation(ctx);
  const read = (page: number, readSignal = signal) =>
    camaraPage(ctx, path, query, decode, { ...options, page, size: pageSize, signal: readSignal });
  let current = await read(1);
  const headers = new Headers(current.headers);
  const items: T[] = [];
  const append = (page: typeof current) => {
    items.push(...page.items);
    const existing = projectionFreshness(headers);
    const incoming = projectionFreshness(page.headers);
    const directive =
      existing === 'no-store' || incoming === 'no-store'
        ? 'no-store'
        : existing === 'no-cache' || incoming === 'no-cache'
          ? 'no-cache'
          : `max-age=${Math.min(existing, incoming)}`;
    headers.set('cache-control', directive);
    headers.delete('age');
  };

  append(current);
  while (current.total === null && current.nextPage !== null) {
    current = await read(current.nextPage);
    append(current);
  }
  if (current.total === null) return { items, total: items.length, headers };

  const total = current.total;
  const last = Math.ceil(total / pageSize);
  for (let first = current.nextPage ?? last + 1; first <= last; first += maxConcurrentPages) {
    const controller = new AbortController();
    const batchSignal = AbortSignal.any([signal, controller.signal]);
    const batch = await Promise.allSettled(
      Array.from({ length: Math.min(maxConcurrentPages, last - first + 1) }, async (_, index) => {
        const page = first + index;
        try {
          const rows = await read(page, batchSignal);
          if (
            (rows.total !== null && rows.total !== total) ||
            rows.items.length !== Math.min(pageSize, total - (page - 1) * pageSize) ||
            rows.nextPage !== (page < last ? page + 1 : null)
          ) {
            throw inconsistentPage();
          }
          return rows;
        } catch (error) {
          controller.abort(error);
          throw error;
        }
      }),
    );
    controller.signal.throwIfAborted();
    for (const result of batch) {
      if (result.status === 'rejected') throw result.reason;
      append(result.value);
    }
  }
  if (items.length !== total) throw inconsistentPage();
  return { items, total, headers };
}
