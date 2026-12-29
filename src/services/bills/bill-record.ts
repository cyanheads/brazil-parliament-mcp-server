/**
 * @fileoverview Bill identifiers and projections from the two legislative APIs.
 * @module services/bills/bill-record
 */
import { z } from '@cyanheads/mcp-ts-core';
import { camaraBase, senadoBase, upstreamShapeError } from '../shared/parliament-wire.js';

export const billSources = {
  camara: `${camaraBase}/proposicoes`,
  senado: `${senadoBase}/processo`,
} as const;

export const billRowSchema = z
  .object({
    chamber: z.enum(['camara', 'senado']).describe('Chamber that publishes the record.'),
    id: z.string().describe('Chamber-specific proposition or process ID.'),
    identifier: z
      .string()
      .describe(
        'Reusable bill citation or Câmara proposition selector, such as camara:2645231. A Senado label that is not a TYPE NUMBER/YEAR citation, such as RQS 11A/2019, is returned verbatim; select that record by chamber and id.',
      ),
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

/** Normalize dotted codes and resolve aliases only in caller-supplied selectors. */
export function parseBillType(value: string, origin: 'caller' | 'source'): string | undefined {
  const type = value.trim().toUpperCase();
  if (origin === 'caller' && type === 'MP') return 'MPV';
  return billTypePattern.test(type) ? type : undefined;
}

/** Convert a positive source ID or bill number without losing precision. */
export function positiveId(value: unknown): string | undefined {
  const text = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
  if (typeof text !== 'string' || !/^0*[1-9][0-9]*$/.test(text.trim())) return;
  return text.trim().replace(/^0+/, '');
}

/** Normalize a positive decimal with optional Brazilian thousands grouping. */
export function groupedDecimal(value: string): string | undefined {
  const text = value.trim();
  if (!text.includes('.')) return positiveId(text);
  if (!/^[0-9]{1,3}(?:\.[0-9]{3})+$/.test(text)) return;
  return positiveId(text.replaceAll('.', ''));
}

/** Read the exact Câmara proposition selector emitted for year-zero records. */
export function parseCamaraBillId(value: string): string | undefined {
  const match = /^camara:([0-9]+)$/i.exec(value.trim());
  return positiveId(match?.[1]);
}

/** Parse the base number and optional reissue sequence independently. */
export function parseBillNumber(value: string): BillNumber | undefined {
  const match = /^([0-9.]+)(?:\s*-\s*([0-9]+))?$/.exec(value.trim());
  if (!match?.[1]) return;
  const number = groupedDecimal(match[1]);
  const reissue = positiveId(match?.[2]);
  if (!number || (match?.[2] !== undefined && !reissue)) return;
  return { number, ...(reissue && { reissue }) };
}

/** Parse official tuples, optionally allowing a published stage suffix. */
export function parseBillIdentifier(value: string, source = false): BillIdentifier | undefined {
  return readIdentifier(value, source ? 'label' : 'tuple');
}

/** Resolve caller abbreviations before matching records or constructing vote URLs. */
export function parseRequestedBillIdentifier(value: string): BillIdentifier | undefined {
  return readIdentifier(value, 'caller');
}

function readIdentifier(
  value: string,
  origin: 'caller' | 'label' | 'tuple',
): BillIdentifier | undefined {
  // Without whitespace, the first ASCII digit starts the number. Digit-bearing siglas require a separator.
  const match =
    /^(?:(Projeto\s+de\s+Lei|\S+)\s+(?:(?:n[º°]|n\.º|no\.)\s*)?|(\p{L}+(?:[.-]\p{L}+)*)(?=[0-9]))([0-9.]+(?:\s*-\s*[0-9]+)?)(?:\s*\/\s*|\s*,\s*de\s+)([0-9]{4})(.*)$/iu.exec(
      value.trim(),
    );
  if (!match) return;
  const [, spacedType, compactType, billNumber, yearText, suffix] = match;
  if (suffix && (origin !== 'label' || !/^\s+(?:\(|-)/.test(suffix))) return;
  const sigla = spacedType ?? compactType ?? '';
  const type = /^projeto\s+de\s+lei$/i.test(sigla)
    ? 'PL'
    : parseBillType(sigla, origin === 'caller' ? 'caller' : 'source');
  const number = parseBillNumber(billNumber ?? '');
  const year = Number(yearText);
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
  if (!parsed.success) throw upstreamShapeError(`Unexpected bill response from ${route}.`);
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
  const yearZero = raw.ano === '0';
  const tuple = yearZero
    ? undefined
    : parseBillIdentifier(`${raw.siglaTipo ?? ''} ${raw.numero ?? ''}/${raw.ano ?? ''}`, true);
  const type = yearZero ? parseBillType(raw.siglaTipo ?? '', 'source') : tuple?.type;
  const identifier = yearZero && raw.id ? `camara:${raw.id}` : tuple?.canonical;
  if (!raw.id || !type || !identifier)
    throw upstreamShapeError('Câmara returned a proposition without a usable identifier.');
  return {
    chamber: 'camara',
    id: raw.id,
    identifier,
    type,
    summary: raw.ementa,
    presented_on: raw.dataApresentacao,
    source_url: raw.uri ?? `${billSources.camara}/${raw.id}`,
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

/**
 * Read a Senado label that is not a TYPE NUMBER/YEAR citation (`RQS 11A/2019`, `RQS S/NRO/2000`,
 * `AV. 134/1990`) verbatim, typed by the detail sigla or the label's leading token. Such a label
 * is never a cross-chamber alias or a vote selector; callers reach the record by chamber and ID.
 */
function verbatimLabel(
  label: string,
  sigla: string | undefined,
): Pick<BillRow, 'identifier' | 'type'> {
  const identifier = label.trim();
  return { identifier, type: sigla?.trim() || (identifier.split(/\s/u)[0] ?? identifier) };
}

/** Project a Senado process using a detail tuple or the canonical part of its published label. */
export function senadoBill(
  raw: z.infer<typeof senadoListRow>,
  detail: { tuple?: BillIdentifier | undefined; sigla?: string | undefined } = {},
): BillRow {
  const detailTuple = detail.tuple;
  const published = raw.identificacao ? parseBillIdentifier(raw.identificacao, true) : undefined;
  if (
    published?.reissue &&
    detailTuple &&
    (published.type !== detailTuple.type ||
      published.number !== detailTuple.number ||
      published.year !== detailTuple.year ||
      (detailTuple.reissue && published.reissue !== detailTuple.reissue))
  ) {
    throw upstreamShapeError('Senado returned conflicting bill and reissue identifiers.');
  }
  const tuple = published?.reissue ? published : (detailTuple ?? published);
  const label = tuple
    ? {
        identifier: tuple.canonical,
        published_identifier: raw.identificacao !== tuple.canonical ? raw.identificacao : undefined,
        type: tuple.type,
      }
    : raw.identificacao && verbatimLabel(raw.identificacao, detail.sigla);
  if (!raw.id || !label)
    throw upstreamShapeError('Senado returned a process without a usable bill identifier.');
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
    ...label,
    summary: raw.ementa,
    presented_on: raw.dataApresentacao,
    source_url: `${billSources.senado}/${raw.id}`,
    identifying_house: raw.casaIdentificadora,
    legacy_matter_id: raw.codigoMateria,
    situation: raw.situacaoAtual,
    situation_date: raw.dataSituacaoAtual,
    in_progress: yesNo(raw.tramitando),
    objective: raw.objetivo,
    generated_norm: generated,
  };
}
