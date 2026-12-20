/** Shared wire decoders and source vocabulary for official parliamentary feeds. */

import { z } from '@cyanheads/mcp-ts-core';
import { serviceUnavailable, validationError } from '@cyanheads/mcp-ts-core/errors';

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
  .transform((value) => {
    if (value == null) return;
    const trimmed = typeof value === 'string' ? value.trim() : String(value);
    return trimmed || undefined;
  });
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

/** Report an unexpected upstream payload shape or identity mismatch without suggesting retry. */
export function upstreamShapeError(message: string, data?: Record<string, unknown>) {
  return serviceUnavailable(message, {
    ...data,
    reason: 'upstream_shape_error',
    retryable: false,
  });
}

/** Reject an unfamiliar envelope without exposing the upstream payload. */
export function decode<T extends z.ZodType>(
  schema: T,
  value: unknown,
  source: string,
): z.output<T> {
  const decoded = schema.safeParse(value);
  if (!decoded.success)
    throw upstreamShapeError('The official API returned an unexpected data shape.', { source });
  return decoded.data;
}

/** Official 27 Brazilian federation unit (UF) abbreviations. */
export const BRAZILIAN_UF =
  /^(?:AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO)$/;

/** Validate and normalize an optional party filter, rejecting accent-only values before folding. */
export function normalizePartyFilter(
  value: string | undefined,
  toolName: string,
): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  if (!fold(trimmed).trim()) {
    throw validationError(`The party filter is empty once accents are removed in ${toolName}.`, {
      reason: 'party_empty',
    });
  }
  return trimmed.toUpperCase();
}

/** Validate and normalize an optional Brazilian UF state filter. */
export function normalizeStateFilter(
  value: string | undefined,
  toolName: string,
): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  if (!fold(trimmed).trim()) {
    throw validationError(`The state filter is empty once accents are removed in ${toolName}.`, {
      reason: 'state_empty',
    });
  }
  const upper = trimmed.toUpperCase();
  if (!BRAZILIAN_UF.test(upper)) {
    throw validationError(
      `Use a two-letter Brazilian UF abbreviation (such as SP or DF) for state in ${toolName}.`,
      { reason: 'state_format' },
    );
  }
  return upper;
}

/** Fold Portuguese case and accents for comparisons, in time linear in the input length. */
export function fold(value: string): string {
  return value.replace(/\p{M}/gu, '').normalize('NFD').replace(/\p{M}/gu, '').toUpperCase();
}

const NAMED_HTML_ENTITIES = new Map<string, string>([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['nbsp', ' '],
  ['Agrave', '\u{00C0}'],
  ['Aacute', '\u{00C1}'],
  ['Acirc', '\u{00C2}'],
  ['Atilde', '\u{00C3}'],
  ['Auml', '\u{00C4}'],
  ['Aring', '\u{00C5}'],
  ['AElig', '\u{00C6}'],
  ['Ccedil', '\u{00C7}'],
  ['Egrave', '\u{00C8}'],
  ['Eacute', '\u{00C9}'],
  ['Ecirc', '\u{00CA}'],
  ['Euml', '\u{00CB}'],
  ['Igrave', '\u{00CC}'],
  ['Iacute', '\u{00CD}'],
  ['Icirc', '\u{00CE}'],
  ['Iuml', '\u{00CF}'],
  ['Ntilde', '\u{00D1}'],
  ['Ograve', '\u{00D2}'],
  ['Oacute', '\u{00D3}'],
  ['Ocirc', '\u{00D4}'],
  ['Otilde', '\u{00D5}'],
  ['Ouml', '\u{00D6}'],
  ['Oslash', '\u{00D8}'],
  ['Ugrave', '\u{00D9}'],
  ['Uacute', '\u{00DA}'],
  ['Ucirc', '\u{00DB}'],
  ['Uuml', '\u{00DC}'],
  ['Yacute', '\u{00DD}'],
  ['Yuml', '\u{0178}'],
  ['agrave', '\u{00E0}'],
  ['aacute', '\u{00E1}'],
  ['acirc', '\u{00E2}'],
  ['atilde', '\u{00E3}'],
  ['auml', '\u{00E4}'],
  ['aring', '\u{00E5}'],
  ['aelig', '\u{00E6}'],
  ['ccedil', '\u{00E7}'],
  ['egrave', '\u{00E8}'],
  ['eacute', '\u{00E9}'],
  ['ecirc', '\u{00EA}'],
  ['euml', '\u{00EB}'],
  ['igrave', '\u{00EC}'],
  ['iacute', '\u{00ED}'],
  ['icirc', '\u{00EE}'],
  ['iuml', '\u{00EF}'],
  ['ntilde', '\u{00F1}'],
  ['ograve', '\u{00F2}'],
  ['oacute', '\u{00F3}'],
  ['ocirc', '\u{00F4}'],
  ['otilde', '\u{00F5}'],
  ['ouml', '\u{00F6}'],
  ['oslash', '\u{00F8}'],
  ['ugrave', '\u{00F9}'],
  ['uacute', '\u{00FA}'],
  ['ucirc', '\u{00FB}'],
  ['uuml', '\u{00FC}'],
  ['yacute', '\u{00FD}'],
  ['yuml', '\u{00FF}'],
  ['ordf', '\u{00AA}'],
  ['ordm', '\u{00BA}'],
  ['sect', '\u{00A7}'],
  ['deg', '\u{00B0}'],
  ['laquo', '\u{00AB}'],
  ['raquo', '\u{00BB}'],
  ['ndash', '\u{2013}'],
  ['mdash', '\u{2014}'],
  ['lsquo', '\u{2018}'],
  ['rsquo', '\u{2019}'],
  ['ldquo', '\u{201C}'],
  ['rdquo', '\u{201D}'],
  ['hellip', '\u{2026}'],
  ['bull', '\u{2022}'],
  ['middot', '\u{00B7}'],
  ['copy', '\u{00A9}'],
  ['reg', '\u{00AE}'],
  ['trade', '\u{2122}'],
  ['euro', '\u{20AC}'],
  ['cent', '\u{00A2}'],
  ['pound', '\u{00A3}'],
  ['plusmn', '\u{00B1}'],
  ['times', '\u{00D7}'],
  ['divide', '\u{00F7}'],
  ['frac12', '\u{00BD}'],
  ['frac14', '\u{00BC}'],
  ['frac34', '\u{00BE}'],
  ['sup1', '\u{00B9}'],
  ['sup2', '\u{00B2}'],
  ['sup3', '\u{00B3}'],
  ['iexcl', '\u{00A1}'],
  ['iquest', '\u{00BF}'],
  ['para', '\u{00B6}'],
]);

