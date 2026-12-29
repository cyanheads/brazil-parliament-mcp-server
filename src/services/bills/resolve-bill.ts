/**
 * @fileoverview Resolve bill stages across official chamber identifiers.
 * @module services/bills/resolve-bill
 */
import { type Context, z } from '@cyanheads/mcp-ts-core';
import { timeout, validationError } from '@cyanheads/mcp-ts-core/errors';
import type { Chamber } from '../../mcp-server/tools/shared/page.js';
import {
  camaraGet,
  isNotFound,
  isTransient,
  type ParliamentQuery,
  senadoGet,
} from '../parliament-client.js';
import { camaraPages } from '../shared/camara-pages.js';
import { upstreamShapeError } from '../shared/parliament-wire.js';
import { cachedProjection } from '../shared/projection-cache.js';
import {
  type BillIdentifier,
  type BillRow,
  billSources,
  camaraBill,
  camaraListRow,
  decode,
  parseBillIdentifier,
  parseCamaraBillId,
  parseRequestedBillIdentifier,
  positiveId,
  senadoBill,
  senadoListRow,
} from './bill-record.js';
import {
  type BillMatch,
  type CamaraDetail,
  camaraDetailSchema,
  isExternalNumber,
  relatedIdentifier,
  type SenadoDetail,
  senadoDetailBill,
  senadoDetailSchema,
} from './bill-stage.js';

export type BillSelector = {
  identifier?: string | undefined;
  chamber?: Chamber | undefined;
  id?: string | undefined;
};
type UnmatchedBillRecord =
  | { chamber: 'camara'; row: BillRow; detail: CamaraDetail }
  | { chamber: 'senado'; row: BillRow; detail: SenadoDetail };
export type BillRecord = UnmatchedBillRecord & { match: BillMatch };
type IdentityStatus = 'ok' | 'unavailable' | 'not_found_under_known_numbers';
export type BillIdentityCoverage = {
  chamber: Chamber;
  status: IdentityStatus;
  identifiers_tried: string[];
  explanation?: string;
};

const chambers = ['camara', 'senado'] as const;
const camaraDetailEnvelope = z.object({ dados: camaraDetailSchema });
const senadoList = z.array(senadoListRow);

/** Map source API chamber indicators without routing Congresso aliases into either house. */
export function houseChamber(house: string | undefined): Chamber | undefined {
  if (house === 'CD') return 'camara';
  if (house === 'SF') return 'senado';
  return undefined;
}

/** Read and cache a normalized complete Senado bill list. */
export function senateBillRows(
  ctx: Context,
  query: ParliamentQuery,
  signal: AbortSignal,
): Promise<BillRow[]> {
  return cachedProjection(
    `senado-bills:list:${JSON.stringify(query)}`,
    signal,
    async (loadSignal) => {
      const { data, headers } = await senadoGet(ctx, '/processo', query, { signal: loadSignal });
      return {
        data: decode(senadoList, data, 'Senado /processo').map((row) => senadoBill(row)),
        headers,
      };
    },
  ).catch((error: unknown) => {
    throw billReadError(ctx, error);
  });
}

/** Preserve caller cancellation while classifying expiry of this tool's budget. */
export function billReadError(ctx: Context, error: unknown): unknown {
  ctx.signal.throwIfAborted();
  return error instanceof DOMException && error.name === 'TimeoutError'
    ? timeout('The bill operation exceeded its deadline. Retry with a narrower scope.')
    : error;
}

