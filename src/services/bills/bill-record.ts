/**
 * @fileoverview Bill identifiers and projections from the two legislative APIs.
 * @module services/bills/bill-record
 */
import { z } from '@cyanheads/mcp-ts-core';
import { serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';

export const billRowSchema = z
  .object({
    chamber: z.enum(['camara', 'senado']).describe('Chamber that publishes the record.'),
    id: z.string().describe('Chamber-specific proposition or process ID.'),
    identifier: z
      .string()
      .describe('Canonical bill identifier accepted by brparl_get_bill and brparl_search_votes.'),
    published_identifier: z
      .string()
      .optional()
      .describe('Verbatim Senado identifier when it differs from the canonical identifier.'),
    type: z.string().describe('Legislative document type abbreviation.'),
    summary: z.string().optional().describe('Original ementa in Portuguese.'),
    presented_on: z.string().optional().describe('Published presentation date or timestamp.'),
    source_url: z.string().describe('Official source record URL.'),
    identifying_house: z
      .string()
      .optional()
      .describe('House assigned to the record by Senado, including CN for Congresso Nacional.'),
    legacy_matter_id: z.string().optional().describe('Legacy Senado matter ID.'),
    situation: z.string().optional().describe('Current situation as recorded by the source.'),
    situation_date: z.string().optional().describe('Date or timestamp of the recorded situation.'),
    in_progress: z
      .boolean()
      .optional()
      .describe('Whether Senado reports the process is still in progress.'),
    objective: z.string().optional().describe('Published purpose of the process stage.'),
    generated_norm: z
      .object({
        label: z.string().describe('Published description of the generated legal norm.'),
        type: z.string().optional().describe('Published type of the generated norm.'),
        number: z.string().optional().describe('Number of the generated norm.'),
        year: z.number().optional().describe('Year of the generated norm.'),
        url: z.string().optional().describe('Published source URL for the norm.'),
      })
      .optional()
      .describe('Legal norm resulting from the process.'),
  })
  .describe('A legislative record published by Câmara or Senado.');

export type BillRow = z.infer<typeof billRowSchema>;
type BillNumber = { number: string; reissue?: string };
export type BillIdentifier = BillNumber & { type: string; year: number; canonical: string };

const billTypePattern = /^[\p{L}\p{N}][\p{L}\p{N}-]*(?:\.[\p{L}\p{N}][\p{L}\p{N}-]*)*$/u;

/** Normalize a published document type sigla, including dotted codes. */
export function parseBillType(value: string): string | undefined {
  const type = value.trim().toUpperCase();
  return billTypePattern.test(type) ? type : undefined;
}

/** Convert a positive source ID or bill number without losing precision. */
export function positiveId(value: unknown): string | undefined {
  const text = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
  if (typeof text !== 'string' || !/^0*[1-9][0-9]*$/.test(text.trim())) return;
  return text.trim().replace(/^0+/, '');
}

/** Parse the base number and optional reissue sequence independently. */
export function parseBillNumber(value: string): BillNumber | undefined {
  const match = /^([0-9]+)(?:\s*-\s*([0-9]+))?$/.exec(value.trim());
  const number = positiveId(match?.[1]);
  const reissue = positiveId(match?.[2]);
  if (!number || (match?.[2] !== undefined && !reissue)) return;
  return { number, ...(reissue && { reissue }) };
}

/** Parse caller identifiers or a source identifier with a published stage suffix. */
export function parseBillIdentifier(value: string, source = false): BillIdentifier | undefined {
  const match = /^(\S+)\s+([0-9]+(?:\s*-\s*[0-9]+)?)\s*\/\s*([0-9]{4})(.*)$/u.exec(value.trim());
  if (!match || (!source && match[4]) || (source && match[4] && !/^\s+(?:\(|-)/.test(match[4])))
    return;
  const type = parseBillType(match[1] ?? '');
  const number = parseBillNumber(match[2] ?? '');
  const year = Number(match[3]);
  if (!type || !number || year < 1000) return;
  return {
    ...number,
    type,
    year,
    canonical: `${type} ${number.number}${number.reissue ? `-${number.reissue}` : ''}/${year}`,
  };
}

export const upstreamText = z
  .string()
  .nullish()
  .transform((value) => (value?.trim() ? value : undefined));
export const upstreamId = z.union([z.string(), z.number()]).nullish().transform(positiveId);
export const upstreamCode = z
  .union([z.string(), z.number()])
  .nullish()
  .transform((value) => (value == null || value === '' ? undefined : String(value)));

/** Parse and explain an integration error without reflecting raw upstream values. */
export function decode<T>(schema: z.ZodType<T>, value: unknown, route: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw serviceUnavailable(`Unexpected bill response from ${route}.`);
  return parsed.data;
}

export const camaraListRow = z.object({
  id: upstreamId,
  siglaTipo: upstreamText,
  numero: upstreamId,
  ano: upstreamCode,
  ementa: upstreamText,
  dataApresentacao: upstreamText,
  uri: upstreamText,
});

/** Compare decimal source IDs without coercing them to numbers. */
export function compareBillIds(first: string, second: string): number {
  return first.length - second.length || first.localeCompare(second);
}

/** Normalize legislative yes/no flags while preserving unknown values. */
export function yesNo(value: string | undefined): boolean | undefined {
  const text = value?.trim().toUpperCase();
  if (text === 'S' || text === 'SIM') return true;
  if (text === 'N' || text === 'NÃO' || text === 'NAO') return false;
  return undefined;
}

/** Retain published wording, including significant internal whitespace. */
export function camaraBill(raw: z.infer<typeof camaraListRow>): BillRow {
  const tuple = parseBillIdentifier(
    `${raw.siglaTipo ?? ''} ${raw.numero ?? ''}/${raw.ano ?? ''}`,
    true,
  );
  if (!raw.id || !tuple)
    throw serviceUnavailable('Câmara returned a proposition without a usable identifier.');
  return {
    chamber: 'camara',
    id: raw.id,
    identifier: tuple.canonical,
    type: tuple.type,
    summary: raw.ementa,
    presented_on: raw.dataApresentacao,
    source_url: raw.uri ?? `https://dadosabertos.camara.leg.br/api/v2/proposicoes/${raw.id}`,
  };
}

export const senadoListRow = z.object({
  id: upstreamId,
  identificacao: upstreamText,
  casaIdentificadora: upstreamText,
  codigoMateria: upstreamId,
  ementa: upstreamText,
  dataApresentacao: upstreamText,
  situacaoAtual: upstreamText,
  dataSituacaoAtual: upstreamText,
  tramitando: upstreamText,
  objetivo: upstreamText,
  normaGerada: z.union([
    upstreamText,
    z.object({
      descricao: upstreamText,
      tipo: upstreamText,
      numero: upstreamId,
      anoAssinatura: upstreamCode,
      url: upstreamText,
    }),
  ]),
});

/** Project a Senado process using a detail tuple or the canonical part of its published label. */
export function senadoBill(
  raw: z.infer<typeof senadoListRow>,
  detailTuple?: BillIdentifier,
): BillRow {
  const published = raw.identificacao ? parseBillIdentifier(raw.identificacao, true) : undefined;
  if (
    published?.reissue &&
    detailTuple &&
    (published.type !== detailTuple.type ||
      published.number !== detailTuple.number ||
      published.year !== detailTuple.year ||
      (detailTuple.reissue && published.reissue !== detailTuple.reissue))
  ) {
    throw serviceUnavailable('Senado returned conflicting bill and reissue identifiers.');
  }
  const tuple = published?.reissue ? published : (detailTuple ?? published);
  if (!raw.id || !tuple)
    throw serviceUnavailable('Senado returned a process without a usable bill identifier.');
  const norm = raw.normaGerada;
  const generated =
    typeof norm === 'string'
      ? { label: norm }
      : norm?.descricao
        ? {
            label: norm.descricao,
            type: norm.tipo,
            number: norm.numero,
            year:
              norm.anoAssinatura && /^[0-9]{4}$/.test(norm.anoAssinatura)
                ? Number(norm.anoAssinatura)
                : undefined,
            url: norm.url,
          }
        : undefined;
  return {
    chamber: 'senado',
    id: raw.id,
    identifier: tuple.canonical,
    published_identifier: raw.identificacao !== tuple.canonical ? raw.identificacao : undefined,
    type: tuple.type,
    summary: raw.ementa,
    presented_on: raw.dataApresentacao,
    source_url: `https://legis.senado.leg.br/dadosabertos/processo/${raw.id}`,
    identifying_house: raw.casaIdentificadora,
    legacy_matter_id: raw.codigoMateria,
    situation: raw.situacaoAtual,
    situation_date: raw.dataSituacaoAtual,
    in_progress: yesNo(raw.tramitando),
    objective: raw.objetivo,
    generated_norm: generated,
  };
}
