/** Bill search and stage resolution contracts through the official HTTP boundary. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect, it } from 'vitest';
import { getBillTool } from '@/mcp-server/tools/definitions/get-bill.tool.js';
import { searchBillsTool } from '@/mcp-server/tools/definitions/search-bills.tool.js';
import {
  camara,
  route,
  senado,
  success,
  upstream,
  wireText,
} from '../members/contract-fixtures.js';

const deputyBill = { id: 31, siglaTipo: 'PL', numero: 7, ano: 2042, ementa: 'Ponte pública' };
const senateBill = { id: 51, identificacao: 'PL 009/2042 (Substitutivo)', ementa: 'Texto revisto' };
const c = `${camara}/proposicoes`;
const s = `${senado}/processo`;

it('pages over Câmara first and normalizes the Senado identifier without detail calls', async () => {
  const http = upstream(
    route(
      c,
      { dados: [deputyBill, { ...deputyBill, id: 32, numero: 8 }] },
      {
        total: 2,
        query: { siglaTipo: 'PL', ano: '2042' },
      },
    ),
    route(s, [senateBill, { ...senateBill, id: 52, identificacao: 'PL 10/2042' }], {
      query: { sigla: 'PL', ano: '2042' },
    }),
  );
  success(
    await runToolContract(searchBillsTool, { type: ' pl ', year: 2042, limit: 2, offset: 1 }),
    {
      items: [
        { chamber: 'camara', id: '32' },
        { chamber: 'senado', id: '51' },
      ],
      offset: 1,
      total: 4,
      next_offset: 3,
      attribution: 'Câmara dos Deputados · Senado Federal',
    },
    ['32', '51', 'Texto revisto', 'next_offset', 'Câmara dos Deputados · Senado Federal'],
  );
  expect(http.calls).toHaveLength(2);
});

it('returns chamber-local restart guidance if Câmara fails before a nonzero mixed offset', async () => {
  upstream(route(c, {}, { status: 503, retryAfter: '0' }), route(s, [senateBill]));
  const result = await runToolContract(searchBillsTool, { year: 2042, offset: 2 });
  success(
    result,
    {
      items: [],
      total: null,
      next_offset: null,
      continuation: { chamber: 'senado', offset: 0 },
      coverage: [
        { chamber: 'camara', status: 'unavailable' },
        { chamber: 'senado', status: 'ok' },
      ],
      notice: expect.stringContaining('Restart at offset 0'),
    },
    ['Restart at offset 0', 'continuation', 'unavailable'],
  );
});

it('caps empty pages and rejects a chamber-specific incompatible filter', async () => {
  upstream(route(s, []));
  success(
    await runToolContract(searchBillsTool, {
      chamber: 'senado',
      year: 2042,
      limit: 101,
      offset: 5,
    }),
    {
      items: [],
      total: 0,
      limit: 100,
      next_offset: null,
      notice: expect.stringContaining('capped at 100'),
      attribution: 'Senado Federal',
    },
    ['capped at 100', 'null', '[]', 'Senado Federal'],
  );
  const invalid = await runToolContract(searchBillsTool, { chamber: 'camara', in_progress: true });
  expect(invalid.isError).toBe(true);
  expect(wireText(invalid)).toContain('in_progress');
});

it('returns the declared ambiguous-bill reason with actionable candidates', async () => {
  upstream(
    route(c, { dados: [deputyBill, { ...deputyBill, id: 32 }] }, { total: 2 }),
    route(s, []),
  );
  const result = await runToolContract(getBillTool, { identifier: 'PL 7/2042' });
  expect(result.isError).toBe(true);
  expect(result.structuredContent).toMatchObject({
    error: {
      code: JsonRpcErrorCode.ValidationError,
      data: {
        reason: 'ambiguous_bill',
        candidates: [
          { chamber: 'camara', id: '31', identifier: 'PL 7/2042' },
          { chamber: 'camara', id: '32', identifier: 'PL 7/2042' },
        ],
      },
    },
  });
  const rendered = wireText(result);
  expect(rendered).toContain('brparl_search_bills');
  expect(rendered).toContain('31');
  expect(rendered).toContain('32');
});

it('resolves published Câmara aliases, records remittance, and caps the complete history', async () => {
  const history = Array.from({ length: 101 }, (_, index) => ({
    dataHora: '2042-02-20T12:00:00',
    sequencia: index + 1,
    despacho: `Texto  com espaço\nCódigo ${String(index + 1)}`,
  }));
  const http = upstream(
    route(`${s}/51`, {
      ...senateBill,
      siglaCasaIniciadora: 'CD',
      situacaoAtual: 'Aprovada',
      outrosNumeros: [
        { casaIdentificadora: 'CD', sigla: 'PL', numero: '007', ano: 2042, idOutroProcesso: '700' },
        { casaIdentificadora: 'CD', sigla: 'PL', numero: '008', ano: 2042 },
        {
          casaIdentificadora: 'CD',
          sigla: 'PL',
          numero: '099',
          ano: 2042,
          externaAoCongresso: 'S',
        },
      ],
      autuacoes: [
        { informesLegislativos: [{ id: 1, data: '2042-02-25', descricao: 'Protocolo' }] },
        { informesLegislativos: [{ id: 2, data: '2042-03-01', descricao: 'Aprovação' }] },
      ],
      deliberacao: { tipoDeliberacao: 'Aprovada', siglaTipo: 'APR' },
    }),
    route(c, { dados: [deputyBill] }, { total: 1, query: { numero: '7' } }),
    route(c, { dados: [] }, { total: 0, query: { numero: '8' } }),
    route(c, { dados: [] }, { total: 0, query: { numero: '9' } }),
    route(`${c}/31`, { dados: { ...deputyBill, statusProposicao: { codSituacao: 926 } } }),
    route(`${c}/31/autores`, { dados: [{ nome: 'Autoria sintética', tipo: 'Relatoria' }] }),
    route(`${c}/31/relacionadas`, { dados: [] }),
    route(`${c}/31/tramitacoes`, { dados: history }),
  );
  const result = await runToolContract(getBillTool, {
    chamber: 'senado',
    id: '0051',
    history_limit: 101,
  });
  success(
    result,
    {
      found: true,
      initiating_chamber: 'camara',
      has_more: true,
      stages: [
        {
          id: '31',
          last_chamber_step: true,
          history_total: 101,
          history_limit: 100,
          next_history_offset: 100,
          matched_by: { basis: 'listed_number', identifier: 'PL 7/2042' },
          authors: [{ name: 'Autoria sintética' }],
        },
        {
          id: '51',
          history_total: 2,
          steps: [
            { id: '2', description: 'Aprovação' },
            { id: '1', description: 'Protocolo' },
          ],
        },
      ],
      subsequent_disposition: { situation: 'Aprovada' },
      notice: expect.stringContaining('capped at 100'),
    },
    [
      'Autoria sintética',
      'Aprovação',
      'has_more',
      'capped at 100',
      'Texto  com espaço\\nCódigo 101',
    ],
  );
  expect(result.structuredContent).toHaveProperty('stages.0.steps.length', 100);
  expect(result.structuredContent).toHaveProperty('stages.0.steps.99.sequence', '2');
  const pastEnd = await runToolContract(getBillTool, {
    chamber: 'senado',
    id: '51',
    history_offset: 101,
  });
  success(pastEnd, { has_more: false, stages: [{ steps: [] }, { steps: [] }] }, [
    'history_offset',
    '101',
    '[]',
  ]);
  const requests = http.calls.map(({ request }) => request.url);
  expect(requests.some((url) => url.includes('numero=8'))).toBe(true);
  expect(requests.some((url) => /numero=99|\/processo\/700/u.test(url))).toBe(false);
});

it('normalizes the input tuple and distinguishes an empty history from a missing stage', async () => {
  upstream(
    route(
      c,
      { dados: [deputyBill] },
      { total: 1, query: { siglaTipo: 'PL', numero: '7', ano: '2042' } },
    ),
    route(s, [], { query: { sigla: 'PL', numero: '7', ano: '2042' } }),
    ...['', '/autores', '/relacionadas', '/tramitacoes'].map((suffix) =>
      route(`${c}/31${suffix}`, { dados: suffix ? [] : deputyBill }),
    ),
  );
  success(
    await runToolContract(getBillTool, { identifier: ' pl 0007 / 2042 ' }),
    {
      found: true,
      has_more: false,
      stages: [{ identifier: 'PL 7/2042', steps: [], history_total: 0, next_history_offset: null }],
      coverage: [
        { chamber: 'camara', status: 'ok' },
        { chamber: 'senado', status: 'not_found_under_known_numbers' },
      ],
    },
    ['PL 7/2042', 'history_total', 'not_found_under_known_numbers', 'has_more'],
  );
});

it('reports an upstream outage when only one chamber confirmed a bill miss', async () => {
  upstream(route(c, { dados: [] }, { total: 0 }), route(s, {}, { status: 503, retryAfter: '0' }));
  const result = await runToolContract(getBillTool, { identifier: 'PL 7/2042' });
  expect(result.isError, wireText(result)).toBe(true);
  expect(result.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.ServiceUnavailable },
  });
  expect(wireText(result)).toContain('senado/processo');
});

it('returns a confirmed bill miss when both chambers were searched successfully', async () => {
  upstream(route(c, { dados: [] }, { total: 0 }), route(s, []));
  success(
    await runToolContract(getBillTool, { identifier: 'PL 7/2042' }),
    {
      found: false,
      stages: [],
      coverage: [
        { chamber: 'camara', status: 'not_found_under_known_numbers' },
        { chamber: 'senado', status: 'not_found_under_known_numbers' },
      ],
      guidance:
        'Call brparl_search_bills with the type, number, and year to find chamber-specific records.',
    },
    ['false', 'not_found_under_known_numbers', 'Call brparl_search_bills'],
  );
});

it('returns an identified bill with its partial coverage when the other chamber is unavailable', async () => {
  upstream(
    route(c, { dados: [deputyBill] }, { total: 1 }),
    route(s, {}, { status: 503, retryAfter: '0' }),
    ...['', '/autores', '/relacionadas', '/tramitacoes'].map((suffix) =>
      route(`${c}/31${suffix}`, { dados: suffix ? [] : deputyBill }),
    ),
  );
  success(
    await runToolContract(getBillTool, { identifier: 'PL 7/2042' }),
    {
      found: true,
      stages: [{ id: '31' }],
      coverage: [
        { chamber: 'camara', status: 'ok' },
        { chamber: 'senado', status: 'unavailable' },
      ],
      guidance: expect.stringContaining('brparl_search_votes'),
    },
    ['31', 'unavailable', 'brparl_search_votes'],
  );
});
