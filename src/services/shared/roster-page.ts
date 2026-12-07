/** Page parliamentary rosters and reference lists with explicit partial coverage. */
import type { Context } from '@cyanheads/mcp-ts-core';
import type { Chamber, Coverage, Page } from '../../mcp-server/tools/shared/page.js';
import { isTransient } from '../parliament-client.js';

export const chamberSelections = ['camara', 'senado', 'both'] as const;

/** A Câmara slice already read at the call's requested offset. */
export interface RosterSlice<T> {
  items: T[];
  total: number;
}

const chamberLabel = (chamber: Chamber) => (chamber === 'camara' ? 'Câmara' : 'Senado');

/** Expand both chambers in combined offset order. */
export function selectedChambers(chamber: (typeof chamberSelections)[number]): Chamber[] {
  return chamber === 'both' ? ['camara', 'senado'] : [chamber];
}

/** Combine complete source lists or expose the surviving branch's offset basis. */
export async function rosterPage<T>(
  ctx: Context,
  chambers: Chamber[],
  offset: number,
  limit: number,
  sources: (chamber: Chamber) => string,
  load: (chamber: Chamber) => Promise<T[] | RosterSlice<T>>,
  scope?: Coverage['applied_scope'],
): Promise<Page<T>> {
  const results = await Promise.allSettled(chambers.map(load));
  ctx.signal.throwIfAborted();
  const available: {
    chamber: Chamber;
    rows: T[] | RosterSlice<T>;
    total: number;
    index: number;
  }[] = [];
  const coverage = chambers.map((chamber, index): Coverage => {
    const result = results[index];
    if (!result) throw new Error('Missing parliamentary source result.');
    if (result.status === 'fulfilled') {
      const total = Array.isArray(result.value) ? result.value.length : result.value.total;
      available.push({ chamber, rows: result.value, total, index });
      return {
        chamber,
        status: 'ok',
        total,
        ...(scope && { applied_scope: scope }),
      };
    }
    if (!isTransient(result.reason)) throw result.reason;
    return { chamber, status: 'unavailable', total: null, ...(scope && { applied_scope: scope }) };
  });
  const result = { offset, limit, coverage, sources: Array.from(new Set(chambers.map(sources))) };
  if (available.length === chambers.length) {
    const items: T[] = [];
    let total = 0;
    for (const { rows, total: count } of available) {
      const start = Math.max(0, offset - total);
      const size = limit - items.length;
      if (size > 0)
        items.push(...(Array.isArray(rows) ? rows.slice(start, start + size) : rows.items));
      total += count;
    }
    const next = offset + items.length;
    return { ...result, items, total, next_offset: next < total ? next : null };
  }
  const surviving = available[0];
  if (!surviving) {
    const firstFailure = results.find((entry) => entry.status === 'rejected');
    if (firstFailure) throw firstFailure.reason;
    throw new Error('At least one parliamentary source is required.');
  }
  const { chamber, rows, index, total } = surviving;
  const aligned = index === 0 || offset === 0;
  const items = aligned
    ? Array.isArray(rows)
      ? rows.slice(offset, offset + limit)
      : rows.items
    : [];
  const next = offset + items.length;
  const failed = chamberLabel(chamber === 'camara' ? 'senado' : 'camara');
  return {
    ...result,
    items,
    total: null,
    next_offset: null,
    ...(aligned && { offset_basis: chamber }),
    ...(!aligned
      ? { continuation: { chamber, offset: 0 } }
      : next < total
        ? { continuation: { chamber, offset: next } }
        : {}),
    notice: aligned
      ? `${failed} is temporarily unavailable. The combined total and continuation are unknown.`
      : `${failed} is unavailable. Restart at offset 0 with chamber=${chamber} to page ${chamberLabel(chamber)} results.`,
  };
}
