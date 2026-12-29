/** Bill search alternatives and provisional-measure selectors through the MCP wire contract. */
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect, it } from 'vitest';
import { getBillTool } from '@/mcp-server/tools/definitions/get-bill.tool.js';
import { searchBillsTool } from '@/mcp-server/tools/definitions/search-bills.tool.js';
import { searchVotesTool } from '@/mcp-server/tools/definitions/search-votes.tool.js';
import {
  camara,
  route,
  senado,
  success,
  upstream,
  wireText,
} from '../members/contract-fixtures.js';

const c = `${camara}/proposicoes`;
const s = `${senado}/processo`;
const row = { id: 21, identificacao: 'PL 7/2025' };
const bill = { id: 1, siglaTipo: 'PL', numero: 7, ano: 2025 };

it('retains published labels and repeated rows from a single Senate search', async () => {
  upstream(
    route(c, { dados: [{ ...bill, siglaTipo: 'MP' }] }, { total: 1 }),
    route(s, [row, row, { id: 8, identificacao: 'MP 4/2025' }], {
      query: { termo: 'rede social', tramitando: 'S' },
    }),
  );
  success(
    await runToolContract(searchBillsTool, { keywords: 'rede social' }),
    {
      total: 4,
      items: [{ identifier: 'MP 7/2025' }, { identifier: 'MP 4/2025' }, { id: '21' }, { id: '21' }],
    },
    ['MP 7/2025', 'MP 4/2025', 'PL 7/2025'],
  );
});

it('surfaces a Senado HTTP 400 without keywords even when Câmara succeeds', async () => {
  upstream(route(c, { dados: [bill] }, { total: 1 }), route(s, {}, { status: 400 }));
  const result = await runToolContract(searchBillsTool, { year: 2025 });
  expect(result.isError).toBe(true);
  expect(wireText(result)).toContain('senado/processo: Upstream returned HTTP 400');
});

it('pages the union by process ID after Câmara and preserves the two default scopes', async () => {
  const mock = upstream(
    route(
      c,
      { dados: [bill] },
      { total: 1, query: { keywords: 'rede social, , 1,5, rede social' } },
    ),
    route(s, [row, { id: 3, identificacao: 'PL 7/2025' }], {
      query: { termo: 'rede social', tramitando: 'S' },
    }),
    route(s, [row, { id: 101, identificacao: 'PL 6/2025' }], {
      query: { termo: '1,5', tramitando: 'S' },
    }),
    route(s, []),
  );
  const args = { keywords: '“rede” social, , 1,5, rede social', limit: 2 };
  success(
    await runToolContract(searchBillsTool, args),
    {
      total: 4,
      next_offset: 2,
      items: [{ id: '1' }, { id: '3' }],
      coverage: [
        { total: 1, applied_scope: { activity_window_days: 30 } },
        { total: 3, applied_scope: { in_progress: true } },
      ],
    },
    ['PL 7/2025', 'in_progress'],
  );
  success(
    await runToolContract(searchBillsTool, { ...args, offset: 2 }),
    {
      total: 4,
      next_offset: null,
      items: [{ id: '21' }, { id: '101' }],
    },
    ['PL 6/2025'],
  );
  const past = await runToolContract(searchBillsTool, { ...args, offset: 4 });
  expect(success(past, { total: 4, items: [] }, [])).not.toContain('singular');
  expect(mock.calls).toHaveLength(9);
});

it('keeps the first ten distinct alternatives and names every omission', async () => {
  const mock = upstream(route(s, []));
  const result = await runToolContract(searchBillsTool, {
    chamber: 'senado',
    keywords: 'a,b,c,d,e,f,g,h,i,j,i,k,l',
  });
  success(result, { total: 0, notice: expect.stringContaining('k, l') }, [
    'k, l',
    'Senado',
    'singular',
    'plural',
  ]);
  expect(
    mock.calls.map(({ request }) => new URL(request.url).searchParams.get('termo')).sort(),
  ).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j']);
});

it('discards a rejected term branch and retains only Câmara continuation', async () => {
  upstream(
    route(c, { dados: [bill, { ...bill, id: 2 }] }, { total: 2 }),
    route(s, [row], { query: { termo: 'imposto' } }),
    route(s, {}, { status: 400 }),
  );
  const args = { keywords: 'imposto, renda', year: 2025, limit: 1 };
  const result = await runToolContract(searchBillsTool, args);
  const text = success(
    result,
    {
      total: null,
      next_offset: null,
      continuation: { chamber: 'camara', offset: 1 },
      coverage: [
        { status: 'ok', total: 2 },
        { status: 'unavailable', total: null },
      ],
      notice: expect.stringContaining('Senado rejected the keyword request'),
    },
    ['PL 7/2025', 'HTTP 400', 'unavailable'],
  );
  expect(text).not.toContain('singular');
  const alone = await runToolContract(searchBillsTool, {
    ...args,
    chamber: 'senado',
    keywords: 'renda',
  });
  expect(alone.isError).toBe(true);
  expect(wireText(alone)).toContain('Senado rejected the keyword request');
});

it.each(['camara', 'senado', 'both'] as const)(
  'keeps year and type recovery on a default %s keyword miss',
  async (chamber) => {
    upstream(route(c, { dados: [] }, { total: 0 }), route(s, []));
    const result = await runToolContract(searchBillsTool, {
      chamber,
      keywords: 'ferrovia, ferrovias',
    });
    success(result, { total: 0, notice: expect.stringContaining('identifier year') }, [
      'identifier year',
      'topic=bill_types',
      'singular',
      'plural',
    ]);
  },
);

