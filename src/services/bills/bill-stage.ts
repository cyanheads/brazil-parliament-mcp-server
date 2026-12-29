/**
 * @fileoverview Allowlisted bill detail, author, relationship and history projections.
 * @module services/bills/bill-stage
 */
import { z } from '@cyanheads/mcp-ts-core';
import {
  billRowSchema,
  camaraBill,
  camaraListRow,
  compareBillIds,
  parseBillIdentifier,
  positiveId,
  senadoBill,
  senadoListRow,
  upstreamCode,
  upstreamId,
  upstreamText,
  yesNo,
} from './bill-record.js';

const authorSchema = z
  .object({
    id: z.string().optional().describe('Published author ID.'),
    name: z.string().describe('Author name as published.'),
    role: z.string().optional().describe('Published role or author type.'),
    source_url: z.string().optional().describe('Published author URL.'),
    party: z.string().optional().describe('Published party.'),
    state: z.string().optional().describe('Published state abbreviation.'),
  })
  .describe('A published bill author.');
const rapporteurSchema = z
  .object({
    id: z.string().optional().describe('Published rapporteur assignment ID.'),
    role: z.string().optional().describe('Published rapporteur role.'),
    member_id: z.string().optional().describe('Published senator ID.'),
    member_name: z.string().describe('Published parliamentary name of the rapporteur.'),
    party: z.string().optional().describe('Published party abbreviation.'),
    state: z.string().optional().describe('Published state abbreviation.'),
    body_id: z.string().optional().describe('Published committee or body ID.'),
    body_sigla: z.string().optional().describe('Published committee or body abbreviation.'),
    body_name: z.string().optional().describe('Published committee or body name.'),
    start_date: z.string().optional().describe('Published designation date or timestamp.'),
    end_date: z
      .string()
      .optional()
      .describe('Published dismissal or conclusion date or timestamp.'),
    termination_reason: z.string().optional().describe('Published reason the assignment ended.'),
    current: z.boolean().describe('True when no end_date is published for this assignment.'),
  })
  .describe('A published Senado rapporteur assignment.');
const relatedSchema = z
  .object({
    id: z.string().optional().describe('Published ID for the related record.'),
    identifier: z.string().optional().describe('Published bill identifier.'),
    type: z.string().optional().describe('Published legislative document type abbreviation.'),
    number: z
      .string()
      .optional()
      .describe('Published Câmara document number when filtering by related_type.'),
    summary: z
      .string()
      .optional()
      .describe('Original Câmara ementa when filtering by related_type.'),
    presented_on: z
      .string()
      .optional()
      .describe('Published Câmara presentation date or timestamp when filtering by related_type.'),
    relation: z
      .string()
      .optional()
      .describe(
        'Explicit relationship, including direction when applicable. A Senado attachment appends its published period, such as Tramitação conjunta (2023-08-16 to 2024-02-21), (from 2023-08-16), or (until 2024-02-21).',
      ),
    source_url: z.string().optional().describe('Published related record URL.'),
  })
  .describe('A bill linked to this stage.');
const stepSchema = z
  .object({
    id: z.string().optional().describe('Native identifier for the recorded step.'),
    sequence: z.string().optional().describe('Native sequence for the recorded step.'),
    date: z.string().describe('Published date and time of the step.'),
    body: z.string().optional().describe('Legislative body that recorded the step.'),
    situation: z.string().optional().describe('Published situation description.'),
    situation_code: z.string().optional().describe('Published situation code.'),
    action: z.string().optional().describe('Published type of action.'),
    description: z.string().optional().describe('Original description of the step.'),
    source_url: z.string().optional().describe('Published step description URL.'),
  })
  .describe('An original procedural step.');