const MAX_ENTITY_NAME_LENGTH = 8;

function isAsciiLetter(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isAsciiDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

function hexValue(code: number): number {
  if (code >= 48 && code <= 57) return code - 48;
  if (code >= 65 && code <= 70) return code - 55;
  if (code >= 97 && code <= 102) return code - 87;
  return -1;
}

/**
 * Decode XML, Latin-1/Portuguese named, and numeric HTML entities in one linear pass.
 * Decodes `&nbsp;`, `&#160;`, and `&#xA0;` to ASCII space while leaving literal U+00A0,
 * bare `&`, unknown entities, and invalid/surrogate numeric references verbatim.
 */
export function decodeHtmlEntities(value: string): string {
  let amp = value.indexOf('&');
  if (amp < 0) return value;
  const len = value.length;
  let parts: string[] | undefined;
  let cursor = 0;

  while (amp >= 0 && amp + 1 < len) {
    const next = value.charCodeAt(amp + 1);
    let decoded: string | undefined;
    let resume = amp + 1;

    if (next === 35) {
      // Numeric character reference: &#digits; or &#xHEX;
      if (amp + 2 >= len) break;
      const marker = value.charCodeAt(amp + 2);
      const isHex = marker === 120 || marker === 88;
      const start = isHex ? amp + 3 : amp + 2;
      let scan = start;
      let codePoint = 0;
      if (isHex) {
        while (scan < len) {
          const digit = hexValue(value.charCodeAt(scan));
          if (digit < 0) break;
          if (codePoint <= 0x10ffff) codePoint = codePoint * 16 + digit;
          scan++;
        }
      } else {
        while (scan < len) {
          const ch = value.charCodeAt(scan);
          if (!isAsciiDigit(ch)) break;
          if (codePoint <= 0x10ffff) codePoint = codePoint * 10 + (ch - 48);
          scan++;
        }
      }
      if (scan > start && scan < len && value.charCodeAt(scan) === 59) {
        if (codePoint >= 1 && codePoint <= 0x10ffff && (codePoint < 0xd800 || codePoint > 0xdfff)) {
          decoded = codePoint === 0xa0 ? ' ' : String.fromCodePoint(codePoint);
        }
        resume = scan + 1;
      } else {
        resume = scan;
      }
    } else if (isAsciiLetter(next)) {
      let scan = amp + 2;
      while (scan < len) {
        const ch = value.charCodeAt(scan);
        if (!isAsciiLetter(ch) && !isAsciiDigit(ch)) break;
        scan++;
      }
      if (scan < len && value.charCodeAt(scan) === 59) {
        if (scan - (amp + 1) <= MAX_ENTITY_NAME_LENGTH) {
          decoded = NAMED_HTML_ENTITIES.get(value.slice(amp + 1, scan));
        }
        resume = scan + 1;
      } else {
        resume = scan;
      }
    }

    if (decoded !== undefined) {
      parts ??= [];
      if (amp > cursor) parts.push(value.slice(cursor, amp));
      parts.push(decoded);
      cursor = resume;
    }
    amp = value.indexOf('&', resume);
  }

  if (!parts) return value;
  if (cursor < len) parts.push(value.slice(cursor));
  return parts.join('');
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
