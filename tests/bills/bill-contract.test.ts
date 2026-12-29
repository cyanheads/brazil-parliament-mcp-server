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
import pl2338Relatoria from './fixtures/senado-relatoria-8441243.json' with { type: 'json' };
import pl8Relatoria from './fixtures/senado-relatoria-8783695.json' with { type: 'json' };
import {
  nonStandardDetails,
  nonStandardRows,
  pec472,
  pec472Status,
  pl2338Attachments,
  pl2338Informes,
  repeated,
  req2999,
  req5785,
} from './stage-fixtures.js';

const plenary = { sigla: 'PLEN', nome: 'Plenário do Senado Federal' };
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

const relatedKeys = ['id', 'identifier', 'type', 'relation', 'source_url'];

it.each([true, false])('isolates cached related detail with filtered first = %s', async (first) => {
  const id = first ? 82123 : 82124;
  const bill = { id, siglaTipo: 'EMP', numero: 1, ano: 0 };
  const related = {
    id: 101,
    siglaTipo: 'SBT',
    numero: 3,
    ano: '0',
    ementa: 'Texto A',
    dataApresentacao: '2024-01-01T11:41',
  };
  const rows = [
    { ...related, id: 102, siglaTipo: 'SBT-A' },
    related,
    related,
    { ...related, ementa: 'Texto B' },
    { id: 103, siglaTipo: 'SBT', numero: 4, ano: 2024, ementa: ' ' },
  ];
  const http = upstream(
    route(`${c}/${id}`, { dados: { ...bill, uriPropPrincipal: `${c}/177` } }),
    route(`${c}/${id}/autores`, { dados: [{ nome: 'Autora' }] }),
    route(`${c}/${id}/tramitacoes`, { dados: [] }),
    {
      match: `${c}/${id}/relacionadas`,
      respond: Response.json(
        { dados: rows },
        { headers: { 'x-total-count': '5', 'cache-control': 'max-age=300' } },
      ),
    },
  );
  const selector = { identifier: `camara:${id}` };
  for (const filtered of [first, !first]) {
    const result = await runToolContract(getBillTool, {
      ...selector,
      related_type: filtered ? ' sBt ' : '  ',
    });
    const stage = stageOf(result);
    expect(stage.attached_bills?.[0]?.id).toBe('177');
    expect(stage.section_coverage.related_bills).toEqual({ status: 'ok', total: 3 });
    if (filtered) {
      expect(stage.related_bills).toMatchObject([
        {
          identifier: 'camara:101',
          number: '3',
          summary: 'Texto A',
          presented_on: '2024-01-01T11:41',
          source_url: `${c}/101`,
        },
        { identifier: 'camara:101', summary: 'Texto B' },
        { identifier: 'SBT 4/2024', number: '4' },
      ]);
      expect(stage.related_bills?.[2]).not.toHaveProperty('summary');
      expect(wireText(result)).toContain('Texto B');
      expect(wireText(result)).not.toContain('SBT-A');
    } else {
      expect(stage.related_bills?.map((row) => row.id)).toEqual(['102', '101', '103']);
      for (const row of stage.related_bills ?? [])
        expect(relatedKeys).toEqual(expect.arrayContaining(Object.keys(row)));
      expect(wireText(result)).not.toContain('Texto A');
    }
  }
  const last = await runToolContract(getBillTool, {
    ...selector,
    related_type: 'SBT',
    list_offset: 2,
  });
  success(
    last,
    { has_more: false, stages: [{ related_bills: [{ id: '103' }], attached_bills: [] }] },
    ['SBT 4/2024'],
  );
  const empty = await runToolContract(getBillTool, {
    ...selector,
    related_type: 'SBT',
    list_offset: 3,
  });
  expect(empty.structuredContent).not.toHaveProperty('notice');
  expect(stageOf(empty).section_coverage.related_bills.total).toBe(3);
  const miss = await runToolContract(getBillTool, { ...selector, related_type: 'DTQ' });
  success(
    miss,
    {
      notice: expect.stringContaining('SBT (3)'),
      stages: [{ related_bills: [], section_coverage: { related_bills: { total: 0 } } }],
    },
    ['SBT (3)', 'SBT-A (1)'],
  );
  expect(http.calls.filter(({ request }) => request.url.endsWith('/relacionadas'))).toHaveLength(1);
});