async function detail(
  ctx: Context,
  chamber: Chamber,
  id: string,
  match: BillMatch,
  signal: AbortSignal,
): Promise<BillRecord | undefined> {
  const path = chamber === 'camara' ? `/proposicoes/${id}` : `/processo/${id}`;
  try {
    const record = await cachedProjection<UnmatchedBillRecord>(
      `${chamber}:bill-detail:${id}`,
      signal,
      async (loadSignal) => {
        const get = chamber === 'camara' ? camaraGet : senadoGet;
        const { data, headers } = await get(ctx, path, undefined, { signal: loadSignal });
        if (chamber === 'camara') {
          const raw = decode(camaraDetailEnvelope, data, 'Câmara /proposicoes/{id}').dados;
          return { data: { chamber, detail: raw, row: camaraBill(raw) }, headers };
        }
        const raw = decode(senadoDetailSchema, data, 'Senado /processo/{id}');
        return { data: { chamber, detail: raw, row: senadoDetailBill(raw) }, headers };
      },
    );
    if (record.row.id !== id)
      throw upstreamShapeError(`The ${chamber} detail ID differs from the requested bill ID.`);
    return { ...record, match };
  } catch (error) {
    if (isNotFound(error)) return;
    throw billReadError(ctx, error);
  }
}

function ambiguous(rows: BillRow[]): never {
  const candidates = rows.map(({ chamber, id, identifier }) => ({ chamber, id, identifier }));
  const choices = candidates
    .map(({ chamber, id, identifier }) => `${identifier} (${chamber} ID ${id})`)
    .join(', ');
  throw validationError(
    `Multiple bill records have the same evidence: ${choices}. Call brparl_search_bills and pass a chamber and ID to brparl_get_bill to select the record.`,
    {
      reason: 'ambiguous_bill',
      candidates,
    },
  );
}

async function exactRows(
  ctx: Context,
  chamber: Chamber,
  tuple: BillIdentifier,
  signal: AbortSignal,
): Promise<BillRow[]> {
  const { type, number, year } = tuple;
  const rows =
    chamber === 'camara'
      ? (
          await camaraPages(
            ctx,
            '/proposicoes',
            { siglaTipo: type, numero: number, ano: year },
            (data) => camaraBill(decode(camaraListRow, data, 'Câmara /proposicoes')),
            { signal },
          )
        ).items
      : await senateBillRows(ctx, { sigla: type, numero: number, ano: year }, signal);
  const exact = [
    ...new Map(
      rows.filter((row) => row.identifier === tuple.canonical).map((row) => [row.id, row]),
    ).values(),
  ];
  if (exact.length || chamber === 'camara' || tuple.reissue) return exact;
  const reissues = [
    ...new Map(
      rows
        .filter((row) => {
          const item = parseBillIdentifier(row.identifier);
          return (
            item?.reissue && item.type === type && item.number === number && item.year === year
          );
        })
        .map((row) => [row.id, row]),
    ).values(),
  ];
  if (reissues.length > 1) ambiguous(reissues);
  return exact;
}

type Attempt<T> = { value: T; error?: never } | { value?: never; error: unknown };

async function attempt<T>(ctx: Context, load: () => Promise<T>): Promise<Attempt<T>> {
  try {
    return { value: await load() };
  } catch (error) {
    ctx.signal.throwIfAborted();
    if (!isTransient(error)) throw error;
    return { error };
  }
}

function senateAliases(
  record: BillRecord | undefined,
  target: Chamber,
): Map<string, { tuple: BillIdentifier; basis: BillMatch['basis']; score: number }> {
  const candidates = new Map<
    string,
    { tuple: BillIdentifier; basis: BillMatch['basis']; score: number }
  >();
  if (record?.chamber !== 'senado' || target !== 'camara') return candidates;
  const raw = record.detail;
  for (const listed of raw.outrosNumeros ?? []) {
    if (
      isExternalNumber(listed) ||
      (listed.casaIdentificadora && houseChamber(listed.casaIdentificadora) !== target)
    )
      continue;
    const tuple = relatedIdentifier(listed);
    if (
      tuple &&
      (candidates.get(tuple.canonical)?.score ?? 0) < (listed.casaIdentificadora ? 2 : 1)
    )
      candidates.set(tuple.canonical, {
        tuple,
        basis: 'listed_number',
        score: listed.casaIdentificadora ? 2 : 1,
      });
  }
  const initial =
    raw.identificacaoProcessoInicial && parseBillIdentifier(raw.identificacaoProcessoInicial, true);
  if (initial && (!raw.siglaCasaIniciadora || houseChamber(raw.siglaCasaIniciadora) === target)) {
    const score = raw.siglaCasaIniciadora ? 2 : 1;
    if ((candidates.get(initial.canonical)?.score ?? 0) < score) {
      candidates.set(initial.canonical, { tuple: initial, basis: 'initial_identifier', score });
    }
  }
  return candidates;
}

