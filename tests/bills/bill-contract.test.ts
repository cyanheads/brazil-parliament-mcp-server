/** Bill search and stage resolution contracts through the official HTTP boundary. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect, it } from 'vitest';
import { getBillTool } from '@/mcp-server/tools/definitions/get-bill.tool.js';
import { searchBillsTool } from '@/mcp-server/tools/definitions/search-bills.tool.js';
import { searchVotesTool } from '@/mcp-server/tools/definitions/search-votes.tool.js';
import { parseBillIdentifier } from '@/services/bills/bill-record.js';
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

const reissues = [39, 40, 41].map((sequence) => ({
  id: 3055442 + sequence,
  identificacao: `MPV 2163-${sequence}/2001`,
}));
const dotted = { id: 151, identificacao: 'R.S 1/2019' };

it.each([
  ['r.s01/2019', 'R.S 1/2019'],
  ['MPV2.163-41/2001', 'MPV 2163-41/2001'],
  ['PL2 338/2023', 'PL2 338/2023'],
  ['Projeto de Lei nº 2.338, de 2023', 'PL 2338/2023'],
])('normalizes %s with the intended sigla and number', (citation, canonical) => {
  expect(parseBillIdentifier(citation)?.canonical).toBe(canonical);
});

it.each(['PL2A338/2023', 'PL23.38/2023', 'PL2338/2023 arbitrary'])(
  'rejects malformed citation %s',
  (citation) => {
    expect(parseBillIdentifier(citation)).toBeUndefined();
    expect(parseBillIdentifier(citation, true)).toBeUndefined();
  },
);

it('accepts a published stage suffix only in source mode', () => {
  const citation = 'PL2338/2023 (Substitutivo)';
  expect(parseBillIdentifier(citation)).toBeUndefined();
  expect(parseBillIdentifier(citation, true)?.canonical).toBe('PL 2338/2023');
});

it('keeps dotted types and all reissues in the default Senado result', async () => {
  upstream(
    route(c, { dados: [deputyBill] }, { total: 1 }),
    route(s, [dotted, ...reissues], { query: { tramitando: 'S' } }),
  );
  success(
    await runToolContract(searchBillsTool, {}),
    {
      coverage: [
        { chamber: 'camara', status: 'ok', total: 1 },
        { chamber: 'senado', status: 'ok', total: 4 },
      ],
      items: [
        { identifier: 'PL 7/2042' },
        { identifier: 'R.S 1/2019' },
        { identifier: 'MPV 2163-39/2001' },
        { identifier: 'MPV 2163-40/2001' },
        { identifier: 'MPV 2163-41/2001' },
      ],
    },
    ['R.S 1/2019', 'MPV 2163-39/2001', 'MPV 2163-40/2001', 'MPV 2163-41/2001'],
  );
});

it('selects the intended Senado reissue for detail and votes without sending the suffix upstream', async () => {
  const senadoQuery = { sigla: 'MPV', numero: '2163', ano: '2001' };
  const http = upstream(
    route(c, { dados: [] }, { total: 0 }),
    route(s, reissues, { query: senadoQuery }),
    route(`${s}/3055483`, { ...reissues[2], id: 3055483, sigla: 'MPV', numero: '2163', ano: 2001 }),
    route(`${senado}/votacao`, [], { query: { idProcesso: '3055483' } }),
  );
  const matches = await runToolContract(searchBillsTool, {
    chamber: 'senado',
    type: 'MPV',
    number: '02163-041',
    year: 2001,
  });
  const identifier = searchBillsTool.output.parse(matches.structuredContent).items[0]?.identifier;
  success(matches, { total: 1, items: [{ id: '3055483', identifier: 'MPV 2163-41/2001' }] }, [
    'MPV 2163-41/2001',
  ]);
  success(
    await runToolContract(getBillTool, { identifier }),
    { found: true, stages: [{ id: '3055483', identifier: 'MPV 2163-41/2001' }] },
    ['3055483', 'MPV 2163-41/2001'],
  );
  success(
    await runToolContract(searchVotesTool, { chamber: 'senado', bill: identifier }),
    { total: 0, coverage: [{ status: 'ok', applied_scope: { bill: 'MPV 2163-41/2001' } }] },
    ['MPV 2163-41/2001', 'Symbolic approvals'],
  );
  expect(http.calls.some(({ request }) => request.url.includes('numero=2163-41'))).toBe(false);

  const ambiguous = await runToolContract(getBillTool, { identifier: 'MPV 2163/2001' });
  expect(ambiguous.isError).toBe(true);
  expect(ambiguous.structuredContent).toMatchObject({
    error: {
      data: {
        reason: 'ambiguous_bill',
        candidates: reissues.map((row) => ({ id: String(row.id), identifier: row.identificacao })),
      },
    },
  });
  for (const row of reissues) expect(wireText(ambiguous)).toContain(row.identificacao);

  success(
    await runToolContract(getBillTool, { identifier: 'MPV 2163-42/2001' }),
    {
      found: false,
      stages: [],
      coverage: [
        { chamber: 'camara', status: 'not_found_under_known_numbers' },
        { chamber: 'senado', status: 'not_found_under_known_numbers' },
      ],
    },
    ['MPV 2163-42/2001', 'not_found_under_known_numbers'],
  );
  const invalid = await runToolContract(getBillTool, { identifier: 'MPV 2163-0/2001' });
  expect(invalid.isError).toBe(true);
  expect(invalid.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.ValidationError },
  });
  expect(wireText(invalid)).toContain('TYPE NUMBER/YEAR');
});

it('round-trips a dotted sigla through Senado search and detail', async () => {
  const query = { sigla: 'R.S', numero: '1', ano: '2019' };
  upstream(
    route(c, { dados: [] }, { total: 0 }),
    route(s, [dotted], { query }),
    route(`${s}/151`, { ...dotted, sigla: 'R.S', numero: '1', ano: 2019 }),
  );
  success(
    await runToolContract(searchBillsTool, {
      chamber: 'senado',
      type: 'r.s',
      number: '1',
      year: 2019,
    }),
    { total: 1, items: [{ id: '151', identifier: 'R.S 1/2019', type: 'R.S' }] },
    ['R.S 1/2019'],
  );
  success(
    await runToolContract(getBillTool, { identifier: 'r.s 01/2019' }),
    { found: true, stages: [{ id: '151', identifier: 'R.S 1/2019', type: 'R.S' }] },
    ['R.S 1/2019'],
  );
});

it('round-trips a canonical Senado identifier while preserving the published substitute label', async () => {
  const published = 'PL 4253/2020 (Substitutivo-CD)';
  const row = { id: 7823403, identificacao: published, ementa: 'Nova Lei das Licitações' };
  upstream(
    route(c, { dados: [] }, { total: 0, query: { siglaTipo: 'PL', numero: '4253', ano: '2020' } }),
    route(s, [row], { query: { sigla: 'PL', numero: '4253', ano: '2020' } }),
    route(`${s}/7823403`, { ...row, sigla: 'PL', numero: '04253', ano: 2020 }),
    route(`${senado}/votacao`, [], { query: { idProcesso: '7823403' } }),
  );
  const search = await runToolContract(searchBillsTool, {
    chamber: 'senado',
    type: 'PL',
    number: '4253',
    year: 2020,
  });
  const returned = searchBillsTool.output.parse(search.structuredContent).items[0];
  expect(returned?.identifier).toBe('PL 4253/2020');
  const identifier = returned?.identifier;
  success(search, { items: [{ identifier: 'PL 4253/2020', published_identifier: published }] }, [
    '"PL 4253/2020"',
    published,
  ]);
  success(
    await runToolContract(getBillTool, { identifier }),
    { found: true, stages: [{ identifier: 'PL 4253/2020', published_identifier: published }] },
    ['"PL 4253/2020"', published],
  );
  success(
    await runToolContract(searchVotesTool, { chamber: 'senado', bill: identifier }),
    { items: [], total: 0, coverage: [{ status: 'ok', total: 0 }] },
    ['Symbolic approvals', 'PL 4253/2020'],
  );
});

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
    route(`${c}/31`, {
      dados: {
        ...deputyBill,
        statusProposicao: {
          codSituacao: 926,
          apreciacao: 'Proposição Sujeita à Apreciação do Plenário',
        },
      },
    }),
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
          appreciation: 'Proposição Sujeita à Apreciação do Plenário',
          history_total: 101,
          history_limit: 100,
          next_history_offset: 100,
          matched_by: { basis: 'listed_number', identifier: 'PL 7/2042' },
          authors: [{ name: 'Autoria sintética' }],
        },
        {
          id: '51',
          deliberation: { label: 'Aprovada', code: 'APR' },
          history_total: 2,
          steps: [
            { id: '2', description: 'Aprovação' },
            { id: '1', description: 'Protocolo' },
          ],
        },
      ],
      subsequent_disposition: {
        situation: 'Aprovada',
        deliberation: { label: 'Aprovada', code: 'APR' },
      },
      notice: expect.stringContaining('capped at 100'),
    },
    [
      'Autoria sintética',
      'Proposição Sujeita à Apreciação do Plenário',
      'Aprovação',
      'has_more',
      'capped at 100',
      'Texto  com espaço\\nCódigo 101',
    ],
  );
  expect(result.structuredContent).toHaveProperty('stages.0.steps.length', 100);
  expect(result.structuredContent).not.toHaveProperty('stages.0.deliberation');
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
  expect(pastEnd.structuredContent).toHaveProperty(
    'stages.0.appreciation',
    'Proposição Sujeita à Apreciação do Plenário',
  );
  const requests = http.calls.map(({ request }) => request.url);
  expect(requests.some((url) => url.includes('numero=8'))).toBe(true);
  expect(requests.some((url) => /numero=99|\/processo\/700/u.test(url))).toBe(false);
});

it('does not turn a Câmara procedural action into appreciation or a decision', async () => {
  const action = 'Notificação de Apensação';
  const status = {
    dataHora: '2042-02-20T12:00:00',
    descricaoSituacao: 'Aguardando Parecer',
    descricaoTramitacao: action,
    codSituacao: 915,
  };
  upstream(
    route(`${c}/31`, { dados: { ...deputyBill, statusProposicao: status } }),
    route(s, [], { query: { sigla: 'PL', numero: '7', ano: '2042' } }),
    route(`${c}/31/autores`, { dados: [] }),
    route(`${c}/31/tramitacoes`, { dados: [status] }),
  );
  const result = await runToolContract(getBillTool, {
    chamber: 'camara',
    id: '31',
    include_related: false,
  });
  const rendered = success(
    result,
    {
      stages: [{ situation: 'Aguardando Parecer', steps: [{ action, situation_code: '915' }] }],
    },
    [action, 'Aguardando Parecer'],
  );
  expect(result.structuredContent).not.toHaveProperty('stages.0.appreciation');
  expect(result.structuredContent).not.toHaveProperty('stages.0.deliberation');
  expect(rendered).not.toContain('deliberation');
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

it('omits relationship lists on later history pages without losing chamber aliases or steps', async () => {
  const http = upstream(
    route(`${s}/51`, {
      ...senateBill,
      siglaCasaIniciadora: 'CD',
      outrosNumeros: [{ casaIdentificadora: 'CD', sigla: 'PL', numero: '007', ano: 2042 }],
      processosRelacionados: [{ idOutroProcesso: 888, sigla: 'RQS', numero: '71', ano: 2042 }],
      apensadoA: [{ id: 999, identificacao: 'RQS 72/2042' }],
      autuacoes: [
        {
          informesLegislativos: [
            { id: 11, data: '2042-02-25', descricao: 'Protocolo Senado' },
            { id: 12, data: '2042-03-01', descricao: 'Aprovação Senado' },
          ],
        },
      ],
    }),
    route(c, { dados: [deputyBill] }, { total: 1, query: { numero: '7' } }),
    route(c, { dados: [] }, { total: 0, query: { numero: '9' } }),
    route(`${c}/31`, { dados: { ...deputyBill, uriPropPrincipal: `${c}/777` } }),
    route(`${c}/31/autores`, { dados: [] }),
    route(`${c}/31/relacionadas`, { dados: [{ ...deputyBill, id: 555, numero: 5 }] }),
    route(`${c}/31/tramitacoes`, {
      dados: [
        { dataHora: '2042-02-24T12:00:00', sequencia: 1, despacho: 'Protocolo Câmara' },
        { dataHora: '2042-02-25T12:00:00', sequencia: 2, despacho: 'Aprovação Câmara' },
      ],
    }),
  );
  const selector = { chamber: 'senado', id: '51', history_limit: 1 } as const;
  const first = await runToolContract(getBillTool, selector);
  success(
    first,
    {
      stages: [
        { related_bills: [{ id: '555' }], attached_bills: [{ id: '777' }], next_history_offset: 1 },
        { related_bills: [{ id: '888' }], attached_bills: [{ id: '999' }], next_history_offset: 1 },
      ],
    },
    ['555', '777', '888', '999'],
  );
  const next = await runToolContract(getBillTool, {
    ...selector,
    include_related: false,
    history_offset: 1,
  });
  const omitted = { status: 'not_requested', total: null };
  const rendered = success(
    next,
    {
      found: true,
      stages: [
        {
          id: '31',
          matched_by: { basis: 'listed_number' },
          steps: [{ description: 'Protocolo Câmara' }],
          history_total: 2,
          section_coverage: { related_bills: omitted, attached_bills: omitted },
        },
        {
          id: '51',
          steps: [{ description: 'Protocolo Senado' }],
          history_total: 2,
          section_coverage: { related_bills: omitted, attached_bills: omitted },
        },
      ],
    },
    ['Protocolo Câmara', 'Protocolo Senado', 'not_requested'],
  );
  for (const index of [0, 1]) {
    expect(next.structuredContent).not.toHaveProperty(`stages.${index}.related_bills`);
    expect(next.structuredContent).not.toHaveProperty(`stages.${index}.attached_bills`);
  }
  for (const id of ['555', '777', '888', '999']) expect(rendered).not.toContain(id);
  expect(http.calls.filter(({ request }) => request.url.endsWith('/relacionadas'))).toHaveLength(1);
});