it('pages distinct Senado lists independently of history and matches even sparse siglas', async () => {
  const rows = Array.from({ length: 1001 }, (_, i) => ({ idOutroProcesso: i + 1, sigla: 'RQS' }));
  upstream(
    route(`${s}/8441243`, {
      ...pl2338,
      processosRelacionados: [{ idOutroProcesso: 9876 }, ...rows, ...rows],
      documento: { autoria: rows.map((row) => ({ autor: String(row.idOutroProcesso) })) },
      apensadoA: pl2338Attachments,
      autuacoes: [{ informesLegislativos: pl2338Informes }],
    }),
    pl2338CamaraMiss,
  );
  const selector = { chamber: 'senado', id: '8441243', related_type: ' rqs ' } as const;
  const first = await runToolContract(getBillTool, selector);
  success(first, { has_more: true, notice: expect.stringContaining('list_offset=25') }, [
    'senado',
    'authors',
    'related_bills',
    'list_offset=25',
  ]);
  expect(stageOf(first).related_bills).toHaveLength(25);
  expect(stageOf(first).authors).toHaveLength(25);
  expect(stageOf(first).related_bills?.[0]).toEqual({ id: '1' });
  expect(stageOf(first).section_coverage.related_bills.total).toBe(1001);
  const capped = await runToolContract(getBillTool, {
    ...selector,
    list_limit: 110,
    history_limit: 102,
    list_offset: 900,
  });
  expect(stageOf(capped).authors).toHaveLength(100);
  expect(stageOf(capped).related_bills?.[99]?.id).toBe('1000');
  success(capped, { has_more: true }, ['capped at 100', '110', '102', 'list_offset=1000']);
  const last = await runToolContract(getBillTool, { ...selector, list_offset: 1000 });
  success(
    last,
    {
      has_more: false,
      stages: [
        { authors: [{ name: '1001' }], related_bills: [{ id: '1001' }], attached_bills: [] },
      ],
    },
    ['1001'],
  );
  const middle = await runToolContract(getBillTool, {
    ...selector,
    list_offset: 1,
    list_limit: 1,
    history_limit: 1,
  });
  success(
    middle,
    {
      has_more: true,
      stages: [{ next_history_offset: 1, section_coverage: { attached_bills: { total: 3 } } }],
    },
    ['attached_bills', 'list_offset=2'],
  );
  expect(stageOf(middle).attached_bills).toMatchObject([
    { relation: 'Tramitação conjunta (2024-02-21 to 2024-06-26)' },
  ]);
});

it('distinguishes failed related reads from zero matches and known continuations', async () => {
  upstream(
    route(`${c}/31`, { dados: deputyBill }),
    route(s, []),
    route(`${c}/31/autores`, { dados: [{ nome: 'A' }, { nome: 'B' }] }),
    route(`${c}/31/tramitacoes`, { dados: [] }),
    route(`${c}/31/relacionadas`, { dados: [] }, { status: 404 }),
  );
  const input = { chamber: 'camara', id: '31', related_type: 'REQ', list_limit: 1 } as const;
  const first = await runToolContract(getBillTool, input);
  success(first, { has_more: true }, ['list_offset=1']);
  const last = await runToolContract(getBillTool, { ...input, list_offset: 1 });
  success(
    last,
    {
      has_more: null,
      stages: [{ section_coverage: { related_bills: { status: 'unavailable', total: null } } }],
    },
    ['unavailable'],
  );
  expect(last.structuredContent).not.toHaveProperty('notice');
  const omitted = await runToolContract(getBillTool, {
    ...input,
    related_type: ' ',
    include_related: false,
    list_offset: 1,
  });
  success(omitted, { has_more: false }, ['not_requested']);
});

it('rejects conflicting related filters and invalid list bounds before requesting a bill', async () => {
  const http = upstream();
  const selector = { identifier: 'PL 8/2024' };
  const conflict = await runToolContract(getBillTool, {
    ...selector,
    related_type: 'RQS',
    include_related: false,
  });
  const hint = 'Remove related_type or set include_related to true.';
  expect(conflict.structuredContent).toMatchObject({
    error: { code: -32007, data: { reason: 'related_type_conflict', recovery: { hint } } },
  });
  expect(wireText(conflict)).toContain(hint);
  expect(wireText(conflict)).toContain('related_type_conflict');
  for (const bounds of [
    { list_limit: 0 },
    { list_offset: -1 },
    { list_limit: 1.5 },
    { list_offset: 1.5 },
  ]) {
    const invalid = await runToolContract(getBillTool, { ...selector, ...bounds });
    expect(invalid.structuredContent).toMatchObject({ error: { code: -32602 } });
  }
  expect(http.calls).toHaveLength(0);
});

it('keeps sparse Senado links and unknown unpublished totals without inferred citations', async () => {
  upstream(
    route(`${s}/51`, {
      ...senateBill,
      processosRelacionados: [{ idOutroProcesso: 72, sigla: 'RQS' }, { idOutroProcesso: 73 }],
    }),
    route(c, { dados: [] }, { total: 0 }),
  );
  const result = await runToolContract(getBillTool, { chamber: 'senado', id: '51' });
  success(
    result,
    {
      has_more: null,
      stages: [
        {
          related_bills: [{ id: '72' }, { id: '73' }],
          section_coverage: { attached_bills: { status: 'not_published', total: null } },
        },
      ],
    },
    ['72', '73', 'not_published'],
  );
  expect(wireText(result)).not.toContain('RQS');
});

