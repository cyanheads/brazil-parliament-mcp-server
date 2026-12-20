/** Accent and case folding, filter normalization, and upstream shape errors. */
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { expect, it } from 'vitest';
import { sanitizeQuotedFilter } from '@/services/bills/search-bills.js';
import { isTransient } from '@/services/parliament-client.js';
import {
  decode,
  decodeHtmlEntities,
  fold,
  normalizePartyFilter,
  normalizeStateFilter,
  optionalYear,
  text,
  upstreamShapeError,
} from '@/services/shared/parliament-wire.js';

const reference = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase();

function range(first: number, last: number): string[] {
  return Array.from({ length: last - first + 1 }, (_, index) =>
    String.fromCodePoint(first + index),
  );
}

it('folds Latin and Greek letters to unaccented uppercase', () => {
  expect(fold('Comissão de Constituição e Justiça')).toBe('COMISSAO DE CONSTITUICAO E JUSTICA');
  expect(fold('Comissa\u0303o')).toBe('COMISSAO');
  expect(fold('\u01F0')).toBe('J');
  expect(fold('\u0390\u0386\u03CE')).toBe('\u0399\u0391\u03A9');
  expect(fold('a\u0301\u0327\u0308')).toBe('A');
  expect(fold('\u0301')).toBe('');
  const letters = [
    ...range(0x80, 0xff),
    ...range(0x100, 0x17f),
    ...range(0x180, 0x24f),
    ...range(0x370, 0x3ff),
    'e\u0301',
    'C\u0327',
    'a\u0301\u0327',
    'o\u0302\u0323',
    'u\u0308\u0304',
    '\u03B9\u0308\u0301',
    '\u03BF\u0301',
    '\u01F0\u0301',
  ];
  for (const letter of letters) expect(fold(letter), letter).toBe(reference(letter));
  const joined = letters.join(' ');
  expect(fold(joined)).toBe(reference(joined));
});

const cpuMs = () => {
  const { user, system } = process.threadCpuUsage();
  return (user + system) / 1000;
};

let sink = 0;
function leastPerCall(
  fn: (input: string) => string,
  input: string,
  batch: number,
  rounds: number,
): number {
  let least = Number.POSITIVE_INFINITY;
  for (let round = 0; round < rounds; round++) {
    const start = cpuMs();
    for (let call = 0; call < batch; call++) sink += fn(input).length;
    least = Math.min(least, (cpuMs() - start) / batch);
  }
  return least;
}

function assertLinearCpu(
  fn: (input: string) => string,
  shapes: Array<(n: number) => string>,
  baseBatch = 32,
) {
  const base = 5_000;
  for (const [index, shape] of shapes.entries()) {
    const baseline = shape(base);
    let fullSpanGrowth = Number.POSITIVE_INFINITY;
    for (let size = base * 2; size <= base * 64; size *= 2) {
      const input = shape(size);
      const batch = Math.max(1, Math.round((baseBatch * base) / size));
      const growthBound = (4 * size) / base;
      const cpuBoundMs = 1 + size / 4_000;
      let growth = Number.POSITIVE_INFINITY;
      let least = Number.POSITIVE_INFINITY;
      const settled = () => growth < growthBound && least < cpuBoundMs;
      for (let pair = 0; pair < 5 && !settled(); pair++) {
        const small = leastPerCall(fn, baseline, baseBatch, 3);
        const large = leastPerCall(fn, input, batch, 3);
        least = Math.min(least, large);
        if (small > 0) growth = Math.min(growth, large / small);
      }
      expect(growth, `shape ${index} growth at ${size}`).toBeLessThan(growthBound);
      expect(least, `shape ${index} CPU ms at ${size}`).toBeLessThan(cpuBoundMs);
      if (size === base * 64) fullSpanGrowth = growth;
    }
    expect(fullSpanGrowth, `shape ${index} full-span growth`).toBeLessThan(256);
  }
  expect(sink).toBeGreaterThan(0);
}

it('keeps fold cost linear in input length', () => {
  assertLinearCpu(fold, [
    (n) => `a${'\u{0301}\u{0316}'.repeat(n / 2)}`,
    (n) => `a${'\u{0301}'.repeat(n / 2)}${'\u{0316}'.repeat(n / 2)}`,
    (n) => `${'§1 x'.repeat(n / 4)}\ny`,
    (n) => '  \r\n'.repeat(n / 4),
    (n) => '7'.repeat(n),
  ]);
}, 0);