/** Resolve a selector without authors, relations, or history; reusable by roll-call searches. */
export async function resolveBill(
  ctx: Context,
  selector: BillSelector,
  signal: AbortSignal,
  scope?: Chamber,
) {
  const requested = selector.identifier?.trim();
  const idText = selector.id?.trim();
  const camaraId = requested ? parseCamaraBillId(requested) : undefined;
  const id = camaraId ?? positiveId(idText);
  const explicit = camaraId ? 'camara' : selector.chamber;
  const parsed = requested ? parseRequestedBillIdentifier(requested) : undefined;
  const selectorConflict = requested ? Boolean(selector.chamber || idText) : !explicit || !id;
  if (selectorConflict) {
    throw validationError(
      'Pass identifier alone, such as PL 2338/2023, or pass chamber and a positive decimal id together to brparl_get_bill.',
      { reason: 'selector_conflict' },
    );
  }
  if (requested && !parsed && !camaraId)
    throw validationError(
      'Pass a bill identifier in TYPE NUMBER/YEAR form, such as PL 2338/2023, to brparl_get_bill.',
      { reason: 'identifier_format' },
    );

  const records: Partial<Record<Chamber, BillRecord>> = {};
  const trials = { camara: new Set<string>(), senado: new Set<string>() };
  const failures = new Map<Chamber, unknown>();
  const targets: readonly Chamber[] = scope ? [scope] : chambers;
  const listed = new Map<Chamber, BillRow[]>();
  let tuple = parsed;
  if (explicit && id) {
    trials[explicit].add(camaraId ? `camara:${camaraId}` : id);
    const result = await attempt(ctx, () =>
      detail(ctx, explicit, id, { identifier: id, basis: 'input_id' }, signal),
    );
    if (result.value) {
      const record = result.value;
      record.match.identifier = record.row.identifier;
      records[explicit] = record;
      // A verbatim non-standard Senado label parses to nothing, so it is never searched elsewhere.
      if (!camaraId) tuple = parseBillIdentifier(record.row.identifier);
    } else if ('error' in result) failures.set(explicit, result.error);
  }

  if (tuple) {
    const exact = tuple;
    await Promise.all(
      targets
        .filter((chamber) => chamber !== explicit)
        .map(async (chamber) => {
          trials[chamber].add(exact.canonical);
          const result = await attempt(ctx, () => exactRows(ctx, chamber, exact, signal));
          if (result.value) listed.set(chamber, result.value);
          else if ('error' in result) failures.set(chamber, result.error);
        }),
    );

    const senateRows = listed.get('senado') ?? [];
    if (senateRows.length > 1 && explicit !== 'camara') ambiguous(senateRows);
    const senateCandidates: { record: BillRecord; score: number }[] = [];
    for (let index = 0; index < senateRows.length; index += 4) {
      await Promise.all(
        senateRows.slice(index, index + 4).map(async (row) => {
          const result = await attempt(ctx, () =>
            detail(
              ctx,
              'senado',
              row.id,
              { identifier: exact.canonical, basis: 'exact_identifier' },
              signal,
            ),
          );
          if (!result.value) {
            failures.set(
              'senado',
              result.error ??
                upstreamShapeError('Senado listed a process whose detail is unavailable.'),
            );
            return;
          }
          if (result.value.row.identifier !== exact.canonical) {
            failures.set(
              'senado',
              upstreamShapeError(
                'Senado returned different bill identifiers in its list and detail.',
              ),
            );
            return;
          }
          const aliases = senateAliases(result.value, 'camara');
          const alias = aliases.get(exact.canonical);
          if (
            explicit === 'camara' &&
            !alias &&
            [...aliases.values()].some((entry) => entry.score === 2)
          )
            return;
          senateCandidates.push({
            record: result.value,
            score: explicit === 'camara' ? (alias?.score ?? 0) : 0,
          });
        }),
      );
    }
    if (senateCandidates.length && !failures.has('senado')) {
      const score = Math.max(...senateCandidates.map((entry) => entry.score));
      const top = senateCandidates.filter((entry) => entry.score === score);
      if (top.length > 1) ambiguous(top.map(({ record }) => record.row));
      const candidate = top[0];
      if (candidate) records.senado = candidate.record;
    }
  }

  /**
   * Câmara candidates come from the exact identifier and from the Câmara numbers the Senado record
   * publishes. A Senado record without a canonical tuple reaches Câmara through those numbers only.
   */
  if (targets.includes('camara') && explicit !== 'camara') {
    const candidates = new Map<string, { row: BillRow; match: BillMatch; score: number }>();
    // Exact rows carry the canonical identifier they were selected by.
    for (const row of listed.get('camara') ?? []) {
      candidates.set(row.id, {
        row,
        match: { identifier: row.identifier, basis: 'exact_identifier' },
        score: 0,
      });
    }
    const aliases = [...senateAliases(records.senado, 'camara').values()];
    for (let index = 0; index < aliases.length; index += 4) {
      await Promise.all(
        aliases.slice(index, index + 4).map(async ({ tuple: alias, basis, score }) => {
          trials.camara.add(alias.canonical);
          const result =
            alias.canonical === tuple?.canonical && listed.has('camara')
              ? { value: listed.get('camara') }
              : await attempt(ctx, () => exactRows(ctx, 'camara', alias, signal));
          if (!result.value) {
            if ('error' in result) failures.set('camara', result.error);
            return;
          }
          for (const row of result.value) {
            const previous = candidates.get(row.id);
            if (
              !previous ||
              previous.score < score ||
              (previous.score === score && previous.match.identifier > alias.canonical)
            ) {
              candidates.set(row.id, {
                row,
                match: { identifier: alias.canonical, basis },
                score,
              });
            }
          }
        }),
      );
    }
    const score = Math.max(...[...candidates.values()].map((candidate) => candidate.score));
    const top = [...candidates.values()].filter((candidate) => candidate.score === score);
    if (top.length > 1) ambiguous(top.map(({ row }) => row));
    const candidate = top[0];
    // An unavailable alias can override a match or make it ambiguous.
    if (candidate && !failures.has('camara')) {
      const result = await attempt(ctx, () =>
        detail(ctx, 'camara', candidate.row.id, candidate.match, signal),
      );
      if (result.value && result.value.row.identifier === candidate.match.identifier) {
        records.camara = result.value;
      } else
        failures.set(
          'camara',
          result.error ??
            upstreamShapeError('Câmara listed a proposition whose detail is unavailable.'),
        );
    }
  }

  const coverage: BillIdentityCoverage[] = chambers
    .filter((chamber) => trials[chamber].size)
    .map((chamber) => ({
      chamber,
      status: records[chamber]
        ? 'ok'
        : failures.has(chamber)
          ? 'unavailable'
          : 'not_found_under_known_numbers',
      identifiers_tried: [...trials[chamber]],
      ...(!records[chamber] &&
        !failures.has(chamber) && {
          explanation: camaraId
            ? 'Câmara did not return a proposition for this exact ID.'
            : 'No exact record was found under these numbers. Older bills can carry other numbers.',
        }),
    }));
  if (coverage.length && coverage.every((entry) => entry.status === 'unavailable'))
    throw failures.values().next().value;
  return {
    records,
    coverage,
    identityFailure: failures.values().next().value,
    exactCamaraSelector: camaraId !== undefined,
    sources: coverage.map(({ chamber }) => billSources[chamber]),
    identifiers_tried: [...new Set(coverage.flatMap((entry) => entry.identifiers_tried))],
  };
}
