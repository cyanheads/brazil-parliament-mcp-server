/** @fileoverview Newest-first date segments and complete bill associations in Câmara. */
import type { Context } from '@cyanheads/mcp-ts-core';
import { serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import type { BillRow } from '../bills/bill-record.js';
import { camaraGet } from '../parliament-client.js';
import { camaraPage } from '../shared/camara-pages.js';
import { cachedProjection } from '../shared/projection-cache.js';
import { camaraVoteCollection, camaraVoteRow } from './vote-records.js';
import type { VoteRow } from './vote-row.js';

const sort = { ordenarPor: 'dataHoraRegistro', ordem: 'desc' };
const size = 100;

async function segment(
  ctx: Context,
  query: { dataInicio: string; dataFim: string; idOrgao?: string | undefined },
  offset: number,
  limit: number,
  signal: AbortSignal,
) {
  const load = (page: number) =>
    camaraPage(ctx, '/votacoes', { ...sort, ...query }, camaraVoteRow, { page, size, signal });
  const first = await load(1);
  const total = first.total;
  if (total === null) {
    // With no total header, the validated links are the only way to count the segment.
    let current = first;
    let count = 0;
    const items: VoteRow[] = [];
    for (;;) {
      if (
        current.total !== null &&
        current.nextPage === null &&
        current.total !== count + current.items.length
      ) {
        throw serviceUnavailable('Câmara /votacoes returned inconsistent page counts.');
      }
      const start = Math.max(0, offset - count);
      const end = Math.max(0, offset - count + limit);
      items.push(...current.items.slice(start, end));
      count += current.items.length;
      if (current.nextPage === null) return { total: count, items };
      current = await load(current.nextPage);
    }
  }
  if (offset >= total || limit === 0) return { total, items: [] };
  const end = Math.min(offset + limit, total);
  const firstIndex = Math.floor(offset / size) + 1;
  const lastIndex = Math.floor((end - 1) / size) + 1;
  const [initial, following] = await Promise.all([
    firstIndex === 1 ? first : load(firstIndex),
    lastIndex > firstIndex ? load(lastIndex) : undefined,
  ]);
  for (const [page, index] of [
    [initial, firstIndex],
    [following, lastIndex],
  ] as const) {
    if (!page) continue;
    const previous = (index - 1) * size;
    if (
      (page.total !== null && page.total !== total) ||
      page.items.length !== Math.min(size, total - previous) ||
      (page.nextPage !== null) !== previous + page.items.length < total
    ) {
      throw serviceUnavailable('Câmara /votacoes returned inconsistent page counts.');
    }
  }
  const start = offset % size;
  return {
    total,
    items: [...initial.items, ...(following?.items ?? [])].slice(start, start + end - offset),
  };
}

/** Page nonoverlapping calendar-year ranges in newest-first order. */
export async function camaraDateVotes(
  ctx: Context,
  start: string,
  end: string,
  body: string | undefined,
  offset: number,
  limit: number,
  signal: AbortSignal,
) {
  const items: VoteRow[] = [];
  let total = 0;
  for (let year = Number(end.slice(0, 4)); year >= Number(start.slice(0, 4)); year--) {
    const prefix = String(year).padStart(4, '0');
    const from = `${prefix}-01-01`;
    const through = `${prefix}-12-31`;
    const page = await segment(
      ctx,
      {
        dataInicio: start > from ? start : from,
        dataFim: end < through ? end : through,
        idOrgao: body,
      },
      Math.max(0, offset - total),
      limit - items.length,
      signal,
    );
    total += page.total;
    items.push(...page.items);
  }
  return { items, total };
}

/** Read the full Câmara association list, including votes on affecting procedures. */
export function camaraBillVotes(ctx: Context, bill: BillRow, signal: AbortSignal) {
  const path = `/proposicoes/${bill.id}/votacoes`;
  return cachedProjection(`votes:camara:bill:${bill.id}`, signal, async (signal) => {
    const { data, headers } = await camaraGet(ctx, path, sort, { signal });
    return { data: camaraVoteCollection(data, camaraVoteRow, `Câmara ${path}`), headers };
  });
}