function stageOf(result: Awaited<ReturnType<typeof runToolContract>>, index = 0) {
  const stage = getBillTool.output.parse(result.structuredContent).stages[index];
  if (!stage) throw new Error(`Missing stage ${index}: ${wireText(result)}`);
  return stage;
}

it('keeps Senado stage lists without repeats as published', async () => {
  const http = upstream(
    route(`${s}/61`, {
      id: 61,
      identificacao: 'PL 11/2042',
      sigla: 'PL',
      numero: '11',
      ano: 2042,
      documento: {
        autoria: [
          {
            autor: 'Senadora Exemplo',
            codigoParlamentar: 5001,
            descricaoTipo: 'SENADOR',
            siglaPartido: 'PT',
            uf: 'RS',
          },
          { autor: 'Comissão Exemplo', idEnte: 77, siglaTipo: 'COMISSAO' },
        ],
      },
      outrosNumeros: [{ casaIdentificadora: 'CD', sigla: 'PL', numero: '11A', ano: 2042 }],
      processosRelacionados: [
        { idOutroProcesso: 71, sigla: 'RQS', numero: '071', ano: 2042, tipoRelacao: 'REFERENCIA' },
        { idOutroProcesso: 72, sigla: 'PL', numero: '12', ano: 2042, tipoRelacao: 'CONJUNTA' },
      ],
      apensadoA: [
        { id: 81, identificacao: 'PL 13/2042', tipoApensamento: 'Tramitação conjunta' },
        { id: 82, identificacao: 'PL 14/2042' },
      ],
      autuacoes: [
        {
          informesLegislativos: [
            { id: 91, data: '2042-03-01 10:00:00', descricao: 'Leitura', colegiado: plenary },
            {
              id: 92,
              data: '2042-03-02 10:00:00',
              descricao: 'Aprovação',
              siglaSituacaoIniciada: 'APRVD',
            },
          ],
        },
      ],
    }),
    route(c, { dados: [] }, { total: 0, query: { siglaTipo: 'PL', numero: '11', ano: '2042' } }),
  );
  const result = await runToolContract(getBillTool, { chamber: 'senado', id: '61' });
  success(
    result,
    {
      has_more: false,
      stages: [
        {
          history_total: 2,
          next_history_offset: null,
          section_coverage: {
            authors: { status: 'ok', total: 2 },
            related_bills: { status: 'ok', total: 2 },
            attached_bills: { status: 'ok', total: 2 },
            history: { status: 'ok', total: 2 },
          },
        },
      ],
    },
    ['Senadora Exemplo', 'Comissão Exemplo', 'RQS 71/2042', 'Tramitação conjunta', 'attached_to'],
  );
  const stage = stageOf(result);
  expect(stage.authors).toEqual([
    { id: '5001', name: 'Senadora Exemplo', role: 'SENADOR', party: 'PT', state: 'RS' },
    { id: '77', name: 'Comissão Exemplo', role: 'COMISSAO' },
  ]);
  expect(stage.related_bills).toEqual([
    { id: '71', identifier: 'RQS 71/2042', relation: 'REFERENCIA' },
    { id: '72', identifier: 'PL 12/2042', relation: 'CONJUNTA' },
  ]);
  expect(stage.attached_bills).toEqual([
    { id: '81', identifier: 'PL 13/2042', relation: 'Tramitação conjunta' },
    { id: '82', identifier: 'PL 14/2042', relation: 'attached_to' },
  ]);
  expect(stage.steps).toEqual([
    { id: '92', date: '2042-03-02 10:00:00', situation_code: 'APRVD', description: 'Aprovação' },
    { id: '91', date: '2042-03-01 10:00:00', body: 'PLEN', description: 'Leitura' },
  ]);
  // An unparseable listed number is never a cross-chamber alias.
  const urls = http.calls.map(({ request }) => new URL(request.url));
  expect(urls.some((url) => url.searchParams.get('numero') === '11A')).toBe(false);
});

const pl2338 = {
  id: 8441243,
  identificacao: 'PL 2338/2023',
  sigla: 'PL',
  numero: '2338',
  ano: 2023,
};
const pl2338CamaraMiss = route(
  c,
  { dados: [] },
  { total: 0, query: { siglaTipo: 'PL', numero: '2338', ano: '2023' } },
);

