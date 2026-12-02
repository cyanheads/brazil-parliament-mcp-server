/**
 * @fileoverview Load and page the recorded history of each identified bill stage.
 * @module services/bills/get-bill
 */
import { type Context, z } from '@cyanheads/mcp-ts-core';
import { serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import { clampLimit } from '../../mcp-server/tools/shared/page.js';
import { camaraGet, isNotFound, isTransient, startOperation } from '../parliament-client.js';
import { cachedProjection } from '../shared/projection-cache.js';
import { camaraListRow, decode } from './bill-record.js';
import {
  type BillStage,
  type BillStep,
  camaraAttachment,
  camaraAuthor,
  camaraAuthorSchema,
  camaraRelated,
  camaraStep,
  camaraStepSchema,
  isSenadoRemittance,
  type SectionCoverage,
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
const notRequested = { status: 'not_requested', total: null } satisfies SectionCoverage;
const sectionEnvelope = z.object({
  dados: z.array(z.unknown()),
  links: z.array(z.object({ rel: z.string() })).optional(),
});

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
  signal: AbortSignal,
): Promise<BillStage> {
  const path = `/proposicoes/${record.row.id}`;
  async function section<T>(route: string, project: (value: unknown) => T) {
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
          throw serviceUnavailable(`Câmara returned an incomplete ${route} section for the bill.`);
        }
        return { data: envelope.dados.map(project), headers };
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
  const label = status?.apreciacao ?? status?.descricaoTramitacao;
  const latest = steps && sortSteps(steps)[0];
  return {
    ...record.row,
    matched_by: record.match,
    explanation: raw.ementaDetalhada,
    keywords: raw.keywords,
    regime: status?.regime,
    full_text_url: raw.urlInteiroTeor,
    situation: status?.descricaoSituacao,
    situation_date: status?.dataHora,
    deliberation: label ? { label, code: status?.codSituacao, date: status?.dataHora } : undefined,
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
    },
  };
}

function senateStage(
  record: Extract<BillRecord, { chamber: 'senado' }>,
  page: History,
  includeRelated: boolean,
): BillStage {
  const raw = record.detail;
  const { authors, related, attached, steps } = senadoSections(raw, includeRelated);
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
    ...historyFields(steps, page),
    section_coverage: {
      authors: published(authors),
      related_bills: includeRelated ? published(related) : notRequested,
      attached_bills: includeRelated ? published(attached) : notRequested,
      history: published(steps),
    },
  };
}

/** Resolve the bill and return the selected history page for each stage. */
export async function getBill(
  ctx: Context,
  input: BillSelector & {
    history_limit?: number | undefined;
    history_offset: number;
    include_related: boolean;
  },
) {
  const signal = startOperation(ctx);
  const { limit, notice } = clampLimit(input.history_limit, 10, 100);
  const resolved = await resolveBill(ctx, input, signal);
  const page = { history_offset: input.history_offset, history_limit: limit };
  const includeRelated = input.include_related;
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
  const camaraResult =
    camara?.chamber === 'camara'
      ? await camaraStage(ctx, camara, page, includeRelated, signal)
      : undefined;
  const senateResult =
    senate?.chamber === 'senado' ? senateStage(senate, page, includeRelated) : undefined;
  const stages = [camaraResult, senateResult].filter((stage) => stage !== undefined);
  if (first === 'senado') stages.reverse();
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
  return {
    found: stages.length > 0,
    stages,
    initiating_chamber,
    subsequent_disposition: disposition,
    coverage: resolved.coverage,
    sources: [...new Set([...resolved.sources, ...stages.map((stage) => stage.source_url)])],
    guidance: stages.length
      ? voteGuidance
      : resolved.exactCamaraSelector
        ? 'Check the exact Câmara identifier in brparl_search_bills and use the returned identifier.'
        : missGuidance,
    notice,
  };
}
