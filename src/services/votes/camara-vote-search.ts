/** @fileoverview Newest-first date segments and complete bill associations in Câmara. */
import type { Context } from '@cyanheads/mcp-ts-core';
import { serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import type { BillRow } from '../bills/bill-record.js';
import { camaraGet } from '../parliament-client.js';
import { camaraPage, camaraPages } from '../shared/camara-pages.js';
import { plusMonths } from '../shared/parliament-wire.js';
import { cachedProjection } from '../shared/projection-cache.js';
import { camaraVoteCollection, camaraVoteRecord, camaraVoteRow } from './vote-records.js';
import type { VoteRow } from './vote-row.js';

const registrationSort = { ordenarPor: 'dataHoraRegistro', ordem: 'desc' };
const size = 100;
type RegisteredVote = ReturnType<typeof camaraVoteRecord>;
const byId = new Intl.Collator('en', { numeric: true });

/** Source order can change even on an unchanged page of tied registrations. */
function compareRegistrations(a: RegisteredVote, b: RegisteredVote) {
  return (
    (b.registeredAt ?? '').localeCompare(a.registeredAt ?? '') ||
    b.row.date.localeCompare(a.row.date) ||
    byId.compare(b.row.id, a.row.id)
  );
}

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
  // dataFim cuts off at midnight. Search through the following day and filter by vote date.
  const query = {
    ...registrationSort,
    dataInicio: segStart,
    dataFim: nextDay(segEnd),
    ...(body !== undefined && { idOrgao: body }),
  };
  const inRange = ({ row }: RegisteredVote) => row.date >= segStart && row.date <= segEnd;
  const orderedRows = (records: RegisteredVote[]) =>
    records
      .filter(inRange)
      .sort(compareRegistrations)
      .map(({ row }) => row);
  const read = (page: number) =>
    camaraPage(ctx, '/votacoes', query, camaraVoteRecord, { page, size, signal });
  const first = await read(1);
  const rawTotal = first.total;
  const slice = (rows: VoteRow[]) => ({
    total: rows.length,
    items: rows.slice(offset, offset + limit),
  });
  if (first.nextPage === null) return slice(orderedRows(first.items));

  /**
   * Null timestamps sort last and can span several pages in arbitrary order. Read those
   * segments by unique ID, then order locally. Without a count we need every page anyway.
   */
  const readById = async () => {
    const rows = await cachedProjection(
      `votes:camara:dates:${segStart}:${segEnd}:${body ?? ''}`,
      signal,
      async (loadSignal) => {
        const { items, headers } = await camaraPages(
          ctx,
          '/votacoes',
          { ...query, ordenarPor: 'id' },
          camaraVoteRecord,
          { signal: loadSignal },
        );
        if (new Set(items.map(({ row }) => row.id)).size !== items.length) {
          throw serviceUnavailable('Câmara /votacoes returned inconsistent vote IDs.');
        }
        const data = orderedRows(items);
        return { data, headers };
      },
    );
    return slice(rows);
  };
  if (rawTotal === null || first.items.some((r) => !r.registeredAt)) return readById();

  const pages = new Map([[1, first]]);
  const load = async (index: number) => {
    const cached = pages.get(index);
    if (cached) return cached;
    const page = await read(index);
    const previous = (index - 1) * size;
    if (
      (page.total !== null && page.total !== rawTotal) ||
      page.items.length !== Math.min(size, rawTotal - previous) ||
      (page.nextPage !== null) !== previous + page.items.length < rawTotal
    ) {
      throw serviceUnavailable('Câmara /votacoes returned inconsistent page counts.');
    }
    pages.set(index, page);
    return page;
  };
  const lastIndex = Math.ceil(rawTotal / size);
  const last = await load(lastIndex);
  if (last.items.some((r) => !r.registeredAt)) return readById();

  /**
   * Late registrations interleave with the extra day. Once past it, jump straight
   * to the requested offset. A tie split across a page edge can change which IDs
   * arrive together, so rebuild by ID if the split affects the count or this slice.
   */
  const items: VoteRow[] = [];
  let dropped = 0;
  let scanning = true;
  for (let index = 1; index <= lastIndex; ) {
    const page = await load(index);
    const ordered = page.items.toSorted(compareRegistrations);
    const firstTime = ordered[0]?.registeredAt;
    const lastTime = ordered.at(-1)?.registeredAt;
    if (!firstTime || !lastTime) return readById();
    const visible = ordered.filter(inRange);
    if (!scanning && visible.length !== ordered.length) {
      throw serviceUnavailable('Câmara /votacoes returned rows outside the requested date order.');
    }
    const from = Math.max(0, offset + dropped - (index - 1) * size);
    const selected = visible.slice(from, from + limit - items.length);
    dropped += ordered.length - visible.length;
    scanning = lastTime >= query.dataFim;

    if (
      index > 1 &&
      selected[0]?.registeredAt === firstTime &&
      (await load(index - 1)).items.at(-1)?.registeredAt === firstTime
    )
      return readById();
    if (
      index < lastIndex &&
      (scanning || selected.at(-1)?.registeredAt === lastTime) &&
      (await load(index + 1)).items[0]?.registeredAt === lastTime
    )
      return readById();

    items.push(...selected.map(({ row }) => row));
    if (!scanning && (items.length === limit || offset >= rawTotal - dropped)) break;
    index = scanning ? index + 1 : Math.max(index + 1, Math.floor((offset + dropped) / size) + 1);
  }
  return { total: rawTotal - dropped, items };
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
    const { data, headers } = await camaraGet(ctx, path, registrationSort, { signal });
    return { data: camaraVoteCollection(data, camaraVoteRow, `Câmara ${path}`), headers };
  });
}
