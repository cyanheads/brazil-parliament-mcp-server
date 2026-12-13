/** @fileoverview Newest-first date segments and complete bill associations in Câmara. */
import type { Context } from '@cyanheads/mcp-ts-core';
import { serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import type { BillRow } from '../bills/bill-record.js';
import { camaraGet } from '../parliament-client.js';
import { camaraPage } from '../shared/camara-pages.js';
import { plusMonths } from '../shared/parliament-wire.js';
import { cachedProjection } from '../shared/projection-cache.js';
import { camaraVoteCollection, camaraVoteRow } from './vote-records.js';
import type { VoteRow } from './vote-row.js';

// Câmara `/votacoes` treats `dataFim` as midnight (`00:00:00`), dropping end-day votes unless
// queried through the following day. Ordering by `data` keeps rows strictly monotonic by calendar
// day so leading next-day rows can be skipped before computing totals and offsets.
const dateSort = { ordenarPor: 'data', ordem: 'desc' };
const billSort = { ordenarPor: 'dataHoraRegistro', ordem: 'desc' };
const size = 100;

function shiftDay(isoDate: string, days: number): string {
  const day = new Date(`${isoDate}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}

function nextDay(isoDate: string): string {
  return shiftDay(isoDate, 1);
}

function laterDate(a: string, b: string): string {
  return a > b ? a : b;
}

function earlierDate(a: string, b: string): string {
  return a < b ? a : b;
}

async function segment(
  ctx: Context,
  segStart: string,
  segEnd: string,
  body: string | undefined,
  offset: number,
  limit: number,
  signal: AbortSignal,
) {
  const query = {
    ...dateSort,
    dataInicio: segStart,
    dataFim: nextDay(segEnd),
    ...(body !== undefined && { idOrgao: body }),
  };
  type LoadedPage = Awaited<ReturnType<typeof camaraPage<VoteRow>>>;
  const pages = new Map<number, LoadedPage>();
  const load = async (page: number): Promise<LoadedPage> => {
    const cached = pages.get(page);
    if (cached) return cached;
    const loaded = await camaraPage(ctx, '/votacoes', query, camaraVoteRow, {
      page,
      size,
      signal,
    });
    pages.set(page, loaded);
    return loaded;
  };
  const validatePage = (page: LoadedPage, index: number, rawTotal: number) => {
    const previous = (index - 1) * size;
    if (
      (page.total !== null && page.total !== rawTotal) ||
      page.items.length !== Math.min(size, rawTotal - previous) ||
      (page.nextPage !== null) !== previous + page.items.length < rawTotal
    ) {
      throw serviceUnavailable('Câmara /votacoes returned inconsistent page counts.');
    }
  };

  const first = await load(1);
  const rawTotal = first.total;
  if (rawTotal === null) {
    // With no total header, the validated links are the only way to count the segment.
    let current = first;
    let rawCount = 0;
    let matchedCount = 0;
    const items: VoteRow[] = [];
    for (;;) {
      if (
        current.total !== null &&
        current.nextPage === null &&
        current.total !== rawCount + current.items.length
      ) {
        throw serviceUnavailable('Câmara /votacoes returned inconsistent page counts.');
      }
      const inRange = current.items.filter((row) => row.date >= segStart && row.date <= segEnd);
      const start = Math.max(0, offset - matchedCount);
      const end = Math.max(0, offset - matchedCount + limit);
      items.push(...inRange.slice(start, end));
      matchedCount += inRange.length;
      rawCount += current.items.length;
      if (current.nextPage === null) return { total: matchedCount, items };
      current = await load(current.nextPage);
    }
  }
  if (rawTotal === 0) return { total: 0, items: [] };

  // Skip leading rows from `nextDay(segEnd)`; page 1 is reused from the local map.
  let skip = 0;
  let scanPage = 1;
  for (;;) {
    const current = await load(scanPage);
    if (scanPage > 1) validatePage(current, scanPage, rawTotal);
    const firstInRange = current.items.findIndex((row) => row.date <= segEnd);
    if (firstInRange !== -1) {
      skip += firstInRange;
      break;
    }
    skip += current.items.length;
    if (current.nextPage === null) break;
    scanPage = current.nextPage;
  }

  const matchedTotal = rawTotal - skip;
  if (offset >= matchedTotal || limit === 0) return { total: matchedTotal, items: [] };
  const end = Math.min(offset + limit, matchedTotal);
  const rawStart = skip + offset;
  const rawEnd = skip + end;
  const firstIndex = Math.floor(rawStart / size) + 1;
  const lastIndex = Math.floor((rawEnd - 1) / size) + 1;
  const [initial, following] = await Promise.all([
    load(firstIndex),
    lastIndex > firstIndex ? load(lastIndex) : undefined,
  ]);
  validatePage(initial, firstIndex, rawTotal);
  if (following) validatePage(following, lastIndex, rawTotal);
  const start = rawStart % size;
  const items = [...initial.items, ...(following?.items ?? [])].slice(
    start,
    start + (rawEnd - rawStart),
  );
  if (items.some((row) => row.date > segEnd || row.date < segStart)) {
    throw serviceUnavailable('Câmara /votacoes returned rows outside the requested date order.');
  }
  return { total: matchedTotal, items };
}

/** Page nonoverlapping ranges (at most 3 calendar months including nextDay) newest-first. */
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
    const yearStart = laterDate(start, from);
    let chunkEnd = earlierDate(end, through);
    while (chunkEnd >= yearStart) {
      // Câmara `/votacoes` rejects spans over 3 months; keep `chunkStart..nextDay(chunkEnd)` <= 3 months.
      const minStart = plusMonths(new Date(`${nextDay(chunkEnd)}T00:00:00Z`), -3)
        .toISOString()
        .slice(0, 10);
      const chunkStart = laterDate(yearStart, minStart);
      const page = await segment(
        ctx,
        chunkStart,
        chunkEnd,
        body,
        Math.max(0, offset - total),
        limit - items.length,
        signal,
      );
      total += page.total;
      items.push(...page.items);
      if (chunkStart <= yearStart) break;
      chunkEnd = shiftDay(chunkStart, -1);
    }
  }
  return { items, total };
}

/** Read the full Câmara association list, including votes on affecting procedures. */
export function camaraBillVotes(ctx: Context, bill: BillRow, signal: AbortSignal) {
  const path = `/proposicoes/${bill.id}/votacoes`;
  return cachedProjection(`votes:camara:bill:${bill.id}`, signal, async (signal) => {
    const { data, headers } = await camaraGet(ctx, path, billSort, { signal });
    return { data: camaraVoteCollection(data, camaraVoteRow, `Câmara ${path}`), headers };
  });
}