it.each([
  { in_progress: true },
  { norm_year: 2025, norm_number: '15200' },
  { number: '2163-41', year: 2001 },
  { author_id: '123' },
  { subject: '20' },
])('keeps Senate-only keyword recovery valid for %o', async (filters) => {
  upstream(route(s, {}, { status: 400 }));
  const result = await runToolContract(searchBillsTool, {
    ...filters,
    chamber: 'senado',
    keywords: 'saúde',
  });
  expect(result.isError).toBe(true);
  expect(wireText(result)).toContain('Senado rejected the keyword request');
  expect(wireText(result)).not.toContain('search Câmara alone');
});

it('only suggests variants for chambers with confirmed empty keyword results', async () => {
  upstream(route(c, { dados: [] }, { total: 0 }), route(s, [row]));
  success(
    await runToolContract(searchBillsTool, { keywords: 'redes sociais' }),
    {
      total: 1,
      notice: expect.stringContaining('Câmara'),
    },
    ['singular', 'plural', 'PL 7/2025'],
  );
});

it('does not turn a failed Senado term into an empty set or return a partial union', async () => {
  upstream(
    route(c, { dados: [] }, { total: 0 }),
    route(s, [row], { query: { termo: 'um' } }),
    route(s, {}, { status: 404 }),
  );
  const result = await runToolContract(searchBillsTool, { keywords: 'um,dois' });
  success(
    result,
    { total: null, items: [], coverage: [{ total: 0 }, { status: 'unavailable', total: null }] },
    ['Câmara returned no matches', 'unavailable'],
  );
});

it('propagates caller cancellation during a term search', async () => {
  const controller = new AbortController();
  const ctx = createMockContext({ signal: controller.signal, errors: searchBillsTool.errors });
  const mock = upstream(route(c, { dados: [] }, { total: 0 }), {
    match: (request) => request.url.startsWith(s),
    respond: () => {
      controller.abort();
      return Response.json([]);
    },
  });
  await expect(
    searchBillsTool.handler(searchBillsTool.input.parse({ keywords: 'um,dois' }), ctx),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(mock.calls.filter(({ request }) => request.url.startsWith(s))).toHaveLength(1);
});

it('uses MPV for an MP type in both chambers, leaving other types intact', async () => {
  const mock = upstream(route(c, { dados: [] }, { total: 0 }), route(s, []));
  for (const [type, expected] of [
    [' mp ', 'MPV'],
    ['MPCN', 'MPCN'],
    ['EMPV', 'EMPV'],
    ['M.P', 'M.P'],
  ] as const) {
    success(await runToolContract(searchBillsTool, { type }), { total: 0 }, ['in_progress']);
    const params = mock.calls.slice(-2).map(({ request }) => new URL(request.url).searchParams);
    expect(params.map((p) => p.get('sigla') ?? p.get('siglaTipo'))).toEqual([expected, expected]);
  }
});

it('resolves compact and grouped MP citations and canonicalizes committee paths', async () => {
  const mock = upstream(
    route(c, { dados: [] }, { total: 0 }),
    route(s, []),
    route(`${senado}/votacaoComissao/materia/MPV/1303/2025`, { VotacoesComissao: {} }),
    route(`${senado}/votacaoComissao/materia/MP/1303/2025`, { VotacoesComissao: {} }),
  );
  success(
    await runToolContract(getBillTool, { identifier: 'mP nº 1.303, de 2025' }),
    {
      coverage: [
        { identifiers_tried: ['MPV 1303/2025'] },
        { identifiers_tried: ['MPV 1303/2025'] },
      ],
    },
    ['MPV 1303/2025'],
  );
  success(
    await runToolContract(searchVotesTool, {
      chamber: 'senado',
      body: 'committees',
      bill: 'MP1303/2025',
    }),
    {
      coverage: [{ applied_scope: { bill: 'MPV 1303/2025' } }],
    },
    ['MPV 1303/2025'],
  );
  expect(mock.calls.some(({ request }) => request.url.includes('/materia/MPV/1303/2025'))).toBe(
    true,
  );
});

it('applies all Senado selectors to every alternative and filters the requested MP reissue', async () => {
  const rows = [
    { id: 12, identificacao: 'MPV 2163-40/2001' },
    { id: 11, identificacao: 'MPV 2163-41/2001' },
  ];
  const query = {
    sigla: 'MPV',
    numero: '2163',
    ano: '2001',
    autor: 'Ana',
    tramitando: 'N',
    codAssuntoEspecifico: '44',
  };
  upstream(
    route(s, [rows[0]], { query: { ...query, termo: 'um' } }),
    route(s, rows, { query: { ...query, termo: 'dois' } }),
    route(s, rows, { query: { sigla: 'MPV' } }),
    route(s, []),
  );
  success(
    await runToolContract(searchBillsTool, {
      chamber: 'senado',
      type: 'MP',
      number: '2.163-041',
      year: 2001,
      author: '“Ana”',
      in_progress: false,
      subject: '44',
      keywords: 'um, dois',
    }),
    { total: 1, items: [{ id: '11' }] },
    ['MPV 2163-41/2001'],
  );
  const ambiguous = await runToolContract(searchVotesTool, {
    chamber: 'senado',
    bill: 'mp 2163/2001',
  });
  expect(ambiguous.structuredContent).toMatchObject({
    error: { data: { reason: 'ambiguous_bill' } },
  });
  expect(wireText(ambiguous)).toContain('MPV 2163-41/2001');
});