it('counts and pages each distinct Senado step once', async () => {
  const later = pl2338Informes[7];
  const informes = [
    ...pl2338Informes,
    // Same date and description under another id, then the same id with a differing field.
    { ...later, id: 2220937 },
    { ...later, siglaSituacaoIniciada: 'PRONTPAUT' },
  ];
  upstream(
    route(`${s}/8441243`, { ...pl2338, autuacoes: [{ informesLegislativos: informes }] }),
    pl2338CamaraMiss,
  );
  const selector = {
    chamber: 'senado',
    id: '8441243',
    include_related: false,
    history_limit: 2,
  } as const;
  const pages = [];
  for (const history_offset of [0, 2, 4]) {
    const result = await runToolContract(getBillTool, { ...selector, history_offset });
    expect(result.isError, wireText(result)).not.toBe(true);
    pages.push(stageOf(result));
    expect(result.structuredContent).toMatchObject({ has_more: history_offset < 4 });
  }
  expect(pages.map((page) => page.history_total)).toEqual([5, 5, 5]);
  expect(pages.map((page) => page.section_coverage.history.total)).toEqual([5, 5, 5]);
  expect(pages.map((page) => page.next_history_offset)).toEqual([2, 4, null]);
  const seen = pages.flatMap((page) =>
    page.steps.map((step) => `${step.id}:${step.situation_code}`),
  );
  expect(seen).toEqual([
    '2220937:INCLOD',
    '2220936:INCLOD',
    '2220936:PRONTPAUT',
    '2153948:MATDESP',
    '2134832:AGDESP',
  ]);
  const pastEnd = await runToolContract(getBillTool, { ...selector, history_offset: 5 });
  success(pastEnd, { has_more: false, stages: [{ history_total: 5, steps: [] }] }, ['5', '[]']);
});

it('lists each Senado attachment period once with the period in its relation', async () => {
  const relation = 'Tramitação conjunta';
  upstream(
    route(`${s}/8441243`, { ...pl2338, apensadoA: pl2338Attachments }),
    pl2338CamaraMiss,
    route(`${s}/62`, {
      id: 62,
      identificacao: 'PL 16/2042',
      sigla: 'PL',
      numero: '16',
      ano: 2042,
      apensadoA: [
        ...repeated(
          {
            id: 83,
            identificacao: 'PL 17/2042',
            tipoApensamento: relation,
            dataApensamento: '2042-01-02',
          },
          2,
        ),
        { id: 84, identificacao: 'PL 18/2042', tipoApensamento: relation },
        { id: 85, identificacao: 'PL 19/2042', dataDesapensamento: '2042-02-03' },
      ],
    }),
    route(c, { dados: [] }, { total: 0, query: { siglaTipo: 'PL', numero: '16', ano: '2042' } }),
  );
  const result = await runToolContract(getBillTool, { chamber: 'senado', id: '8441243' });
  const periods = [
    `${relation} (2024-06-26 to 2024-12-10)`,
    `${relation} (2024-02-21 to 2024-06-26)`,
    `${relation} (2023-08-16 to 2024-02-21)`,
  ];
  success(
    result,
    { stages: [{ section_coverage: { attached_bills: { status: 'ok', total: 3 } } }] },
    periods,
  );
  const attached = stageOf(result).attached_bills ?? [];
  expect(attached).toEqual(
    periods.map((period) => ({ id: '8147067', identifier: 'PL 21/2020', relation: period })),
  );
  for (const row of attached) expect(relatedKeys).toEqual(expect.arrayContaining(Object.keys(row)));

  const sparse = await runToolContract(getBillTool, { chamber: 'senado', id: '62' });
  const sparseRelations = [
    `${relation} (from 2042-01-02)`,
    relation,
    'attached_to (until 2042-02-03)',
  ];
  success(
    sparse,
    { stages: [{ section_coverage: { attached_bills: { status: 'ok', total: 3 } } }] },
    sparseRelations,
  );
  expect(stageOf(sparse).attached_bills?.map((row) => row.relation)).toEqual(sparseRelations);
});

it('collapses verbatim repeats of Senado authors and related processes only', async () => {
  const author = {
    autor: 'Senadora Exemplo',
    codigoParlamentar: 5001,
    siglaPartido: 'PT',
    uf: 'RS',
  };
  const related = {
    idOutroProcesso: 71,
    sigla: 'RQS',
    numero: '71',
    ano: 2042,
    tipoRelacao: 'REFERENCIA',
  };
  upstream(
    route(`${s}/61`, {
      id: 61,
      identificacao: 'PL 11/2042',
      sigla: 'PL',
      numero: '11',
      ano: 2042,
      documento: { autoria: [author, author, { ...author, uf: 'SC' }, author] },
      processosRelacionados: [related, related, { ...related, tipoRelacao: 'CONJUNTA' }, related],
    }),
    route(c, { dados: [] }, { total: 0, query: { siglaTipo: 'PL', numero: '11', ano: '2042' } }),
  );
  const result = await runToolContract(getBillTool, { chamber: 'senado', id: '61' });
  success(
    result,
    {
      stages: [
        {
          section_coverage: {
            authors: { status: 'ok', total: 2 },
            related_bills: { status: 'ok', total: 2 },
          },
        },
      ],
    },
    ['"SC"', '"CONJUNTA"'],
  );
  const stage = stageOf(result);
  expect(stage.authors.map((row) => row.state)).toEqual(['RS', 'SC']);
  expect(stage.related_bills?.map((row) => row.relation)).toEqual(['REFERENCIA', 'CONJUNTA']);
});

