/**
 * @fileoverview Load and page the recorded history of each identified bill stage.
 * @module services/bills/get-bill
 */
import { type Context, z } from '@cyanheads/mcp-ts-core';
import { validationError } from '@cyanheads/mcp-ts-core/errors';
import { clampLimit, listPage } from '../../mcp-server/tools/shared/page.js';
import {
  camaraGet,
  isNotFound,
  isTransient,
  senadoGet,
  startOperation,
} from '../parliament-client.js';
import { upstreamShapeError } from '../shared/parliament-wire.js';
import { cachedProjection } from '../shared/projection-cache.js';
import {
  billSources,
  camaraListRow,
  decode,
  parseBillIdentifier,
  parseCamaraBillId,
} from './bill-record.js';
import {
  type BillRapporteur,
  type BillStage,
  type BillStep,
  camaraAttachment,
  camaraAuthor,
  camaraAuthorSchema,
  camaraRelated,
  camaraStep,
  camaraStepSchema,
  distinctRows,
  isSenadoRemittance,
  type SectionCoverage,
  senadoRapporteur,
  senadoRapporteurSchema,
  senadoSections,
  sortSteps,
} from './bill-stage.js';
import {
  type BillRecord,
  type BillSelector,
  billReadError,
  houseChamber,
  resolveBill,
} from './resolve-bill.js';

const missGuidance =
  'Call brparl_search_bills with the type, number, and year to find chamber-specific records.';
const voteGuidance = 'Call brparl_search_votes with bill to find recorded roll calls.';
const labelGuidance =
  'The Senado label is not a TYPE NUMBER/YEAR citation, so brparl_search_votes cannot take it as bill. Call brparl_search_votes with chamber=senado and a start_date and end_date within one year for Senado roll calls.';
const notRequested = { status: 'not_requested', total: null } satisfies SectionCoverage;
const sectionEnvelope = z.object({
  dados: z.array(z.unknown()),
  links: z.array(z.object({ rel: z.string() })).optional(),
});

/** Point vote searches at an identifier brparl_search_votes accepts, never a verbatim label. */
function stageGuidance(stages: BillStage[]): string {
  const selectable = stages.filter(
    ({ identifier }) => parseBillIdentifier(identifier) || parseCamaraBillId(identifier),
  );
  if (selectable.length === stages.length) return voteGuidance;
  const camara = selectable.find((stage) => stage.chamber === 'camara');
  return camara
    ? `Call brparl_search_votes with chamber=camara and bill ${camara.identifier} for Câmara roll calls. ${labelGuidance}`
    : labelGuidance;
}

function published(
  rows: unknown[] | undefined,
  absent: SectionCoverage['status'] = 'not_published',
): SectionCoverage {
  return { status: rows ? 'ok' : absent, total: rows?.length ?? null };
}

type History = { history_offset: number; history_limit: number };

function historyFields(steps: BillStep[] | undefined, page: History) {
  const end = page.history_offset + page.history_limit;
  return {
    ...page,
    history_total: steps?.length ?? null,
    next_history_offset: steps && end < steps.length ? end : null,
    steps: steps ? sortSteps(steps).slice(page.history_offset, end) : [],
  };
}

async function camaraStage(
  ctx: Context,
  record: Extract<BillRecord, { chamber: 'camara' }>,
  page: History,
  includeRelated: boolean,
  includeRapporteurs: boolean,
  signal: AbortSignal,
): Promise<BillStage> {
  const path = `/proposicoes/${record.row.id}`;
  async function section<T extends Record<string, string | undefined>>(
    route: string,
    project: (value: unknown) => T,
  ) {
    try {
      return await cachedProjection(`camara-bills:${path}/${route}`, signal, async (loadSignal) => {
        const { data, headers } = await camaraGet(ctx, `${path}/${route}`, undefined, {
          signal: loadSignal,
        });
        const envelope = decode(sectionEnvelope, data, `Câmara /proposicoes/{id}/${route}`);
        const total = headers.get('x-total-count');
        if (
          envelope.links?.some((link) => link.rel === 'next') ||
          (total !== null && Number(total) !== envelope.dados.length)
        ) {
          throw upstreamShapeError(`Câmara returned an incomplete ${route} section for the bill.`);
        }
        // The count check above runs on the published rows; verbatim repeats drop only after it.
        return { data: distinctRows(envelope.dados.map(project)), headers };
      });
    } catch (error) {
      const classified = billReadError(ctx, error);
      if (!isTransient(classified) && !isNotFound(classified)) throw classified;
      return;
    }
  }
  const [authors, related, steps] = await Promise.all([
    section('autores', (row) =>
      camaraAuthor(decode(camaraAuthorSchema, row, 'Câmara proposition authors')),
    ),
    includeRelated
      ? section('relacionadas', (row) =>
          camaraRelated(decode(camaraListRow, row, 'Câmara related propositions')),
        )
      : undefined,
    section('tramitacoes', (row) =>
      camaraStep(decode(camaraStepSchema, row, 'Câmara proposition history')),
    ),
  ]);
  const raw = record.detail;
  const status = raw.statusProposicao;
  const latest = steps && sortSteps(steps)[0];
  return {
    ...record.row,
    matched_by: record.match,
    explanation: raw.ementaDetalhada,
    keywords: raw.keywords,
    regime: status?.regime,
    ...(status?.apreciacao === undefined ? {} : { appreciation: status.apreciacao }),
    full_text_url: raw.urlInteiroTeor,
    situation: status?.descricaoSituacao,
    situation_date: status?.dataHora,
    last_chamber_step:
      status?.codSituacao === '926' ||
      isSenadoRemittance(
        latest ??
          (status?.dataHora ? camaraStep({ ...status, dataHora: status.dataHora }) : undefined),
      ) ||
      undefined,
    authors: authors ?? [],
    ...(includeRelated && {
      related_bills: related ?? [],
      attached_bills: camaraAttachment(raw.uriPropPrincipal),
    }),
    ...historyFields(steps, page),
    section_coverage: {
      authors: published(authors, 'unavailable'),
      related_bills: includeRelated ? published(related, 'unavailable') : notRequested,
      attached_bills: includeRelated ? { status: 'partial', total: null } : notRequested,
      history: published(steps, 'unavailable'),
      ...(includeRapporteurs && { rapporteurs: { status: 'not_published', total: null } }),
    },
  };
}

