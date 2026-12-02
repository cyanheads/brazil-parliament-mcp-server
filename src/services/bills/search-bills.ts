/**
 * @fileoverview Chamber filters, page alignment, and bill search coverage.
 * @module services/bills/search-bills
 */
import type { Context } from '@cyanheads/mcp-ts-core';
import { serviceUnavailable, validationError } from '@cyanheads/mcp-ts-core/errors';
import {
  type Chamber,
  type Coverage,
  clampLimit,
  type Page,
} from '../../mcp-server/tools/shared/page.js';
import { isTransient, startOperation } from '../parliament-client.js';
import { camaraPage, camaraPages } from '../shared/camara-pages.js';
import { plusMonths } from '../shared/parliament-wire.js';
import {
  type BillRow,
  camaraBill,
  camaraListRow,
  compareBillIds,
  decode,
  parseBillIdentifier,
  parseBillNumber,
  parseBillType,
} from './bill-record.js';
import { senateBillRows } from './resolve-bill.js';

type BillSearch = {
  chamber?: Chamber | 'both' | undefined;
  type?: string | undefined;
  number?: string | undefined;
  year?: number | undefined;
  keywords?: string | undefined;
  author?: string | undefined;
  author_state?: string | undefined;
  in_progress?: boolean | undefined;
  start_date?: string | undefined;
  end_date?: string | undefined;
  offset?: number | undefined;
  limit?: number | undefined;
};
const source = {
  camara: 'https://dadosabertos.camara.leg.br/api/v2/proposicoes',
  senado: 'https://legis.senado.leg.br/dadosabertos/processo',
} as const;

function dateValue(value: string): Date {
  const date = new Date(`${value}T00:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    throw validationError(
      'Use real YYYY-MM-DD calendar days for start_date and end_date in brparl_search_bills.',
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
    firstPage === 1 ? Promise.resolve(first) : load(firstPage),
    lastPage > firstPage ? load(lastPage) : Promise.resolve(undefined),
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

/** Search live bills, concatenating Câmara before Senado in combined mode. */
export async function searchBills(ctx: Context, input: BillSearch): Promise<Page<BillRow>> {
  const chamber = input.chamber ?? 'both';
  const offset = input.offset ?? 0;
  const { limit, notice } = clampLimit(input.limit, 25, 100);
  const typeText = input.type?.trim();
  const type = typeText ? parseBillType(typeText) : undefined;
  const numberText = input.number?.trim();
  const billNumber = numberText ? parseBillNumber(numberText) : undefined;
  const number = billNumber?.number;
  const reissue = billNumber?.reissue;
  const keywords = input.keywords?.trim() || undefined;
  const author = input.author?.trim() || undefined;
  const state = input.author_state?.trim().toUpperCase() || undefined;
  const start = input.start_date?.trim() || undefined;
  const end = input.end_date?.trim() || undefined;
  const year = input.year;
  const progress = input.in_progress;
  if (numberText && !number)
    throw validationError(
      'Use a positive decimal number or a Senado number with a reissue sequence, such as 2163-41, in brparl_search_bills.',
    );
  if (typeText && !type)
    throw validationError('Use a bill type abbreviation in brparl_search_bills.');
  if (
    state &&
    !/^(AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO)$/.test(
      state,
    )
  ) {
    throw validationError(
      'Use a Brazilian UF abbreviation for author_state in brparl_search_bills.',
    );
  }
  if (chamber === 'camara' && progress !== undefined)
    throw validationError('Use chamber=senado or remove in_progress in brparl_search_bills.');
  if (chamber === 'camara' && reissue)
    throw validationError(
      'Use chamber=senado or remove the reissue sequence from number in brparl_search_bills.',
    );
  if (chamber === 'senado' && state)
    throw validationError('Use chamber=camara or remove author_state in brparl_search_bills.');
  if (chamber === 'both' && state && (progress !== undefined || reissue))
    throw validationError(
      'Remove author_state or the Senado-only filters so at least one chamber can apply all filters in brparl_search_bills.',
    );
  const camaraSupported = chamber !== 'senado' && progress === undefined && !reissue;
  const senadoSupported = chamber !== 'camara' && !state;
  if (Boolean(start) !== Boolean(end))
    throw validationError('Pass start_date and end_date together in brparl_search_bills.');
  if (start && end) {
    const first = dateValue(start);
    const last = dateValue(end);
    if (first > last)
      throw validationError('Start date must be on or before end date in brparl_search_bills.');
    if (
      (camaraSupported && last > plusMonths(first, 3)) ||
      (senadoSupported && !year && !number && progress !== true && last > plusMonths(first, 12))
    ) {
      throw validationError(
        'The presentation date range exceeds the chamber limit. Call brparl_search_bills with year and no date bounds, one identifier year per query.',
      );
    }
  }
  const signal = startOperation(ctx);
  const coverage: Coverage[] = [];
  const sources: string[] = [];
  const notices = notice ? [notice] : [];
  const camaraScope = !year && !author && !start ? { activity_window_days: 30 } : undefined;
  const senateProgress = progress ?? (!number && !year && !start ? true : undefined);
  const senateScope = senateProgress !== undefined ? { in_progress: senateProgress } : undefined;
  const failures: unknown[] = [];
  async function read<T>(load: () => Promise<T>): Promise<T | undefined> {
    try {
      return await load();
    } catch (error) {
      ctx.signal?.throwIfAborted();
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
            await senateBillRows(
              ctx,
              {
                sigla: type,
                numero: number,
                ano: year,
                termo: keywords,
                autor: author,
                dataInicioApresentacao: start,
                dataFimApresentacao: end,
                tramitando: senateProgress === undefined ? undefined : senateProgress ? 'S' : 'N',
              },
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
      ...(camaraScope && { applied_scope: camaraScope }),
    });
    sources.push(source.camara);
  } else if (both) coverage.push({ chamber: 'camara', status: 'unsupported_filter', total: null });
  if (senadoSupported) {
    coverage.push({
      chamber: 'senado',
      status: senate ? 'ok' : 'unavailable',
      total: senate?.length ?? null,
      ...(senateScope && { applied_scope: senateScope }),
    });
    sources.push(source.senado);
  } else if (both) coverage.push({ chamber: 'senado', status: 'unsupported_filter', total: null });
  if (!camara && !senate) throw failures[0];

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
  if (total === 0) notices.push(noResults);
  if (camara?.items.length)
    notices.push('Call brparl_get_bill to read the recorded Câmara status.');
  if (unknownAlignment && offset > 0)
    notices.push(
      'Câmara is unavailable. Restart at offset 0 with chamber=senado to page Senado results.',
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