it('keeps HTML entity decoding cost linear in input length', () => {
  assertLinearCpu(
    decodeHtmlEntities,
    [
      (n) => '&'.repeat(n),
      (n) => '&foo'.repeat(n / 4),
      (n) => `&#${'1'.repeat(n - 2)}`,
      (n) => '&nbsp;'.repeat(Math.floor(n / 6)),
      (n) => `${'§1 x'.repeat(n / 4)}\ny`,
      (n) => '  \r\n'.repeat(n / 4),
    ],
    256,
  );
}, 0);

it('keeps quote sanitization cost linear in input length', () => {
  assertLinearCpu(
    sanitizeQuotedFilter,
    [
      (n) => '"'.repeat(n),
      (n) => ' "\u{201C}\u{201D}\u{00AB}\u{00BB} \t'.repeat(n / 8),
      (n) => 'a"b '.repeat(n / 4),
      (n) => `${'§1 x'.repeat(n / 4)}\ny`,
      (n) => '  \r\n'.repeat(n / 4),
    ],
    128,
  );
}, 0);

it('marks upstream shape errors as non-retryable while preserving transient degradation', () => {
  const err = upstreamShapeError('Bad payload.', { source: 'test/route' });
  expect(err).toBeInstanceOf(McpError);
  expect(err.code).toBe(JsonRpcErrorCode.ServiceUnavailable);
  expect(err.data).toMatchObject({
    source: 'test/route',
    reason: 'upstream_shape_error',
    retryable: false,
  });
  expect(isTransient(err)).toBe(true);

  let decodedError: unknown;
  try {
    decode(text, 42, 'test/decode');
  } catch (caught) {
    decodedError = caught;
  }
  expect(decodedError).toBeInstanceOf(McpError);
  expect((decodedError as McpError).data).toMatchObject({
    source: 'test/decode',
    reason: 'upstream_shape_error',
    retryable: false,
  });
});

it('normalizes valid party and UF state filters while rejecting accent-only and non-UF inputs', () => {
  expect(normalizePartyFilter(undefined, 'test_tool')).toBeUndefined();
  expect(normalizePartyFilter('   ', 'test_tool')).toBeUndefined();
  expect(normalizePartyFilter(' união ', 'test_tool')).toBe('UNIÃO');
  expect(normalizePartyFilter('pcdob', 'test_tool')).toBe('PCDOB');

  expect(normalizeStateFilter(undefined, 'test_tool')).toBeUndefined();
  expect(normalizeStateFilter('   ', 'test_tool')).toBeUndefined();
  for (const uf of [
    'ac',
    'al',
    'ap',
    'am',
    'ba',
    'ce',
    'df',
    'es',
    'go',
    'ma',
    'mt',
    'ms',
    'mg',
    'pa',
    'pb',
    'pr',
    'pe',
    'pi',
    'rj',
    'rn',
    'rs',
    'ro',
    'rr',
    'sc',
    'sp',
    'se',
    'to',
  ]) {
    expect(normalizeStateFilter(` ${uf} `, 'test_tool')).toBe(uf.toUpperCase());
  }

  for (const bad of ['\u0301', ' \u0301\u0308 ']) {
    expect(() => normalizePartyFilter(bad, 'test_tool')).toThrowError(
      expect.objectContaining({ data: { reason: 'party_empty' } }),
    );
    expect(() => normalizeStateFilter(bad, 'test_tool')).toThrowError(
      expect.objectContaining({ data: { reason: 'state_empty' } }),
    );
  }
  for (const bad of ['São Paulo', 'XX', 'S\u0301P', 'BR']) {
    expect(() => normalizeStateFilter(bad, 'test_tool')).toThrowError(
      expect.objectContaining({ data: { reason: 'state_format' } }),
    );
  }
});