it.each([
  ['without a published count', undefined],
  ['with a count of the raw published rows', 8],
] as const)('collapses verbatim Câmara section repeats %s', async (_label, total) => {
  const other = { ...deputyBill, id: 41, numero: 41 };
  const related = [req5785, req2999, other, req2999, req2999, deputyBill, req2999, req5785];
  const author = { nome: 'Autoria sintética', tipo: 'Deputado', siglaPartido: 'PT', siglaUf: 'SP' };
  const step = { dataHora: '2042-02-20T12:00', sequencia: 1, despacho: 'Recebimento' };
  const counted = (rows: unknown[]) => (total === undefined ? {} : { total: rows.length });
  upstream(
    route(`${c}/31`, { dados: deputyBill }),
    route(s, [], { query: { sigla: 'PL', numero: '7', ano: '2042' } }),
    route(`${c}/31/autores`, { dados: [author, author] }, counted([author, author])),
    route(`${c}/31/relacionadas`, { dados: related }, counted(related)),
    route(
      `${c}/31/tramitacoes`,
      { dados: [step, step, { ...step, sequencia: 2 }] },
      counted([step, step, step]),
    ),
  );
  const result = await runToolContract(getBillTool, { chamber: 'camara', id: '31' });
  success(
    result,
    {
      stages: [
        {
          history_total: 2,
          section_coverage: {
            authors: { status: 'ok', total: 1 },
            related_bills: { status: 'ok', total: 4 },
            history: { status: 'ok', total: 2 },
          },
        },
      ],
    },
    ['REQ 5785/2025', 'REQ 2999/2026'],
  );
  const stage = stageOf(result);
  expect(stage.related_bills?.map((row) => row.identifier)).toEqual([
    'REQ 5785/2025',
    'REQ 2999/2026',
    'PL 41/2042',
    'PL 7/2042',
  ]);
  expect(stage.authors).toHaveLength(1);
  expect(stage.steps.map((row) => row.sequence)).toEqual(['2', '1']);
});

it('returns every Senado list row, keeping a non-standard label verbatim', async () => {
  const { suffixed, staged, unnumbered } = nonStandardRows;
  const standard = { id: 7704346, identificacao: 'PL 395/2019' };
  upstream(
    route(s, [suffixed, standard, unnumbered, dotted, nonStandardRows.dotted, staged], {
      query: { ano: '2019' },
    }),
  );
  const result = await runToolContract(searchBillsTool, { chamber: 'senado', year: 2019 });
  const labels = ['RQS 11A/2019', 'RQS S/NRO/2000', 'AV. 134/1990', 'PEC 1B/1995 (fase 3)'];
  success(
    result,
    {
      total: 6,
      coverage: [{ chamber: 'senado', status: 'ok', total: 6 }],
      items: [
        { id: '151', identifier: 'R.S 1/2019', type: 'R.S' },
        { id: '1421992', identifier: 'PEC 1B/1995 (fase 3)', type: 'PEC' },
        { id: '1832696', identifier: 'RQS S/NRO/2000', type: 'RQS' },
        { id: '2901757', identifier: 'AV. 134/1990', type: 'AV.' },
        { id: '7704346', identifier: 'PL 395/2019', type: 'PL' },
        { id: '7715241', identifier: 'RQS 11A/2019', type: 'RQS' },
      ],
    },
    labels,
  );
  for (const index of [1, 2, 3, 5])
    expect(result.structuredContent).not.toHaveProperty(`items.${index}.published_identifier`);
});

it('keeps non-standard Senado labels out of reissue selection', async () => {
  upstream(
    route(s, [...reissues, { id: 3055999, identificacao: 'MPV 2163A/2001' }], {
      query: { sigla: 'MPV', numero: '2163', ano: '2001' },
    }),
  );
  success(
    await runToolContract(searchBillsTool, {
      chamber: 'senado',
      type: 'MPV',
      number: '2163-41',
      year: 2001,
    }),
    { total: 1, items: [{ id: '3055483', identifier: 'MPV 2163-41/2001' }] },
    ['MPV 2163-41/2001'],
  );
});

