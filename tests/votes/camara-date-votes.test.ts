/**
 * @fileoverview Câmara registration ordering and inclusive vote-date windows.
 * @module tests/votes/camara-date-votes
 */
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect, it } from 'vitest';
import { searchVotesTool } from '@/mcp-server/tools/definitions/search-votes.tool.js';
import { camara, route, success, upstream, wireText } from '../members/contract-fixtures.js';

const endpoint = `${camara}/votacoes`;
const day = '2025-12-16';
const next = '2025-12-17';
const input = { chamber: 'camara', body: 'plenary', start_date: day, end_date: day } as const;

function vote(id: number, data = day, registered: string | null = `${data}T16:00:00`) {
  return { id: `${id}-1`, data, dataHoraRegistro: registered };
}

it.each([null, `${day}T13:00:00`])(
  'orders a complete source page consistently across calls with registration %s',
  async (stamp) => {
    const records = Array.from({ length: 12 }, (_, i) => vote(i + 1, day, stamp));
    let calls = 0;
    upstream({
      method: 'GET',
      match: (request) => request.url.startsWith(`${endpoint}?`),
      respond: () => Response.json({ dados: ++calls % 2 ? records : records.toReversed() }),
    });
    for (const offset of [0, 6]) {
      const ids = Array.from({ length: 6 }, (_, i) => `${12 - offset - i}-1`);
      const call = await runToolContract(searchVotesTool, { ...input, limit: 6, offset });
      success(call, { total: 12, items: ids.map((id) => ({ id })) }, ids);
    }
  },
);

it.each([false, true])(
  'reconciles ties split across source pages, including late votes (mixed dates %s)',
  async (mixed) => {
    const stamp = mixed ? `${next}T01:00:00` : `${day}T16:00:00`;
    const rows = Array.from({ length: 118 }, (_, i) =>
      vote(i + 1, mixed && i >= 100 ? next : day, stamp),
    );
    const registration = pages(rows, 'dataHoraRegistro');
    const reversed = pages(rows.toReversed(), 'dataHoraRegistro');
    const [first] = registration;
    const [, second] = reversed;
    if (!first || !second) throw Error('Missing fixture page');
    upstream(first, second, ...pages(rows.toReversed(), 'id'));
    const total = mixed ? 100 : 118;
    for (const offset of [0, 75, 100]) {
      const ids = Array.from(
        { length: Math.min(25, total - offset) },
        (_, i) => `${total - offset - i}-1`,
      );
      success(
        await runToolContract(searchVotesTool, { ...input, offset }),
        {
          total,
          items: ids.map((id) => ({ id })),
          next_offset: offset + 25 < total ? offset + 25 : null,
        },
        ids,
      );
    }
  },
);

it('keeps the inclusive day when the source provides no count and the offset is past it', async () => {
  upstream(route(endpoint, { dados: [vote(2, next), vote(1)] }));
  const call = await runToolContract(searchVotesTool, { ...input, offset: 1 });
  success(call, { total: 1, next_offset: null, items: [] }, ['"total" ` ` 1']);
  expect(wireText(call)).not.toContain(next);
});

function pages(rows: ReturnType<typeof vote>[], ordenarPor: string, counted = true) {
  return Array.from({ length: Math.ceil(rows.length / 100) }, (_, i) => {
    const end = (i + 1) * 100;
    const links =
      end < rows.length ? [{ rel: 'next', href: `${endpoint}?pagina=${i + 2}&itens=100` }] : [];
    return route(
      endpoint,
      { dados: rows.slice(i * 100, end), links },
      {
        ...(counted && { total: rows.length }),
        query: { ordenarPor, ordem: 'desc', pagina: String(i + 1), dataFim: next, idOrgao: '180' },
      },
    );
  });
}

it('jumps to distant pages after interleaved registrations with distinct page edges', async () => {
  const time = (date: string, i: number) =>
    new Date(Date.parse(`${date}T16:00:00Z`) - i * 1000).toISOString().slice(0, 19);
  const rows = [
    vote(1, day, `${next}T21:00:00`),
    ...Array.from({ length: 101 }, (_, i) => vote(3001 + i, next, time(next, i))),
    vote(2, day, `${next}T14:00:00`),
    vote(5001, next, `${next}T13:00:00`),
    ...Array.from({ length: 1003 }, (_, i) => vote(i + 3, day, time(day, i))),
  ];
  const http = upstream(...pages(rows, 'data'), ...pages(rows, 'dataHoraRegistro'));
  for (const offset of [0, 1, 85, 174, 926, 1000, 1005]) {
    const before = http.calls.length;
    const call = await runToolContract(searchVotesTool, { ...input, offset });
    const ids = Array.from(
      { length: Math.min(25, 1005 - offset) },
      (_, i) => `${offset + i + 1}-1`,
    );
    const text = success(
      call,
      {
        total: 1005,
        offset,
        next_offset: offset < 980 ? offset + 25 : null,
        items: ids.map((id) => ({ id, date: day })),
        coverage: [{ total: 1005 }],
      },
      ids,
    );
    expect(text).not.toContain(next);
    expect(text).not.toContain('dataHoraRegistro');
    const requests = http.calls.slice(before).map((r) => r.request.url);
    expect(new Set(requests).size).toBe(requests.length);
    expect(requests.length).toBeLessThanOrEqual(5);
  }
});

it.each([true, false])(
  'keeps undated registrations and removes next-day votes even in the tail (counted %s)',
  async (counted) => {
    const records = [
      vote(1, day, `${next}T01:00:00`),
      ...Array.from({ length: 99 }, (_, i) => vote(i + 2)),
      vote(101, next, null),
      vote(102, day, null),
      vote(103, day, null),
    ];
    upstream(
      ...pages(records, 'data', counted),
      ...pages(records, 'dataHoraRegistro', counted),
      ...pages(records.toReversed(), 'id', counted),
    );
    const call = await runToolContract(searchVotesTool, { ...input, offset: 100 });
    success(call, { total: 102, next_offset: null, items: [{ id: '103-1' }, { id: '102-1' }] }, [
      '103-1',
      '102-1',
    ]);
    expect(wireText(call)).not.toContain('101-1');
  },
);

it('rejects repeated IDs instead of counting an incomplete set as a full page', async () => {
  const rows = Array.from({ length: 101 }, (_, i) => vote((i % 100) + 1, day, null));
  upstream(...pages(rows, 'data'), ...pages(rows, 'dataHoraRegistro'), ...pages(rows, 'id'));
  const call = await runToolContract(searchVotesTool, input);
  expect(call.isError).toBe(true);
  expect(wireText(call)).toContain('inconsistent');
});