it('normalizes optionalYear by trimming strings and treating blank values as undefined', () => {
  expect(optionalYear.parse(null)).toBeUndefined();
  expect(optionalYear.parse(undefined)).toBeUndefined();
  expect(optionalYear.parse('')).toBeUndefined();
  expect(optionalYear.parse(2020)).toBe('2020');
  expect(optionalYear.parse('2020')).toBe('2020');
  expect(optionalYear.parse('   ')).toBeUndefined();
  expect(optionalYear.parse('\t\n')).toBeUndefined();
  expect(optionalYear.parse(' 2021 ')).toBe('2021');
});

it('decodes named and numeric HTML entities in one pass while leaving invalid or literal sequences untouched', () => {
  expect(decodeHtmlEntities('plain text')).toBe('plain text');
  expect(decodeHtmlEntities('&amp;&lt;&gt;&quot;&apos;')).toBe('&<>"\'');
  expect(
    decodeHtmlEntities(
      'Em seguida,&nbsp;criticou&#160;partidos&#xA0;e&#xa0;ou&#X00A0;e&#000160;fim',
    ),
  ).toBe('Em seguida, criticou partidos e ou e fim');
  expect(
    decodeHtmlEntities(
      '&Aacute;&aacute;&agrave;&acirc;&atilde;&eacute;&ecirc;&iacute;&oacute;&ocirc;&otilde;&uacute;&uuml;&Ccedil;&ccedil;',
    ),
  ).toBe('ÁáàâãéêíóôõúüÇç');
  expect(
    decodeHtmlEntities(
      'n&ordm; 1&ordf; &sect;2&deg; &laquo;x&raquo; &ldquo;a&rdquo; &lsquo;b&rsquo; &ndash; &mdash; &hellip;',
    ),
  ).toBe(
    'nº 1ª §2° \u{00AB}x\u{00BB} \u{201C}a\u{201D} \u{2018}b\u{2019} \u{2013} \u{2014} \u{2026}',
  );
  expect(decodeHtmlEntities('&#65; &#x42; &#x1F44B; &#128075;')).toBe('A B 👋 👋');

  // Single-pass only: never double-decode.
  expect(decodeHtmlEntities('&amp;nbsp; &amp;#160; &amp;amp;')).toBe('&nbsp; &#160; &amp;');
  // Adjacent ampersands before a valid entity.
  expect(decodeHtmlEntities('&&nbsp; &foo&nbsp; &#123&nbsp; &#x&nbsp;')).toBe(
    '&  &foo  &#123  &#x ',
  );
  // Out-of-range, zero, surrogate, malformed, unknown, and prototype-named entities stay verbatim.
  const untouched = [
    '&#0;',
    '&#x0;',
    '&#55296;',
    '&#57343;',
    '&#xD800;',
    '&#xDFFF;',
    '&#1114112;',
    '&#x110000;',
    '&#99999999999999999999;',
    '&#;',
    '&#x;',
    '&#12a;',
    '&',
    'A & B',
    'A&',
    '&foo;',
    '&__proto__;',
    '&constructor;',
    '&toString;',
    '\u{00A0}\u{00A0}indent',
    '<b>bold</b>\r\nline',
  ];
  for (const sample of untouched) {
    expect(decodeHtmlEntities(sample), sample).toBe(sample);
  }
});

it('sanitizes double quotes in bill text filters while keeping apostrophes, hyphens, and accents', () => {
  expect(sanitizeQuotedFilter('Rodrigo "Pacheco"')).toBe('Rodrigo Pacheco');
  expect(sanitizeQuotedFilter('"Rodrigo Pacheco"')).toBe('Rodrigo Pacheco');
  expect(sanitizeQuotedFilter('Rodrigo \u{201C}Pacheco\u{201D}')).toBe('Rodrigo Pacheco');
  expect(sanitizeQuotedFilter('Rodrigo \u{00AB}Pacheco\u{00BB}')).toBe('Rodrigo Pacheco');
  expect(sanitizeQuotedFilter('Rodrigo"Pacheco')).toBe('Rodrigo Pacheco');
  expect(sanitizeQuotedFilter(" D'Ávila ")).toBe("D'Ávila");
  expect(sanitizeQuotedFilter('João-Paulo')).toBe('João-Paulo');
  expect(sanitizeQuotedFilter('""')).toBe('');
  expect(sanitizeQuotedFilter(' \u{201C}\u{201D}\u{00AB}\u{00BB} ')).toBe('');
});