async function senateRapporteurs(
  ctx: Context,
  processId: string,
  signal: AbortSignal,
): Promise<BillRapporteur[] | undefined> {
  try {
    return await cachedProjection(
      `senado-bills:rapporteurs:${processId}`,
      signal,
      async (loadSignal) => {
        const { data, headers } = await senadoGet(
          ctx,
          '/processo/relatoria',
          { idProcesso: processId },
          { signal: loadSignal },
        );
        const rows = decode(
          z.array(senadoRapporteurSchema),
          data,
          'Senado /processo/relatoria',
        ).map((row) => {
          if (row.idProcesso && row.idProcesso !== processId) {
            throw upstreamShapeError(
              'Senado /processo/relatoria returned a rapporteur for a different process ID.',
            );
          }
          return senadoRapporteur(row);
        });
        return { data: distinctRows(rows), headers };
      },
    );
  } catch (error) {
    const classified = billReadError(ctx, error);
    if (!isTransient(classified) && !isNotFound(classified)) throw classified;
    return;
  }
}

async function senateStage(
  ctx: Context,
  record: Extract<BillRecord, { chamber: 'senado' }>,
  page: History,
  includeRelated: boolean,
  includeRapporteurs: boolean,
  signal: AbortSignal,
): Promise<BillStage> {
  const raw = record.detail;
  const { authors, related, attached, steps } = senadoSections(raw, includeRelated);
  const rapporteurs = includeRapporteurs
    ? await senateRapporteurs(ctx, record.row.id, signal)
    : undefined;
  const decision = raw.deliberacao;
  return {
    ...record.row,
    matched_by: record.match,
    explanation: raw.conteudo?.explicacaoEmenta,
    keywords: raw.documento?.indexacao,
    full_text_url: raw.documento?.url,
    deliberation: decision?.tipoDeliberacao
      ? { label: decision.tipoDeliberacao, code: decision.siglaTipo, date: decision.data }
      : undefined,
    authors: authors ?? [],
    ...(includeRelated && { related_bills: related ?? [], attached_bills: attached ?? [] }),
    ...(includeRapporteurs && rapporteurs !== undefined && { rapporteurs }),
    ...historyFields(steps, page),
    section_coverage: {
      authors: published(authors),
      related_bills: includeRelated ? published(related) : notRequested,
      attached_bills: includeRelated ? published(attached) : notRequested,
      history: published(steps),
      ...(includeRapporteurs && { rapporteurs: published(rapporteurs, 'unavailable') }),
    },
  };
}

