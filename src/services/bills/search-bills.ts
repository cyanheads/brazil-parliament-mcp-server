/**
 * @fileoverview Chamber filters, page alignment, and bill search coverage.
 * @module services/bills/search-bills
 */
import type { Context } from '@cyanheads/mcp-ts-core';
import { McpError, serviceUnavailable, validationError } from '@cyanheads/mcp-ts-core/errors';
import {
  type Chamber,
  type Coverage,
  clampLimit,
  type Page,
} from '../../mcp-server/tools/shared/page.js';
import { isTransient, type ParliamentQuery, startOperation } from '../parliament-client.js';
import { camaraPage, camaraPages } from '../shared/camara-pages.js';
import { BRAZILIAN_UF, plusMonths } from '../shared/parliament-wire.js';
import {
  type BillRow,
  billSources,
  camaraBill,
  camaraListRow,
  compareBillIds,
  decode,
  groupedDecimal,
  parseBillIdentifier,
  parseBillNumber,
  parseBillType,
  positiveId,
} from './bill-record.js';
import { senateBillRows } from './resolve-bill.js';

type BillSearch = {
  chamber: Chamber | 'both';
  type?: string | undefined;
  number?: string | undefined;
  year?: number | undefined;
  keywords?: string | undefined;
  author?: string | undefined;
  author_id?: string | undefined;
  author_state?: string | undefined;
  subject?: string | undefined;
  norm_number?: string | undefined;
  norm_year?: number | undefined;
  in_progress?: boolean | undefined;
  start_date?: string | undefined;
  end_date?: string | undefined;
  offset: number;
  limit?: number | undefined;
};