const deliberationSchema = z.object({
  label: z.string().describe('Published deliberation description.'),
  code: z.string().optional().describe('Published deliberation code.'),
  date: z.string().optional().describe('Date or timestamp of the deliberation.'),
});
export const matchSchema = z.object({
  identifier: z.string().describe('Bill identifier used to match the stage.'),
  basis: z
    .enum(['input_id', 'exact_identifier', 'listed_number', 'initial_identifier'])
    .describe('Evidence that identifies the stage.'),
});
const sectionSchema = z.object({
  status: z
    .enum(['ok', 'unavailable', 'not_published', 'partial', 'not_requested'])
    .describe('Availability of the section.'),
  total: z.number().nullable().describe('Total published rows, or null when unknown.'),
});
export const stageSchema = billRowSchema
  .extend({
    explanation: z.string().optional().describe('Published expanded explanation.'),
    keywords: z.string().optional().describe('Original indexing terms.'),
    authors: z.array(authorSchema).describe('Page of distinct authors in source order.'),
    regime: z.string().optional().describe('Published procedural regime.'),
    appreciation: z
      .string()
      .optional()
      .describe('Câmara appreciation regime identifying which body decides the bill.'),
    deliberation: deliberationSchema.optional().describe('Published Senado deliberation.'),
    full_text_url: z.string().optional().describe('Published full text URL.'),
    related_bills: z
      .array(relatedSchema)
      .optional()
      .describe('Page of matching related bills in source order, omitted when not requested.'),
    attached_bills: z
      .array(relatedSchema)
      .optional()
      .describe('Page of attachments with an explicit relation, omitted when not requested.'),
    rapporteurs: z
      .array(rapporteurSchema)
      .optional()
      .describe(
        'Published Senado rapporteur assignments, included only when include_rapporteurs is true.',
      ),
    matched_by: matchSchema.describe('Evidence used to include this stage.'),
    last_chamber_step: z
      .boolean()
      .optional()
      .describe('True when Câmara reports its last step or remittance to Senado.'),
    history_total: z
      .number()
      .nullable()
      .describe('Total recorded history steps, or null when unavailable.'),
    history_offset: z.number().describe('Offset applied to this stage history.'),
    history_limit: z.number().describe('Page size applied to this stage history.'),
    next_history_offset: z
      .number()
      .nullable()
      .describe('Next offset for this stage history, or null when none is known.'),
    steps: z.array(stepSchema).describe('Recorded steps in descending date and sequence order.'),
    section_coverage: z
      .object({
        authors: sectionSchema.describe('Author coverage.'),
        related_bills: sectionSchema.describe(
          'Coverage and distinct matching count before list paging.',
        ),
        attached_bills: sectionSchema.describe('Machine-readable attachment coverage.'),
        history: sectionSchema.describe('Recorded steps coverage.'),
        rapporteurs: sectionSchema
          .optional()
          .describe(
            'Rapporteur assignment coverage, present only when include_rapporteurs is true.',
          ),
      })
      .describe('Availability and counts for supplementary sections.'),
  })
  .describe('One identified chamber stage and its recorded history page.');

export type BillStage = z.infer<typeof stageSchema>;
export type BillMatch = z.infer<typeof matchSchema>;
export type BillStep = z.infer<typeof stepSchema>;
export type BillAuthor = z.infer<typeof authorSchema>;
export type BillRapporteur = z.infer<typeof rapporteurSchema>;
export type RelatedBill = z.infer<typeof relatedSchema>;
export type SectionCoverage = z.infer<typeof sectionSchema>;