const labelGuidance =
  'The Senado label is not a TYPE NUMBER/YEAR citation, so brparl_search_votes cannot take it as bill. Call brparl_search_votes with chamber=senado and a start_date and end_date within one year for Senado roll calls.';

it.each(
  Object.entries({
    suffixed: nonStandardDetails.suffixed,
    unnumbered: nonStandardDetails.unnumbered,
    dotted: nonStandardDetails.dotted,
  }),
)(
  'reads the %s non-standard Senado process by chamber and ID with no Câmara request',
  async (_form, detail) => {
    const http = upstream(route(`${s}/${detail.id}`, detail));
    const result = await runToolContract(getBillTool, { chamber: 'senado', id: String(detail.id) });
    const label = detail.identificacao;
    success(
      result,
      {
        found: true,
        stages: [
          { chamber: 'senado', id: String(detail.id), identifier: label, type: detail.sigla },
        ],
        coverage: [{ chamber: 'senado', status: 'ok', identifiers_tried: [String(detail.id)] }],
        guidance: labelGuidance,
      },
      [label, labelGuidance],
    );
    expect(result.structuredContent).not.toHaveProperty('stages.0.published_identifier');
    expect(result.structuredContent).toHaveProperty('coverage.length', 1);
    expect(result.structuredContent).toHaveProperty('stages.length', 1);
    expect(http.calls.map(({ request }) => new URL(request.url).hostname)).toEqual([
      'legis.senado.leg.br',
    ]);
    const related = 'processosRelacionados' in detail ? detail.processosRelacionados : [];
    expect(stageOf(result).related_bills).toEqual(
      related.map((row) => ({
        id: String(row.idOutroProcesso),
        identifier: `${row.sigla} ${row.numero}/${row.ano}`,
        relation: row.tipoRelacao,
      })),
    );
  },
);

it('follows a parseable Câmara number a non-standard Senado process publishes', async () => {
  const detail = nonStandardDetails.staged;
  const http = upstream(
    route(`${s}/1421992`, detail),
    route(c, { dados: [pec472] }, { total: 1, query: { siglaTipo: 'PEC', numero: '472' } }),
    route(`${c}/14784`, { dados: { ...pec472, statusProposicao: pec472Status } }),
    ...['autores', 'relacionadas', 'tramitacoes'].map((section) =>
      route(`${c}/14784/${section}`, { dados: [] }),
    ),
  );
  const result = await runToolContract(getBillTool, { chamber: 'senado', id: '1421992' });
  const guidance = `Call brparl_search_votes with chamber=camara and bill PEC 472/1997 for Câmara roll calls. ${labelGuidance}`;
  success(
    result,
    {
      found: true,
      initiating_chamber: 'senado',
      stages: [
        {
          chamber: 'senado',
          id: '1421992',
          identifier: 'PEC 1B/1995 (fase 3)',
          type: 'PEC',
          matched_by: { basis: 'input_id', identifier: 'PEC 1B/1995 (fase 3)' },
        },
        {
          chamber: 'camara',
          id: '14784',
          identifier: 'PEC 472/1997',
          situation: 'Transformado em Norma Jurídica',
          matched_by: { basis: 'listed_number', identifier: 'PEC 472/1997' },
        },
      ],
      coverage: [
        { chamber: 'camara', status: 'ok', identifiers_tried: ['PEC 472/1997'] },
        { chamber: 'senado', status: 'ok', identifiers_tried: ['1421992'] },
      ],
      guidance,
    },
    ['PEC 1B/1995 (fase 3)', 'PEC 472/1997', guidance],
  );
  expect(result.structuredContent).not.toHaveProperty('stages.0.published_identifier');
  // Câmara is searched only under the parseable CD-identified number, never the verbatim label.
  const searches = http.calls
    .map(({ request }) => new URL(request.url))
    .filter(
      (url) =>
        url.hostname === 'dadosabertos.camara.leg.br' && url.pathname.endsWith('/proposicoes'),
    );
  expect(searches.map((url) => url.searchParams.get('numero'))).toEqual(['472']);
});

it.each([
  [0, 'Senado', 'Câmara'],
  [3, 'Senado', 'Câmara'],
  [0, 'Câmara', 'Senado'],
] as const)(
  'names the unavailable chamber in a combined search at offset %i (%s down)',
  async (offset, down, up) => {
    const outage = { status: 503, retryAfter: '0' };
    upstream(
      down === 'Câmara'
        ? route(c, {}, outage)
        : route(c, { dados: [deputyBill] }, { total: 1, query: { ano: '2042' } }),
      down === 'Senado' ? route(s, {}, outage) : route(s, [senateBill], { query: { ano: '2042' } }),
    );
    const result = await runToolContract(searchBillsTool, { year: 2042, offset });
    const notice = `${down} is temporarily unavailable. Coverage identifies the available results.`;
    success(
      result,
      {
        total: null,
        coverage: [
          { chamber: 'camara', status: down === 'Câmara' ? 'unavailable' : 'ok' },
          { chamber: 'senado', status: down === 'Senado' ? 'unavailable' : 'ok' },
        ],
        notice: expect.stringContaining(notice),
      },
      [notice],
    );
    expect(wireText(result)).not.toContain(`${up} is temporarily unavailable`);
  },
);

