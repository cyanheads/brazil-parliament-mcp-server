/**
 * @fileoverview Search the requested speech window, preserving unknown transcript coverage.
 * @module services/speeches/search-speeches
 */
import type { Context } from '@cyanheads/mcp-ts-core';
import { serviceUnavailable, validationError } from '@cyanheads/mcp-ts-core/errors';
import { clampLimit, type Page } from '../../mcp-server/tools/shared/page.js';
import { isNotFound, isTransient, senadoGet, startOperation } from '../parliament-client.js';
import { brasiliaDay, fold } from '../shared/parliament-wire.js';
import { cachedProjection } from '../shared/projection-cache.js';
import { type Speech, type SpeechRow, speechList } from './speech-list.js';

interface Search {
  chamber: 'camara' | 'senado';
  contains?: string | undefined;
  end_date?: string | undefined;
  include_text: boolean;
  limit?: number | undefined;
  member_id?: string | undefined;
  offset: number;
  start_date?: string | undefined;
}

function calendarMonths(date: string, months: number) {
  const d = new Date(`${date}T00:00:00Z`);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const year = d.getUTCFullYear(),
    month = d.getUTCMonth();
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
}

function windowFor(input: Search, today: string) {
  if (input.chamber === 'camara' && !input.member_id)
    throw validationError('Câmara speech searches require member_id from brparl_search_members.');
  if (Boolean(input.start_date) !== Boolean(input.end_date))
    throw validationError('Provide both start_date and end_date for the speech window.');
  if (!input.member_id && !input.start_date)
    throw validationError(
      'Senado plenary searches require start_date and end_date within one month.',
    );
  const end = input.end_date ?? today;
  const start =
    input.start_date ??
    new Date(Date.parse(`${end}T00:00:00Z`) - (input.chamber === 'camara' ? 6 : 29) * 86_400_000)
      .toISOString()
      .slice(0, 10);
  if (start > end || end > calendarMonths(start, input.member_id ? 12 : 1))
    throw validationError(
      input.member_id
        ? 'Select an ordered speech window of at most one year.'
        : 'Select an ordered Senado plenary window of at most one month.',
    );
  return { start, end };
}

type Transcript = { status: SpeechRow['text_status']; text?: string };
async function transcript(ctx: Context, s: Speech, signal: AbortSignal): Promise<Transcript> {
  let text = s.inline;
  if (s.speech_id) {
    try {
      text = await cachedProjection(`speech-text:${s.speech_id}`, signal, async (loadSignal) => {
        const response = await senadoGet(
          ctx,
          `/discurso/texto-integral/${s.speech_id}`,
          {},
          { signal: loadSignal, accept: 'text' },
        );
        if (typeof response.data !== 'string')
          throw serviceUnavailable('The Senado transcript endpoint returned an unexpected format.');
        return { data: response.data, headers: response.headers };
      });
    } catch (error) {
      signal.throwIfAborted();
      if (isNotFound(error)) return { status: 'not_published' };
      if (isTransient(error)) return { status: 'unavailable' };
      throw error;
    }
  }
  if (!text) return { status: 'not_published' };
  if (/^\s*(?:\{\\rtf\d|e1xccnRm|e1xydG)/.test(text)) return { status: 'unsupported_format' };
  return { status: 'available', text };
}

function render(s: Speech, t: Transcript, include: boolean): SpeechRow {
  const { inline: _inline, ...record } = s;
  if (!t.text) return { ...record, text_status: t.status };
  const chars = [];
  for (const c of t.text) {
    chars.push(c);
    if (chars.length > 480) break;
  }
  return {
    ...record,
    excerpt: chars.slice(0, 480).join(''),
    excerpt_cut: chars.length > 480,
    text_status: t.status,
    ...(include ? { text: t.text } : {}),
  };
}

/** A bounded batch holds only the four reads permitted by the Senate request budget. */
export async function searchSpeeches(ctx: Context, input: Search): Promise<Page<SpeechRow>> {
  const signal = startOperation(ctx, 300_000);
  const today = brasiliaDay();
  const { start, end } = windowFor(input, today);
  const { limit, notice } = clampLimit(input.limit, 10, 50);
  const notices = notice ? [notice] : [];
  const phrase = input.contains ? fold(input.contains) : undefined;
  const selected: SpeechRow[] = [];
  let matches = 0,
    unknown = 0,
    total: number | null = null,
    next: number | null = null;
  let pageNumber = 1;
  let source: string;
  for (;;) {
    const page = await speechList(
      ctx,
      input.chamber,
      input.member_id,
      start,
      end,
      signal,
      pageNumber,
    );
    source = page.source;
    const target = input.offset + limit;
    if (!phrase) {
      const base = (pageNumber - 1) * 100;
      const slice = page.rows.slice(Math.max(0, input.offset - base), Math.max(0, target - base));
      for (let i = 0; i < slice.length; i += 4) {
        selected.push(
          ...(await Promise.all(
            slice
              .slice(i, i + 4)
              .map(async (s) => render(s, await transcript(ctx, s, signal), input.include_text)),
          )),
        );
      }
      const edge = base + page.rows.length;
      total = page.total ?? (page.nextPage === null ? edge : null);
      if (
        page.nextPage === null ||
        selected.length === limit ||
        (total !== null && input.offset >= total)
      ) {
        next = (total !== null ? target < total : edge > target || page.nextPage !== null)
          ? target
          : null;
        break;
      }
      pageNumber = Math.max(page.nextPage, Math.floor(input.offset / 100) + 1);
      continue;
    }
    let finishedPage = true;
    for (let i = 0; i < page.rows.length; i += 4) {
      signal.throwIfAborted();
      const batch = await Promise.all(
        page.rows.slice(i, i + 4).map(async (s) => {
          if ([s.summary, s.index_terms].some((v) => v !== undefined && fold(v).includes(phrase)))
            return { s, hit: true };
          const t = await transcript(ctx, s, signal);
          return { s, hit: t.text === undefined ? null : fold(t.text).includes(phrase), t };
        }),
      );
      for (const { s, hit, t } of batch) {
        if (hit === null) unknown++;
        if (!hit) continue;
        if (matches >= input.offset && selected.length < limit)
          selected.push(render(s, t ?? (await transcript(ctx, s, signal)), input.include_text));
        matches++;
      }
      if (matches > target) {
        finishedPage = i + batch.length === page.rows.length;
        break;
      }
    }
    if (matches > target || page.nextPage === null) {
      total = finishedPage && page.nextPage === null && unknown === 0 ? matches : null;
      next = matches > target ? target : null;
      break;
    }
    pageNumber = page.nextPage;
  }
  if (phrase)
    notices.push(
      'Searched summary, index terms and available transcripts in the requested window only.',
    );
  if (unknown)
    notices.push(
      `${unknown} candidate speech(es) had no searchable transcript; their matches are unknown.`,
    );
  if (input.chamber === 'senado' && end >= calendarMonths(today, -2) && start <= today)
    notices.push('Recent Senado speeches may appear after a publication delay.');
  if (!selected.length)
    notices.push(
      input.offset
        ? 'No speeches on this page. Use a smaller offset.'
        : 'No matching speeches were confirmed. Try broader dates or verify the member with brparl_search_members.',
    );
  return {
    items: selected,
    offset: input.offset,
    limit,
    total,
    next_offset: next,
    coverage: [
      {
        chamber: input.chamber,
        status: 'ok',
        total,
        applied_scope: { start_date: start, end_date: end },
      },
    ],
    sources: [source],
    ...(notices.length ? { notice: notices.join(' ') } : {}),
  };
}