export const camaraStepSchema = z.object({
  dataHora: z.string().min(1),
  sequencia: upstreamId,
  siglaOrgao: upstreamText,
  codSituacao: upstreamCode,
  descricaoSituacao: upstreamText,
  descricaoTramitacao: upstreamText,
  despacho: upstreamText,
  url: upstreamText,
  regime: upstreamText,
  apreciacao: upstreamText,
});
export const camaraDetailSchema = camaraListRow.extend({
  statusProposicao: camaraStepSchema.extend({ dataHora: upstreamText }).nullish(),
  ementaDetalhada: upstreamText,
  keywords: upstreamText,
  urlInteiroTeor: upstreamText,
  uriPropPrincipal: upstreamText,
});
export const camaraAuthorSchema = z.object({
  nome: z.string().min(1),
  uri: upstreamText,
  tipo: upstreamText,
  siglaPartido: upstreamText,
  siglaUf: upstreamText,
});
function idFromUrl(url: string | undefined): string | undefined {
  return positiveId(url?.match(/\/([0-9]+)\/?(?:[?#].*)?$/)?.[1]);
}

/** Project an author from the Câmara authors list. */
export function camaraAuthor(raw: z.infer<typeof camaraAuthorSchema>): BillAuthor {
  return {
    id: idFromUrl(raw.uri),
    name: raw.nome,
    role: raw.tipo,
    source_url: raw.uri,
    party: raw.siglaPartido,
    state: raw.siglaUf,
  };
}

/** Project an explicitly related Câmara bill without assigning an undocumented relation. */
export function camaraRelated(raw: z.infer<typeof camaraListRow>): RelatedBill {
  const row = camaraBill(raw);
  return {
    id: row.id,
    identifier: row.identifier,
    type: row.type,
    source_url: row.source_url,
    ...(raw.numero && { number: raw.numero }),
    ...(row.summary && { summary: row.summary }),
    ...(row.presented_on && { presented_on: row.presented_on }),
  };
}

/** Project a Câmara procedural step. */
export function camaraStep(raw: z.infer<typeof camaraStepSchema>): BillStep {
  return {
    date: raw.dataHora,
    sequence: raw.sequencia,
    body: raw.siglaOrgao,
    situation: raw.descricaoSituacao,
    situation_code: raw.codSituacao,
    action: raw.descricaoTramitacao,
    description: raw.despacho,
    source_url: raw.url,
  };
}

const senadoRelationSchema = z.object({
  idOutroProcesso: upstreamId,
  sigla: upstreamText,
  numero: upstreamCode,
  ano: upstreamCode,
  tipoRelacao: upstreamText,
  casaIdentificadora: upstreamText,
  externaAoCongresso: upstreamText,
  url: upstreamText,
});
const senadoAttachmentSchema = z.object({
  id: upstreamId,
  identificacao: upstreamText,
  tipoApensamento: upstreamText,
  dataApensamento: upstreamText,
  dataDesapensamento: upstreamText,
  url: upstreamText,
});
const senadoAuthorSchema = z.object({
  autor: z.string().min(1),
  codigoParlamentar: upstreamId,
  idEnte: upstreamId,
  descricaoTipo: upstreamText,
  siglaTipo: upstreamText,
  siglaPartido: upstreamText,
  uf: upstreamText,
  url: upstreamText,
});
const senadoStepSchema = z.object({
  id: upstreamId,
  data: z.string().min(1),
  descricao: upstreamText,
  siglaSituacaoIniciada: upstreamText,
  colegiado: z.object({ sigla: upstreamText, nome: upstreamText }).nullish(),
  url: upstreamText,
});
export const senadoRapporteurSchema = z.object({
  id: upstreamId,
  idProcesso: upstreamId,
  descricaoTipoRelator: upstreamText,
  codigoParlamentar: upstreamId,
  nomeParlamentar: z.string().min(1),
  siglaPartidoParlamentar: upstreamText,
  ufParlamentar: upstreamText,
  codigoColegiado: upstreamId,
  siglaColegiado: upstreamText,
  nomeColegiado: upstreamText,
  dataDesignacao: upstreamText,
  dataDestituicao: upstreamText,
  descricaoTipoEncerramento: upstreamText,
});

/** Project one Senado rapporteur assignment from /processo/relatoria. */
export function senadoRapporteur(raw: z.infer<typeof senadoRapporteurSchema>): BillRapporteur {
  return {
    ...(raw.id !== undefined && { id: raw.id }),
    ...(raw.descricaoTipoRelator !== undefined && { role: raw.descricaoTipoRelator }),
    ...(raw.codigoParlamentar !== undefined && { member_id: raw.codigoParlamentar }),
    member_name: raw.nomeParlamentar,
    ...(raw.siglaPartidoParlamentar !== undefined && { party: raw.siglaPartidoParlamentar }),
    ...(raw.ufParlamentar !== undefined && { state: raw.ufParlamentar }),
    ...(raw.codigoColegiado !== undefined && { body_id: raw.codigoColegiado }),
    ...(raw.siglaColegiado !== undefined && { body_sigla: raw.siglaColegiado }),
    ...(raw.nomeColegiado !== undefined && { body_name: raw.nomeColegiado }),
    ...(raw.dataDesignacao !== undefined && { start_date: raw.dataDesignacao }),
    ...(raw.dataDestituicao !== undefined && { end_date: raw.dataDestituicao }),
    ...(raw.descricaoTipoEncerramento !== undefined && {
      termination_reason: raw.descricaoTipoEncerramento,
    }),
    current: raw.dataDestituicao === undefined,
  };
}

export const senadoDetailSchema = senadoListRow.extend({
  sigla: upstreamText,
  numero: upstreamCode,
  ano: upstreamCode,
  conteudo: z.object({ ementa: upstreamText, explicacaoEmenta: upstreamText }).nullish(),
  documento: z
    .object({
      dataApresentacao: upstreamText,
      indexacao: upstreamText,
      url: upstreamText,
      autoria: z.array(senadoAuthorSchema).nullish(),
    })
    .nullish(),
  outrosNumeros: z.array(senadoRelationSchema).nullish(),
  processosRelacionados: z.array(senadoRelationSchema).nullish(),
  apensadoA: z.array(senadoAttachmentSchema).nullish(),
  autuacoes: z
    .array(z.object({ informesLegislativos: z.array(senadoStepSchema).nullish() }))
    .nullish(),
  identificacaoProcessoInicial: upstreamText,
  siglaCasaIniciadora: upstreamText,
  deliberacao: z
    .object({ tipoDeliberacao: upstreamText, siglaTipo: upstreamText, data: upstreamText })
    .nullish(),
});
export type CamaraDetail = z.infer<typeof camaraDetailSchema>;
export type SenadoDetail = z.infer<typeof senadoDetailSchema>;

/** Project a Senado detail using its document and content metadata. */
export function senadoDetailBill(raw: SenadoDetail) {
  const tuple = parseBillIdentifier(`${raw.sigla ?? ''} ${raw.numero ?? ''}/${raw.ano ?? ''}`);
  return senadoBill(
    {
      ...raw,
      ementa: raw.conteudo?.ementa,
      dataApresentacao: raw.documento?.dataApresentacao,
    },
    { tuple, sigla: raw.sigla },
  );
}

/** Return a canonical number from Senado's cross-reference tuple fields. */
export function relatedIdentifier(raw: z.infer<typeof senadoRelationSchema>) {
  return parseBillIdentifier(`${raw.sigla ?? ''} ${raw.numero ?? ''}/${raw.ano ?? ''}`);
}

/** Display a cross-reference: canonical when it parses, else the verbatim SIGLA NUMERO/ANO tuple. */
function relatedLabel(raw: z.infer<typeof senadoRelationSchema>): string | undefined {
  const { sigla, numero, ano } = raw;
  return (
    relatedIdentifier(raw)?.canonical ??
    (sigla && numero && ano ? `${sigla.trim()} ${numero.trim()}/${ano.trim()}` : undefined)
  );
}

/** Keep the published attachment period in the relation, so each period stays its own row. */
function attachmentRelation(raw: z.infer<typeof senadoAttachmentSchema>): string {
  const relation = raw.tipoApensamento ?? 'attached_to';
  const { dataApensamento: from, dataDesapensamento: until } = raw;
  if (from && until) return `${relation} (${from} to ${until})`;
  if (from) return `${relation} (from ${from})`;
  if (until) return `${relation} (until ${until})`;
  return relation;
}

/**
 * Drop a row that equals an earlier one in every projected field, keeping source order. Both
 * APIs list some rows more than once; rows differing in any field a caller sees stay separate.
 */
export function distinctRows<T extends Record<string, string | boolean | undefined>>(
  rows: T[],
): T[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const key = JSON.stringify(
      Object.entries(row)
        .filter(([, value]) => value !== undefined)
        .toSorted(([first], [second]) => (first < second ? -1 : 1)),
    );
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Câmara principal URLs carry an explicit attachment direction. */
export function camaraAttachment(url: string | undefined): RelatedBill[] {
  return url ? [{ id: idFromUrl(url), relation: 'attached_to', source_url: url }] : [];
}

/** Retain the source sigla for filtering even on rows with an incomplete citation. */
export function senadoSections(raw: SenadoDetail, includeRelated: boolean) {
  const authors = raw.documento?.autoria?.map(
    (author): BillAuthor => ({
      id: author.codigoParlamentar ?? author.idEnte,
      name: author.autor,
      role: author.descricaoTipo ?? author.siglaTipo,
      party: author.siglaPartido,
      state: author.uf,
      source_url: author.url,
    }),
  );
  const related = includeRelated
    ? raw.processosRelacionados?.map(
        (row): RelatedBill => ({
          id: row.idOutroProcesso,
          type: row.sigla?.trim().toUpperCase(),
          identifier: relatedLabel(row),
          relation: row.tipoRelacao,
          source_url: row.url,
        }),
      )
    : undefined;
  const attached = includeRelated
    ? raw.apensadoA?.map(
        (row): RelatedBill => ({
          id: row.id,
          identifier: row.identificacao,
          relation: attachmentRelation(row),
          source_url: row.url,
        }),
      )
    : undefined;
  const steps = raw.autuacoes?.flatMap((entry) =>
    (entry.informesLegislativos ?? []).map(
      (row): BillStep => ({
        id: row.id,
        date: row.data,
        body: row.colegiado?.sigla ?? row.colegiado?.nome,
        situation_code: row.siglaSituacaoIniciada,
        description: row.descricao,
        source_url: row.url,
      }),
    ),
  );
  const distinct = <T extends Record<string, string | undefined>>(rows: T[] | undefined) =>
    rows && distinctRows(rows);
  return {
    authors: distinct(authors),
    related: distinct(related),
    attached: distinct(attached),
    steps: distinct(steps),
  };
}

/** Sort histories newest first, retaining source order when date and native sequence tie. */
export function sortSteps(steps: BillStep[]): BillStep[] {
  return steps.toSorted(
    (first, second) =>
      second.date.replace(' ', 'T').localeCompare(first.date.replace(' ', 'T')) ||
      compareBillIds(second.sequence ?? second.id ?? '', first.sequence ?? first.id ?? ''),
  );
}

/** Explicit Senate remittances are distinct from procedural references to Senado. */
export function isSenadoRemittance(step: BillStep | undefined): boolean {
  if (!step) return false;
  return (
    step.situation_code === '926' ||
    [step.action, step.situation, step.description].some(
      (value) => value && /\bremetid[oa]s?\s+ao\s+senado(?:\s+federal)?\b/i.test(value),
    )
  );
}

/** An explicitly external alias cannot identify a legislative chamber record. */
export function isExternalNumber(raw: z.infer<typeof senadoRelationSchema>): boolean {
  return yesNo(raw.externaAoCongresso) === true;
}