it('keeps only the restart notice when Câmara fails before a nonzero combined offset', async () => {
  upstream(route(c, {}, { status: 503, retryAfter: '0' }), route(s, [senateBill]));
  const result = await runToolContract(searchBillsTool, { year: 2042, offset: 2 });
  expect(result.structuredContent).toMatchObject({
    notice:
      'Câmara is unavailable. Restart at offset 0 with chamber=senado to page Senado results.',
  });
});

it('adds no availability notice when both chambers answer a combined search', async () => {
  upstream(
    route(c, { dados: [deputyBill] }, { total: 1, query: { ano: '2042' } }),
    route(s, [senateBill], { query: { ano: '2042' } }),
  );
  success(
    await runToolContract(searchBillsTool, { year: 2042 }),
    {
      total: 2,
      coverage: [
        { chamber: 'camara', status: 'ok', total: 1 },
        { chamber: 'senado', status: 'ok', total: 1 },
      ],
      notice: 'Call brparl_get_bill to read the recorded Câmara status.',
    },
    ['Call brparl_get_bill to read the recorded Câmara status.'],
  );
});

it('loads optional Senado rapporteurs when include_rapporteurs is true and omits them by default', async () => {
  const relatoriaUrl = `${s}/relatoria`;
  const http = upstream(
    route(`${s}/8441243`, pl2338),
    pl2338CamaraMiss,
    route(relatoriaUrl, pl2338Relatoria, { query: { idProcesso: '8441243' } }),
    route(`${s}/8783695`, {
      id: 8783695,
      identificacao: 'PL 8/2025',
      sigla: 'PL',
      numero: '8',
      ano: 2025,
    }),
    route(c, { dados: [] }, { total: 0, query: { siglaTipo: 'PL', numero: '8', ano: '2025' } }),
    route(relatoriaUrl, pl8Relatoria, { query: { idProcesso: '8783695' } }),
  );

  // Default: omitted, no relatoria request
  const omitted = await runToolContract(getBillTool, {
    chamber: 'senado',
    id: '8441243',
    include_related: false,
  });
  expect(omitted.structuredContent).not.toHaveProperty('stages.0.rapporteurs');
  expect(omitted.structuredContent).not.toHaveProperty('stages.0.section_coverage.rapporteurs');
  expect(http.calls.some(({ request }) => request.url.includes('/processo/relatoria'))).toBe(false);

  // Ended rapporteur assignments (PL 2338/2023)
  const ended = await runToolContract(getBillTool, {
    chamber: 'senado',
    id: '8441243',
    include_related: false,
    include_rapporteurs: true,
  });
  success(
    ended,
    {
      found: true,
      sources: expect.arrayContaining([`${relatoriaUrl}?idProcesso=8441243`]),
      stages: [
        {
          id: '8441243',
          rapporteurs: [
            {
              id: '9438182',
              member_id: '3777',
              member_name: 'Eduardo Gomes',
              party: 'PL',
              state: 'TO',
              role: 'Relator',
              body_id: '2629',
              body_sigla: 'CTIA',
              start_date: '2023-08-23 14:32:18',
              end_date: '2024-12-05 12:22:35',
              termination_reason: 'Deliberação da matéria',
              current: false,
            },
            {
              id: '9862648',
              member_id: '3777',
              member_name: 'Eduardo Gomes',
              body_id: '1998',
              body_sigla: 'PLEN',
              body_name: 'Plenário do Senado Federal',
              start_date: '2024-12-09 23:28:51',
              end_date: '2024-12-10 21:04:44',
              termination_reason: 'Matéria deliberada no plenário',
              current: false,
            },
          ],
          section_coverage: { rapporteurs: { status: 'ok', total: 2 } },
        },
      ],
    },
    ['Eduardo Gomes', 'PLEN', 'CTIA', 'Matéria deliberada no plenário', 'Deliberação da matéria'],
  );

  // Active rapporteur assignment (PL 8/2025) omits null end_date and termination_reason
  const active = await runToolContract(getBillTool, {
    chamber: 'senado',
    id: '8783695',
    include_related: false,
    include_rapporteurs: true,
  });
  success(
    active,
    {
      found: true,
      stages: [
        {
          id: '8783695',
          rapporteurs: [
            {
              id: '10372528',
              member_id: '5982',
              member_name: 'Alessandro Vieira',
              party: 'MDB',
              state: 'SE',
              role: 'Relator',
              body_id: '834',
              body_sigla: 'CDH',
              start_date: '2026-11-27 12:08:00',
              current: true,
            },
          ],
          section_coverage: { rapporteurs: { status: 'ok', total: 1 } },
        },
      ],
    },
    ['Alessandro Vieira', 'CDH', '2026-11-27 12:08:00'],
  );
  expect(active.structuredContent).not.toHaveProperty('stages.0.rapporteurs.0.end_date');
  expect(active.structuredContent).not.toHaveProperty('stages.0.rapporteurs.0.termination_reason');
});

