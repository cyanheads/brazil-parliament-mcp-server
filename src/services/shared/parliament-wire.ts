/** Shared wire decoders and source vocabulary for official parliamentary feeds. */

import { z } from '@cyanheads/mcp-ts-core';
import { serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';

export const text = z.string();
export const optionalText = text
  .nullish()
  .transform((value) => (value?.trim() ? value : undefined));
export const decimal = z
  .union([z.string().regex(/^\d+$/), z.number().int().nonnegative()])
  .transform(String);
export const id = decimal
  .transform((value) => value.replace(/^0+(?=\d)/, ''))
  .pipe(z.string().regex(/^[1-9]\d*$/));
export const optionalId = id.nullish().transform((value) => value ?? undefined);
export const optionalYear = z
  .union([z.string(), z.number().int()])
  .nullish()
  .transform((value) => (value == null || value === '' ? undefined : String(value)));
export const object = z.object;

/** Normalize an XML-derived singleton, array, or null collection. */
export function collection<T extends z.ZodType>(row: T) {
  return z
    .union([z.array(row), row, z.null()])
    .transform((value) => (value == null ? [] : Array.isArray(value) ? value : [value]));
}

/** Decode a documented XML-derived collection, including its nullable wrapper. */
export function wrapped<T extends z.ZodType>(key: string, row: T) {
  return object({ [key]: collection(row) })
    .nullish()
    .transform((value) => value?.[key] ?? []);
}

/** Reject an unfamiliar envelope without exposing the upstream payload. */
export function decode<T extends z.ZodType>(
  schema: T,
  value: unknown,
  source: string,
): z.output<T> {
  const decoded = schema.safeParse(value);
  if (!decoded.success)
    throw serviceUnavailable('The official API returned an unexpected data shape.', {
      source,
      retryable: false,
    });
  return decoded.data;
}

/** Fold Portuguese case and accents for comparisons, in time linear in the input length. */
export function fold(value: string): string {
  return value.replace(/\p{M}/gu, '').normalize('NFD').replace(/\p{M}/gu, '').toUpperCase();
}

/** Compare arbitrarily large nonnegative decimal identifiers exactly. */
export function compareCode(left: string, right: string): number {
  return /^\d+$/.test(left) && /^\d+$/.test(right)
    ? left.length - right.length || left.localeCompare(right)
    : left.localeCompare(right, 'pt-BR', { numeric: true });
}

export const camaraBase = 'https://dadosabertos.camara.leg.br/api/v2';
export const senadoBase = 'https://legis.senado.leg.br/dadosabertos';
export const senadoAdminBase = 'https://adm.senado.gov.br/adm-dadosabertos';
export const optionalUrl = optionalText.pipe(z.url({ protocol: /^https?$/ }).optional());

const brasiliaDateFormat = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Sao_Paulo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Return the current Brasília calendar day in YYYY-MM-DD form. */
export function brasiliaDay(): string {
  return brasiliaDateFormat.format(new Date());
}

/** Shift a UTC calendar day by whole months, clamping to the end of the destination month. */
export function plusMonths(day: Date, months: number): Date {
  const result = new Date(day);
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months + 1, 0);
  result.setUTCDate(Math.min(day.getUTCDate(), result.getUTCDate()));
  return result;
}
