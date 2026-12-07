/** Accent and case folding: Latin and Greek results, and a cost linear in input length. */
import { expect, it } from 'vitest';
import { fold } from '@/services/shared/parliament-wire.js';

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
function leastPerCall(input: string, batch: number, rounds: number): number {
  let least = Number.POSITIVE_INFINITY;
  for (let round = 0; round < rounds; round++) {
    const start = cpuMs();
    for (let call = 0; call < batch; call++) sink += fold(input).length;
    least = Math.min(least, (cpuMs() - start) / batch);
  }
  return least;
}

it('keeps fold cost linear in input length', () => {
  const shapes = [
    (n: number) => `a${'̖́'.repeat(n / 2)}`,
    (n: number) => `a${'́'.repeat(n / 2)}${'̖'.repeat(n / 2)}`,
    (n: number) => `${'§1 x'.repeat(n / 4)}\ny`,
    (n: number) => '  \r\n'.repeat(n / 4),
    (n: number) => '7'.repeat(n),
  ];
  const base = 5_000;
  const baseBatch = 32;
  for (const [index, shape] of shapes.entries()) {
    const baseline = shape(base);
    for (let size = base * 2; size <= base * 64; size *= 2) {
      const input = shape(size);
      const batch = Math.max(1, Math.round((baseBatch * base) / size));
      const growthBound = (4 * size) / base;
      const cpuBoundMs = 1 + size / 4_000;
      let growth = Number.POSITIVE_INFINITY;
      let least = Number.POSITIVE_INFINITY;
      const settled = () => growth < growthBound && least < cpuBoundMs;
      for (let pair = 0; pair < 5 && !settled(); pair++) {
        const small = leastPerCall(baseline, baseBatch, 3);
        const large = leastPerCall(input, batch, 3);
        least = Math.min(least, large);
        if (small > 0) growth = Math.min(growth, large / small);
      }
      expect(growth, `shape ${index} growth at ${size}`).toBeLessThan(growthBound);
      expect(least, `shape ${index} CPU ms at ${size}`).toBeLessThan(cpuBoundMs);
    }
  }
  expect(sink).toBeGreaterThan(0);
}, 0);