function dateValue(value: string): Date {
  const date = new Date(`${value}T00:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    throw validationError(
      'Use real YYYY-MM-DD calendar days for start_date and end_date in brparl_search_bills.',
      { reason: 'date_invalid' },
    );
  }
  return date;
}

function camaraRow(value: unknown): BillRow {
  return camaraBill(decode(camaraListRow, value, 'Câmara /proposicoes'));
}

async function camaraBills(
  ctx: Context,
  query: Record<string, string | number | undefined>,
  signal: AbortSignal,
  offset: number,
  limit: number,
) {
  const firstPage = Math.floor(offset / 100) + 1;
  const first = await camaraPage(ctx, '/proposicoes', query, camaraRow, {
    page: 1,
    size: firstPage === 1 ? 100 : 1,
    signal,
  });
  if (first.total === null) {
    const { items } = await camaraPages(ctx, '/proposicoes', query, camaraRow, { signal });
    return { items: items.slice(offset, offset + limit), total: items.length };
  }
  const total = first.total;
  if (offset >= total) return { items: [], total };
  const end = Math.min(offset + limit, total);
  const lastPage = Math.floor((end - 1) / 100) + 1;
  const load = (page: number) =>
    camaraPage(ctx, '/proposicoes', query, camaraRow, { page, size: 100, signal });
  const [page, following] = await Promise.all([
    firstPage === 1 ? first : load(firstPage),
    lastPage > firstPage ? load(lastPage) : undefined,
  ]);
  if (
    (page.total !== null && page.total !== total) ||
    (following?.total != null && following.total !== total)
  ) {
    throw serviceUnavailable(
      'Câmara proposition counts changed across pages. Repeat brparl_search_bills.',
    );
  }
  const start = offset % 100;
  const items = [...page.items, ...(following?.items ?? [])].slice(start, start + end - offset);
  if (items.length !== end - offset)
    throw serviceUnavailable(
      'Câmara returned fewer propositions than its page count. Repeat brparl_search_bills.',
    );
  return { items, total };
}

const noResults =
  'Try Portuguese keywords, specify the identifier year for older bills, or call brparl_list_reference with topic=bill_types.';

const maxSenateTerms = 10;
const keywordRejection =
  'Senado rejected the keyword request (HTTP 400). Try different keywords or remove the keyword filter.';

/** Keep a decimal comma inside a Senado term. Câmara interprets every comma as OR. */
function senateTerms(keywords: string | undefined) {
  if (!keywords?.includes(',')) return [keywords];
  const terms = new Set<string>();
  for (const part of keywords.split(/(?<!\d),|,(?!\d)/u)) {
    const term = part.trim();
    if (term) terms.add(term);
  }
  if (!terms.size) {
    throw validationError('Pass a keyword between commas in brparl_search_bills.', {
      reason: 'keywords_empty',
    });
  }
  return [...terms];
}

async function senateMatches(
  ctx: Context,
  query: ParliamentQuery,
  terms: (string | undefined)[],
  signal: AbortSignal,
) {
  const load = (termo: string | undefined) => senateBillRows(ctx, { ...query, termo }, signal);
  if (terms.length === 1) return load(terms[0]);
  // Stop at the first failure. A partial union cannot establish totals or page alignment.
  const unique = new Map<string, BillRow>();
  for (const term of terms) {
    for (const row of await load(term)) unique.set(row.id, row);
  }
  return [...unique.values()];
}

const doubleQuotesAndSpace = /["\u{201C}\u{201D}\u{00AB}\u{00BB}\s]+/gu;

/** Replace double-quote characters with spaces, collapse whitespace, and trim. */
export function sanitizeQuotedFilter(value: string): string {
  return value.replace(doubleQuotesAndSpace, ' ').trim();
}

function normalizeBillTextFilter(
  value: string | undefined,
  field: 'author' | 'keywords',
): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  const cleaned = sanitizeQuotedFilter(trimmed);
  if (!cleaned) {
    throw validationError(
      `The ${field} filter is empty once double quotes are removed in brparl_search_bills.`,
      { reason: `${field}_empty` },
    );
  }
  return cleaned;
}

/** Search live bills, concatenating Câmara before Senado in combined mode. */
export async function searchBills(ctx: Context, input: BillSearch): Promise<Page<BillRow>> {
  const { chamber, offset } = input;
  const { limit, notice } = clampLimit(input.limit, 25, 100);
  const typeText = input.type?.trim();
  const type = typeText ? parseBillType(typeText, 'caller') : undefined;
  const numberText = input.number?.trim();
  const billNumber = numberText ? parseBillNumber(numberText) : undefined;
  const number = billNumber?.number;
  const reissue = billNumber?.reissue;
  const keywords = normalizeBillTextFilter(input.keywords, 'keywords');
  const terms = senateTerms(keywords);
  const author = normalizeBillTextFilter(input.author, 'author');
  const authorIdText = input.author_id?.trim();
  const authorId = positiveId(authorIdText);
  const subjectText = input.subject?.trim();
  const subject = positiveId(subjectText);
  const normText = input.norm_number?.trim();
  const normNumber = normText ? groupedDecimal(normText) : undefined;
  const normYear = input.norm_year;
  const normScope = normNumber !== undefined || normYear !== undefined;
  const state = input.author_state?.trim().toUpperCase() || undefined;
  const start = input.start_date?.trim() || undefined;
  const end = input.end_date?.trim() || undefined;
  const year = input.year;
  const progress = input.in_progress;
  if (numberText && !number)
    throw validationError(
      'Use a positive decimal number or a Senado number with a reissue sequence, such as 2163-41, in brparl_search_bills.',
      { reason: 'number_format' },
    );
  if (typeText && !type)
    throw validationError('Use a bill type abbreviation in brparl_search_bills.', {
      reason: 'type_format',
    });
  if ((authorIdText && !authorId) || (subjectText && !subject))
    throw validationError('Use a positive decimal author_id or subject in brparl_search_bills.');
  if (normText && !normNumber)
    throw validationError(
      'Use a positive norm_number such as 14133 or 14.133 in brparl_search_bills.',
      { reason: 'norm_number_format' },
    );
  if (chamber === 'both' && (authorId || subject))
    throw validationError(
      'Select Câmara or Senado explicitly for author_id or subject in brparl_search_bills.',
      { reason: 'filter_unsupported_for_chamber' },
    );
  if (state && !BRAZILIAN_UF.test(state)) {
    throw validationError(
      'Use a Brazilian UF abbreviation for author_state in brparl_search_bills.',
      { reason: 'state_format' },
    );
  }
  if (chamber === 'camara' && progress !== undefined)
    throw validationError('Use chamber=senado or remove in_progress in brparl_search_bills.', {
      reason: 'filter_unsupported_for_chamber',
    });
  if (chamber === 'camara' && reissue)
    throw validationError(
      'Use chamber=senado or remove the reissue sequence from number in brparl_search_bills.',
      { reason: 'filter_unsupported_for_chamber' },
    );
  if (chamber === 'camara' && normScope)
    throw validationError('Use chamber=senado or remove the norm filters in brparl_search_bills.', {
      reason: 'filter_unsupported_for_chamber',
    });
  if (chamber === 'senado' && state)
    throw validationError('Use chamber=camara or remove author_state in brparl_search_bills.', {
      reason: 'filter_unsupported_for_chamber',
    });
  const senateOnlyFilters = progress !== undefined || reissue !== undefined || normScope;
  if (chamber === 'both' && state && senateOnlyFilters)
    throw validationError(
      'Remove author_state or the Senado-only filters so at least one chamber can apply all filters in brparl_search_bills.',
      { reason: 'filter_unsupported_for_chamber' },
    );
  const camaraSupported = chamber !== 'senado' && !senateOnlyFilters;
  const senadoSupported = chamber !== 'camara' && !state;
  if (Boolean(start) !== Boolean(end))
    throw validationError('Pass start_date and end_date together in brparl_search_bills.', {
      reason: 'date_pair_required',
    });
  if (start && end) {
    const first = dateValue(start);
    const last = dateValue(end);
    if (first > last)
      throw validationError('Start date must be on or before end date in brparl_search_bills.', {
        reason: 'date_invalid',
      });
    if (camaraSupported && last > plusMonths(first, 3)) {
      throw validationError(
        'The presentation date range exceeds the Câmara limit of three months. Shorten the range, set chamber=senado (up to one year), or call brparl_search_bills with year and no date bounds.',
        { reason: 'date_window_exceeded' },
      );
    }
    if (senadoSupported && !year && !number && progress !== true && last > plusMonths(first, 12)) {
      throw validationError(
        'The presentation date range exceeds the Senado limit of one year for date-only searches. Shorten the range, add year, number, or in_progress: true, or call brparl_search_bills with year and no date bounds.',
        { reason: 'date_window_exceeded' },
      );
    }
  }
  const hasSenateClosedSelector = Boolean(
    type || number || year !== undefined || authorId || subject || normScope || (start && end),
  );
  if (senadoSupported && progress === false && !hasSenateClosedSelector) {
    throw validationError(
      'Senado requires a scoping filter alongside in_progress: false (keywords and author name alone are rejected upstream). Pass type, number, year, author_id, subject, norm_number, norm_year, or start_date and end_date — for example, year: 2023.',
      { reason: 'scope_required' },
    );
  }
  const signal = startOperation(ctx);
  const coverage: Coverage[] = [];
  const sources: string[] = [];
  const notices = notice ? [notice] : [];
  if (senadoSupported && terms.length > maxSenateTerms) {
    const skipped = terms.splice(maxSenateTerms);
    notices.push(
      `Senado searches the first ${maxSenateTerms} alternatives. Skipped ${skipped.join(', ')}.`,
    );
  }
  const referenceScope = { ...(authorId && { author_id: authorId }), ...(subject && { subject }) };
  const camaraScope = {
    ...referenceScope,
    ...(!year && !number && !author && !authorId && !start && { activity_window_days: 30 }),
  };
  const senateProgress = progress ?? (!number && !year && !start && !normScope ? true : undefined);
  const senateScope = {
    ...referenceScope,
    ...(senateProgress !== undefined && { in_progress: senateProgress }),
    ...(normNumber && { norm_number: normNumber }),
    ...(normYear !== undefined && { norm_year: normYear }),
  };
  const failures: unknown[] = [];
  let keywordFailure: McpError | undefined;
  async function read<T>(load: () => Promise<T>): Promise<T | undefined> {
    try {
      return await load();
    } catch (error) {
      ctx.signal.throwIfAborted();
      if (
        keywords &&
        error instanceof McpError &&
        error.data?.source === 'senado' &&
        error.data.route === 'processo' &&
        typeof error.data.status === 'number'
      ) {
        keywordFailure =
          error.data.status === 400
            ? new McpError(error.code, keywordRejection, error.data, { cause: error })
            : error;
        failures.push(keywordFailure);
        return undefined;
      }
      if (!isTransient(error)) throw error;
      failures.push(error);
      return undefined;
    }
  }
  const [camara, senate] = await Promise.all([
    camaraSupported
      ? read(() =>
          camaraBills(
            ctx,
            {
              siglaTipo: type,
              numero: number,
              ano: year,
              keywords,
              autor: author ? `"${author}"` : undefined,
              idDeputadoAutor: authorId,
              codTema: subject,
              siglaUfAutor: state,
              dataApresentacaoInicio: start,
              dataApresentacaoFim: end,
              ordenarPor: 'id',
              ordem: 'asc',
            },
            signal,
            offset,
            limit,
          ),
        )
      : undefined,
    senadoSupported
      ? read(async () =>
          (
            await senateMatches(
              ctx,
              {
                sigla: type,
                numero: number,
                ano: year,
                autor: author,
                codigoParlamentarAutor: authorId,
                codAssuntoEspecifico: subject,
                numeroNorma: normNumber,
                anoNorma: normYear,
                dataInicioApresentacao: start,
                dataFimApresentacao: end,
                tramitando: senateProgress === undefined ? undefined : senateProgress ? 'S' : 'N',
              },
              terms,
              signal,
            )
          )
            .filter((row) => {
              if (!reissue) return true;
              const identifier = parseBillIdentifier(row.identifier);
              return identifier?.number === number && identifier?.reissue === reissue;
            })
            .toSorted((first, second) => compareBillIds(first.id, second.id)),
        )
      : undefined,
  ]);
  const both = chamber === 'both';
  if (camaraSupported) {
    coverage.push({
      chamber: 'camara',
      status: camara ? 'ok' : 'unavailable',
      total: camara?.total ?? null,
      ...(Object.keys(camaraScope).length && { applied_scope: camaraScope }),
    });
    sources.push(billSources.camara);
  } else if (both) coverage.push({ chamber: 'camara', status: 'unsupported_filter', total: null });
  if (senadoSupported) {
    coverage.push({
      chamber: 'senado',
      status: senate ? 'ok' : 'unavailable',
      total: senate?.length ?? null,
      ...(Object.keys(senateScope).length && { applied_scope: senateScope }),
    });
    sources.push(billSources.senado);
  } else if (both) coverage.push({ chamber: 'senado', status: 'unsupported_filter', total: null });
  if (!camara && !senate) throw keywordFailure ?? failures[0];

  const unknownAlignment = camaraSupported && !camara;
  const senateOffset = Math.max(0, offset - (camara?.total ?? 0));
  const remaining = limit - (camara?.items.length ?? 0);
  const senateItems =
    unknownAlignment && offset > 0
      ? []
      : (senate?.slice(senateOffset, senateOffset + remaining) ?? []);
  const items = [...(camara?.items ?? []), ...senateItems];
  const total = failures.length ? null : (camara?.total ?? 0) + (senate?.length ?? 0);
  const next = offset + items.length;
  let continuation: Page<BillRow>['continuation'];
  if (failures.length) {
    if (unknownAlignment && senate && offset > 0) continuation = { chamber: 'senado', offset: 0 };
    else if (senate && next < senate.length) continuation = { chamber: 'senado', offset: next };
    else if (camara && next < camara.total) continuation = { chamber: 'camara', offset: next };
  }
  if (keywords) {
    const empty = coverage
      .filter((entry) => entry.status === 'ok' && entry.total === 0)
      .map((entry) => (entry.chamber === 'camara' ? 'Câmara' : 'Senado'));
    if (empty.length)
      notices.push(
        `${empty.join(' and ')} returned no matches. Try the singular or plural form, or list alternatives separated by commas.`,
      );
  }
  if (total === 0) {
    if (normScope)
      notices.push(
        'Check the law number and year, or remove additional filters to broaden the Senado search.',
      );
    else if (authorId || subject) {
      notices.push(
        'Check the author or subject code against the selected chamber, or remove a filter to broaden the search.',
      );
      if (chamber === 'camara' && camaraScope.activity_window_days)
        notices.push(
          'Câmara applied its default 30-day activity window. Use an identifier year or provide both start_date and end_date to search outside that window.',
        );
      if (chamber === 'senado' && progress === undefined && senateProgress)
        notices.push(
          'Senado searched bills in progress by default. Use in_progress: false for bills no longer in progress, or omit in_progress and use year or both start_date and end_date to search without a progress filter.',
        );
    } else notices.push(noResults);
  }
  if (camara?.items.length)
    notices.push('Call brparl_get_bill to read the recorded Câmara status.');
  if (unknownAlignment && offset > 0)
    notices.push(
      'Câmara is unavailable. Restart at offset 0 with chamber=senado to page Senado results.',
    );
  // A surviving failure means one chamber of a combined search answered and the other did not.
  else if (keywordFailure?.data?.status === 400) notices.push(keywordRejection);
  else if (failures.length)
    notices.push(
      `${camara ? 'Senado' : 'Câmara'} is temporarily unavailable. Coverage identifies the available results.`,
    );
  return {
    items,
    offset,
    limit,
    total,
    next_offset: total !== null && next < total ? next : null,
    coverage,
    sources,
    ...(unknownAlignment && senate && offset === 0 && { offset_basis: 'senado' }),
    ...(continuation && { continuation }),
    ...(notices.length && { notice: notices.join(' ') }),
  };
}