it.each([
  { label: 'empty array', status: 200, body: [], expectedStatus: 'ok', total: 0 },
  { label: 'HTTP 404', status: 404, body: {}, expectedStatus: 'unavailable', total: null },
  { label: 'HTTP 503', status: 503, body: {}, expectedStatus: 'unavailable', total: null },
  {
    label: 'malformed body',
    status: 200,
    body: { unexpected: true },
    expectedStatus: 'unavailable',
    total: null,
  },
  {
    label: 'mismatched idProcesso',
    status: 200,
    body: [{ ...pl8Relatoria[0], idProcesso: 9999999 }],
    expectedStatus: 'unavailable',
    total: null,
  },
])(
  'reports Senado rapporteurs coverage accurately for $label',
  async ({ status, body, expectedStatus, total }) => {
    upstream(
      route(`${s}/77001`, {
        id: 77001,
        identificacao: 'PL 77/2042',
        sigla: 'PL',
        numero: '77',
        ano: 2042,
      }),
      route(c, { dados: [] }, { total: 0, query: { siglaTipo: 'PL', numero: '77', ano: '2042' } }),
      route(`${s}/relatoria`, body, { status, retryAfter: '0', query: { idProcesso: '77001' } }),
    );
    const result = await runToolContract(getBillTool, {
      chamber: 'senado',
      id: '77001',
      include_related: false,
      include_rapporteurs: true,
    });
    success(
      result,
      {
        found: true,
        stages: [
          {
            id: '77001',
            section_coverage: { rapporteurs: { status: expectedStatus, total } },
          },
        ],
      },
      ['rapporteurs', expectedStatus],
    );
    if (expectedStatus === 'ok') {
      expect(result.structuredContent).toHaveProperty('stages.0.rapporteurs', []);
    } else {
      expect(result.structuredContent).not.toHaveProperty('stages.0.rapporteurs');
    }
  },
);

it('marks Câmara rapporteurs as not_published when include_rapporteurs is true', async () => {
  const http = upstream(
    route(`${c}/31`, { dados: deputyBill }),
    route(s, [], { query: { sigla: 'PL', numero: '7', ano: '2042' } }),
    route(`${c}/31/autores`, { dados: [] }),
    route(`${c}/31/tramitacoes`, { dados: [] }),
  );
  const result = await runToolContract(getBillTool, {
    chamber: 'camara',
    id: '31',
    include_related: false,
    include_rapporteurs: true,
  });
  success(
    result,
    {
      found: true,
      stages: [
        {
          id: '31',
          section_coverage: { rapporteurs: { status: 'not_published', total: null } },
        },
      ],
    },
    ['rapporteurs', 'not_published'],
  );
  expect(result.structuredContent).not.toHaveProperty('stages.0.rapporteurs');
  expect(http.calls.some(({ request }) => request.url.includes('/relatoria'))).toBe(false);
});

it('classifies a malformed bill payload as a non-retryable upstream_shape_error and still degrades in combined mode', async () => {
  upstream(
    route(c, { dados: [deputyBill] }, { total: 1, query: { ano: '2042' } }),
    route(s, { notAnArray: true }, { query: { ano: '2042' } }),
  );
  const single = await runToolContract(searchBillsTool, { chamber: 'senado', year: 2042 });
  expect(single).toMatchObject({
    isError: true,
    structuredContent: {
      error: {
        code: JsonRpcErrorCode.ServiceUnavailable,
        data: { reason: 'upstream_shape_error', retryable: false },
      },
    },
  });
  expect(wireText(single)).toContain('upstream_shape_error');

  const combined = await runToolContract(searchBillsTool, { year: 2042 });
  success(
    combined,
    {
      items: [{ chamber: 'camara', id: '31' }],
      coverage: [
        { chamber: 'camara', status: 'ok', total: 1 },
        { chamber: 'senado', status: 'unavailable', total: null },
      ],
    },
    ['Senado is temporarily unavailable', 'PL 7/2042'],
  );
});