/** The cache retains the full source projection. Only filtered Câmara results expose detail. */
function selectRelated(stage: BillStage, type: string | undefined, notices: string[]) {
  const rows = stage.related_bills;
  if (!rows || stage.section_coverage.related_bills.status !== 'ok') return;
  let matches = type ? rows.filter((row) => row.type === type) : rows;
  if (type && !matches.length) {
    const counts = new Map<string, number>();
    for (const row of rows) {
      const key = row.type ?? 'type unavailable';
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const available = [...counts].map(([key, n]) => `${key} (${n})`).join(', ');
    notices.push(
      available
        ? `${stage.chamber} ${stage.identifier}: no matching related type. Available: ${available}.`
        : `${stage.chamber} ${stage.identifier}: no related bills published.`,
    );
  }
  if (stage.chamber === 'senado') {
    matches = distinctRows(matches.map(({ type: _type, ...row }) => row));
  } else if (!type) {
    matches = distinctRows(
      matches.map(({ id, identifier, type, source_url }) => ({ id, identifier, type, source_url })),
    );
  }
  stage.related_bills = matches;
  stage.section_coverage.related_bills.total = matches.length;
}

/** Resolve the bill and return independent history and supplementary pages for each stage. */
export async function getBill(
  ctx: Context,
  input: BillSelector & {
    history_limit?: number | undefined;
    history_offset: number;
    list_limit?: number | undefined;
    list_offset?: number | undefined;
    related_type?: string | undefined;
    include_related: boolean;
    include_rapporteurs: boolean;
  },
) {
  const relatedType = input.related_type?.trim().toUpperCase() || undefined;
  if (relatedType && !input.include_related) {
    throw validationError('related_type requires related bills in brparl_get_bill.', {
      reason: 'related_type_conflict',
    });
  }
  const signal = startOperation(ctx);
  const { limit, notice } = clampLimit(input.history_limit, 10, 100);
  const resolved = await resolveBill(ctx, input, signal);
  const page = { history_offset: input.history_offset, history_limit: limit };
  const includeRelated = input.include_related;
  const includeRapporteurs = input.include_rapporteurs;
  const camara = resolved.records.camara;
  const senate = resolved.records.senado;
  if (!camara && !senate && resolved.identityFailure !== undefined) throw resolved.identityFailure;
  const declaredInitiator =
    senate?.chamber === 'senado' ? houseChamber(senate.detail.siglaCasaIniciadora) : undefined;
  const objectiveInitiator =
    senate?.row.objective?.trim().toLowerCase() === 'iniciadora'
      ? houseChamber(senate.row.identifying_house)
      : undefined;
  const initiating_chamber = declaredInitiator ?? objectiveInitiator;
  const first = initiating_chamber ?? input.chamber ?? 'camara';
  const [camaraResult, senateResult] = await Promise.all([
    camara?.chamber === 'camara'
      ? camaraStage(ctx, camara, page, includeRelated, includeRapporteurs, signal)
      : undefined,
    senate?.chamber === 'senado'
      ? senateStage(ctx, senate, page, includeRelated, includeRapporteurs, signal)
      : undefined,
  ]);
  const stages = [camaraResult, senateResult].filter((stage) => stage !== undefined);
  if (first === 'senado') stages.reverse();
  const lists = listPage(input);
  const notices: string[] = [];
  if (notice) notices.push(`history_limit: ${notice}`);
  if (lists.notice) notices.push(lists.notice);
  let hasMore = stages.some((stage) => stage.next_history_offset !== null);
  let unknown = stages.some((stage) => stage.history_total === null);
  for (const stage of stages) {
    selectRelated(stage, relatedType, notices);
    for (const key of ['authors', 'related_bills', 'attached_bills'] as const) {
      const rows = stage[key];
      if (!rows) continue;
      if (stage.section_coverage[key].status === 'unavailable') unknown = true;
      if (rows.length > lists.end) {
        hasMore = true;
        notices.push(
          `${stage.chamber} ${stage.identifier} ${key}: continue with list_offset=${lists.end}.`,
        );
      }
    }
    stage.authors = stage.authors.slice(lists.start, lists.end);
    if (stage.related_bills)
      stage.related_bills = stage.related_bills.slice(lists.start, lists.end);
    if (stage.attached_bills)
      stage.attached_bills = stage.attached_bills.slice(lists.start, lists.end);
  }
  const disposition =
    camaraResult?.last_chamber_step &&
    senateResult &&
    (senateResult.situation || senateResult.deliberation || senateResult.generated_norm)
      ? {
          situation: senateResult.situation,
          date: senateResult.situation_date,
          deliberation: senateResult.deliberation,
          generated_norm: senateResult.generated_norm,
          source_url: senateResult.source_url,
        }
      : undefined;
  const rapporteurSources =
    includeRapporteurs && senate?.chamber === 'senado'
      ? [`${billSources.senado}/relatoria?idProcesso=${senate.row.id}`]
      : [];
  return {
    found: stages.length > 0,
    stages,
    initiating_chamber,
    subsequent_disposition: disposition,
    coverage: resolved.coverage,
    sources: [
      ...new Set([
        ...resolved.sources,
        ...stages.map((stage) => stage.source_url),
        ...rapporteurSources,
      ]),
    ],
    guidance: stages.length
      ? stageGuidance(stages)
      : resolved.exactCamaraSelector
        ? 'Check the exact Câmara identifier in brparl_search_bills and use the returned identifier.'
        : missGuidance,
    notice: notices.join(' '),
    has_more: hasMore || (unknown ? null : false),
  };
}
