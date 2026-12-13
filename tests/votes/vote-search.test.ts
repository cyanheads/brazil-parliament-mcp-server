/** @fileoverview Vote search contracts through official HTTP fetch fixtures. */
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect, it } from 'vitest';
import { searchVotesTool } from '@/mcp-server/tools/definitions/search-votes.tool.js';
import {
  camara,
  route,
  senado,
  success,
  upstream,
  wireText,
} from '../members/contract-fixtures.js';
import capturedCamaraDay from './fixtures/camara-votacoes-2025-10-23-24.json' with { type: 'json' };
import capturedCommitteeVotes from './fixtures/senado-votacao-comissao-plp-68-2024.json' with {
  type: 'json',
};

const c = `${camara}/votacoes`;
const s = `${senado}/votacao`;
const billEndpoint = `${camara}/proposicoes`;
const bill = { id: 371, siglaTipo: 'PL', numero: 8, ano: 2042, ementa: 'Lei sintética' };

function deputyVote(id: string, date: string, body = 180) {
  return {
    id,
    data: date,
    idOrgao: body,
    siglaOrgao: body === 180 ? 'PLEN' : 'CT',
    aprovacao: null,
  };
}

it('keeps the procedurally voted proposition distinct from a scoped associated bill', async () => {
  const http = upstream(
    route(
      billEndpoint,
      { dados: [bill] },
      {
        total: 1,
        query: { siglaTipo: 'PL', numero: '8', ano: '2042' },
      },
    ),
    route(`${billEndpoint}/371`, { dados: bill }),
    route(`${billEndpoint}/371/votacoes`, {
      dados: [
        {
          ...deputyVote('392-1', '2042-02-07'),
          descricao: 'Adiado  por acordo\nRequerimento',
          proposicaoObjeto: { id: 392, siglaTipo: 'REQ', numero: 16, ano: 2042 },
        },
        deputyVote('371-3', '2042-02-06'),
        deputyVote('371-2', '2042-02-06', 300),
        deputyVote('371-1', '2042-02-04'),
      ],
    }),
  );
  const input = {
    chamber: 'camara' as const,
    bill: ' pl 0008 / 2042 ',
    body: 'plenary',
    start_date: '2042-02-05',
    end_date: '2042-02-07',
    limit: 1,
  };
  success(
    await runToolContract(searchVotesTool, input),
    {
      items: [
        {
          id: '392-1',
          result: null,
          description: 'Adiado  por acordo\nRequerimento',
          source_url: `${c}/392-1`,
          item_voted: { id: '392', identifier: 'REQ 16/2042', source_url: `${billEndpoint}/392` },
          associated_bill: {
            id: '371',
            identifier: 'PL 8/2042',
            source_url: `${billEndpoint}/371`,
          },
        },
      ],
      total: 2,
      offset: 0,
      next_offset: 1,
      coverage: [
        { chamber: 'camara', total: 2, applied_scope: { bill: 'PL 8/2042', body: '180' } },
      ],
    },
    [
      '392-1',
      'REQ 16/2042',
      'PL 8/2042',
      `${c}/392-1`,
      `${billEndpoint}/392`,
      'Adiado  por acordo\\nRequerimento',
    ],
  );
  expect(http.calls).toHaveLength(3);
  success(
    await runToolContract(searchVotesTool, { ...input, offset: 1 }),
    {
      items: [{ id: '371-3', item_voted: { id: '371' } }],
      total: 2,
      next_offset: null,
    },
    ['371-3', 'item_voted'],
  );
  success(
    await runToolContract(searchVotesTool, { ...input, offset: 8 }),
    {
      items: [],
      total: 2,
      offset: 8,
      next_offset: null,
    },
    ['[]', '"offset" ` ` 8'],
  );
});

it('counts and pages Câmara year segments newest first across the source page boundary', async () => {
  const recent = {
    dataInicio: '2042-01-01',
    dataFim: '2042-01-03',
    idOrgao: '180',
    itens: '100',
    ordenarPor: 'data',
    ordem: 'desc',
  };
  const previous = { ...recent, dataInicio: '2041-12-31', dataFim: '2042-01-01' };
  const http = upstream(
    route(
      c,
      {
        dados: Array.from({ length: 100 }, (_, i) => deputyVote(`421-${100 - i}`, '2042-01-02')),
        links: [{ rel: 'next', href: `${c}?pagina=2&itens=100` }],
      },
      { total: 101, query: { ...recent, pagina: '1' } },
    ),
    route(
      c,
      { dados: [deputyVote('420-1', '2042-01-01')] },
      { total: 101, query: { ...recent, pagina: '2' } },
    ),
    route(
      c,
      { dados: [deputyVote('419-1', '2041-12-31'), deputyVote('418-1', '2041-12-31')] },
      { total: 2, query: { ...previous, pagina: '1' } },
    ),
  );
  const result = await runToolContract(searchVotesTool, {
    chamber: 'camara',
    body: '000180',
    start_date: '2041-12-31',
    end_date: '2042-01-02',
    limit: 3,
    offset: 99,
  });
  success(
    result,
    {
      items: [
        { id: '421-1', date: '2042-01-02' },
        { id: '420-1', date: '2042-01-01' },
        { id: '419-1', date: '2041-12-31' },
      ],
      total: 103,
      next_offset: 102,
      sources: [c],
      coverage: [{ chamber: 'camara', status: 'ok', total: 103 }],
    },
    ['421-1', '420-1', '419-1', '"next_offset" ` ` 102', '2041-12-31'],
  );
  expect(http.calls).toHaveLength(3);
});

it('filters to documented participation for the senator, including secret attendance', async () => {
  function row(vote: number, code: string, secret = 'N', memberId = 8) {
    return {
      codigoSessao: 61,
      codigoSessaoVotacao: vote,
      dataSessao: '2042-04-02',
      votacaoSecreta: secret,
      votos: [
        {
          codigoParlamentar: memberId,
          nomeParlamentar: 'Senadora sintética',
          siglaVotoParlamentar: code,
        },
      ],
    };
  }
  const http = upstream(
    route(
      s,
      [
        row(5, 'Sim'),
        row(8, 'AP'),
        row(9, 'Presidente'),
        row(10, ' vOtou ', 'S'),
        row(12, 'Sim', 'N', 9),
        row(14, 'Unrecognized'),
        row(15, 'P-NRV'),
        row(16, 'MIS', 'S'),
        row(17, 'P-OD'),
        row(18, 'REP'),
        row(19, 'MERC'),
        row(20, 'NA'),
        row(21, 'NA', 'S'),
      ],
      { query: { codigoParlamentar: '8', dataInicio: '2042-04-01', dataFim: '2042-04-03' } },
    ),
  );
  const result = await runToolContract(searchVotesTool, {
    senator_id: '0008',
    start_date: '2042-04-01',
    end_date: '2042-04-03',
    limit: 1,
  });
  success(
    result,
    {
      items: [{ id: '61/10', secret: true }],
      total: 2,
      next_offset: 1,
      coverage: [
        { chamber: 'camara', status: 'unsupported_filter', total: null },
        { chamber: 'senado', status: 'ok', total: 2, applied_scope: { senator_id: '8' } },
      ],
    },
    ['61/10', '"secret" ` ` true', 'unsupported_filter', 'senator_id'],
  );
  expect(http.calls).toHaveLength(1);
});

it('caps an empty bill result and gives the bill-history recovery on both surfaces', async () => {
  upstream(
    route(billEndpoint, { dados: [bill] }, { total: 1 }),
    route(`${billEndpoint}/371`, { dados: bill }),
    route(`${billEndpoint}/371/votacoes`, { dados: [] }),
  );
  success(
    await runToolContract(searchVotesTool, { chamber: 'camara', bill: 'PL 8/2042', limit: 105 }),
    {
      items: [],
      total: 0,
      limit: 100,
      next_offset: null,
      notice: expect.stringContaining('Symbolic approvals can leave no roll call'),
    },
    ['capped at 100', 'Symbolic approvals can leave no roll call', 'brparl_get_bill'],
  );
});

it('points an empty dated search at the committee lookup on both surfaces', async () => {
  upstream(route(c, { dados: [] }, { total: 0 }));
  success(
    await runToolContract(searchVotesTool, {
      chamber: 'camara',
      start_date: '2042-01-01',
      end_date: '2042-01-02',
    }),
    {
      items: [],
      total: 0,
      notice:
        'Widen the dates or find a body ID with brparl_list_reference using topic=committees and a query such as CCJC.',
    },
    [
      'Widen the dates or find a body ID with brparl_list_reference using topic=committees and a query such as CCJC.',
    ],
  );
});

it('points body callers at the committee query lookup', () => {
  const body = searchVotesTool.input.shape.body.description;
  expect(body).toContain('brparl_list_reference');
  expect(body).toContain('topic=committees');
  expect(body).toContain('query such as CCJC');
});

const window = { chamber: 'both', start_date: '2042-01-01', end_date: '2042-01-02' } as const;
const senateRow = {
  codigoSessao: 61,
  codigoSessaoVotacao: 5,
  dataSessao: '2042-01-02',
  votacaoSecreta: 'N',
  votos: [],
};

it.each([
  {
    down: 'senado',
    routes: () => [
      route(c, { dados: [deputyVote('421-1', '2042-01-02')] }, { total: 1 }),
      route(s, {}, { status: 503, retryAfter: '0' }),
    ],
    expected: {
      items: [{ id: '421-1' }],
      coverage: [
        { chamber: 'camara', status: 'ok', total: 1 },
        { chamber: 'senado', status: 'unavailable', total: null },
      ],
    },
    notice: 'Senado is temporarily unavailable. Coverage identifies the available results.',
  },
  {
    down: 'camara',
    routes: () => [route(c, {}, { status: 503, retryAfter: '0' }), route(s, [senateRow])],
    expected: {
      items: [{ id: '61/5' }],
      offset_basis: 'senado',
      coverage: [
        { chamber: 'camara', status: 'unavailable', total: null },
        { chamber: 'senado', status: 'ok', total: 1 },
      ],
    },
    notice: 'Câmara is temporarily unavailable. Coverage identifies the available results.',
  },
])('names the unavailable chamber when $down fails', async ({ routes, expected, notice }) => {
  upstream(...routes());
  success(
    await runToolContract(searchVotesTool, window),
    { ...expected, total: null, next_offset: null, notice },
    [notice, 'unavailable'],
  );
});

it('renders ambiguous bill candidates alongside the recovery instructions', async () => {
  const http = upstream(
    route(
      `${senado}/processo`,
      [
        { id: 981, identificacao: 'PL 42/2042', ementa: 'Item A' },
        { id: 982, identificacao: 'PL 42/2042', ementa: 'Item B' },
      ],
      { query: { sigla: 'PL', numero: '42', ano: '2042' } },
    ),
  );
  const result = await runToolContract(searchVotesTool, { chamber: 'senado', bill: 'PL 42/2042' });
  expect(result).toMatchObject({
    isError: true,
    structuredContent: {
      error: {
        data: {
          reason: 'ambiguous_bill',
          candidates: [
            { chamber: 'senado', id: '981', identifier: 'PL 42/2042' },
            { chamber: 'senado', id: '982', identifier: 'PL 42/2042' },
          ],
        },
      },
    },
  });
  for (const token of ['brparl_search_bills', 'brparl_get_bill', '981', '982'])
    expect(wireText(result)).toContain(token);
  expect(http.calls).toHaveLength(1);
});

it.each([
  [{ start_date: '2042-02-28' }, 'start_date and end_date together'],
  [{ start_date: '2042-02-29', end_date: '2042-03-01' }, 'real YYYY-MM-DD calendar days'],
  [
    { chamber: 'senado', start_date: '2041-12-31', end_date: '2043-01-01' },
    'at most one calendar year',
  ],
  [{ chamber: 'camara', senator_id: '9' }, 'incompatible filter'],
] as const)(
  'rejects the invalid vote scope %j before contacting a source',
  async (input, message) => {
    const http = upstream();
    const result = await runToolContract(searchVotesTool, input);
    expect(result).toMatchObject({
      isError: true,
      structuredContent: { error: { message: expect.stringContaining(message) } },
    });
    expect(wireText(result)).toContain(message);
    expect(http.calls).toHaveLength(0);
  },
);

it('keeps the existing vote filter recovery when Câmara is selected with a senator', async () => {
  const http = upstream();
  const hint =
    'Use Câmara with a numeric body or Senado with senator_id, and remove the incompatible filter.';
  const result = await runToolContract(searchVotesTool, { chamber: 'camara', senator_id: '5012' });
  expect(result.structuredContent).toMatchObject({
    error: { code: -32007, data: { reason: 'filter_unsupported_for_chamber', recovery: { hint } } },
  });
  expect(wireText(result)).toContain(hint);
  expect(http.calls).toHaveLength(0);
});

it('advertises how to page a vote roll from the search result', () => {
  expect(searchVotesTool.description).toContain('leadership orientations');
  expect(searchVotesTool.description).toContain('next_offset as offset with the same filters');
  expect(searchVotesTool.description).not.toContain('full published roll');
});

it.each([{ chamber: 'senado' }, { senator_id: '5012' }] as const)(
  'publishes selector-specific recovery before any fetch for %j',
  async (input) => {
    const http = upstream();
    const hint = 'Use Câmara scope and omit senator_id when passing a camara: bill selector.';
    const result = await runToolContract(searchVotesTool, { ...input, bill: 'camara:2487262' });
    expect(result).toMatchObject({
      isError: true,
      structuredContent: {
        error: {
          code: -32007,
          message: 'Use Câmara scope without senator_id for a camara: bill selector.',
          data: { reason: 'filter_unsupported_for_chamber', recovery: { hint } },
        },
      },
    });
    expect(wireText(result)).toContain(hint);
    expect(http.calls).toHaveLength(0);
  },
);

it('rejects a malformed senator ID in the schema', async () => {
  const http = upstream();
  const result = await runToolContract(searchVotesTool, { senator_id: 'abc' });
  expect(result.structuredContent).toMatchObject({
    error: { code: -32602, data: { reason: 'invalid_arguments' } },
  });
  expect(http.calls).toHaveLength(0);
});

it('queries Câmara through the next calendar day and skips leading next-day rows without refetching page 1', async () => {
  const query = {
    dataInicio: '2025-10-23',
    dataFim: '2025-10-24',
    itens: '100',
    ordenarPor: 'data',
    ordem: 'desc',
    pagina: '1',
  };
  const http = upstream(
    route(c, capturedCamaraDay, { total: capturedCamaraDay.dados.length, query }),
  );
  const first = await runToolContract(searchVotesTool, {
    chamber: 'camara',
    start_date: '2025-10-23',
    end_date: '2025-10-23',
    limit: 2,
  });
  success(
    first,
    {
      total: 5,
      next_offset: 2,
      items: [
        { id: '2574550-2', date: '2025-10-23' },
        { id: '2574551-2', date: '2025-10-23' },
      ],
      coverage: [
        {
          chamber: 'camara',
          status: 'ok',
          total: 5,
          applied_scope: { start_date: '2025-10-23', end_date: '2025-10-23' },
        },
      ],
    },
    ['2574550-2', '2574551-2', '"total" ` ` 5'],
  );
  expect(wireText(first)).not.toContain('2025-10-24');
  expect(http.calls).toHaveLength(1);

  const second = await runToolContract(searchVotesTool, {
    chamber: 'camara',
    start_date: '2025-10-23',
    end_date: '2025-10-23',
    limit: 2,
    offset: 3,
  });
  success(
    second,
    {
      total: 5,
      next_offset: null,
      items: [
        { id: '2462204-49', date: '2025-10-23' },
        { id: '2462204-52', date: '2025-10-23' },
      ],
    },
    ['2462204-49', '2462204-52', '"next_offset" ` ` null'],
  );
});

it('skips an entire first page of next-day Câmara rows without refetching loaded pages', async () => {
  const query = {
    dataInicio: '2042-01-02',
    dataFim: '2042-01-03',
    itens: '100',
    ordenarPor: 'data',
    ordem: 'desc',
  };
  const http = upstream(
    route(
      c,
      {
        dados: Array.from({ length: 100 }, (_, i) => deputyVote(`900-${i + 1}`, '2042-01-03')),
        links: [{ rel: 'next', href: `${c}?pagina=2&itens=100` }],
      },
      { total: 103, query: { ...query, pagina: '1' } },
    ),
    route(
      c,
      {
        dados: [
          deputyVote('900-101', '2042-01-03'),
          deputyVote('800-2', '2042-01-02'),
          deputyVote('800-1', '2042-01-02'),
        ],
      },
      { total: 103, query: { ...query, pagina: '2' } },
    ),
  );
  const result = await runToolContract(searchVotesTool, {
    chamber: 'camara',
    start_date: '2042-01-02',
    end_date: '2042-01-02',
  });
  success(
    result,
    {
      total: 2,
      next_offset: null,
      items: [
        { id: '800-2', date: '2042-01-02' },
        { id: '800-1', date: '2042-01-02' },
      ],
    },
    ['800-2', '800-1', '"total" ` ` 2'],
  );
  expect(wireText(result)).not.toContain('2042-01-03');
  expect(http.calls).toHaveLength(2);
});

it('splits long intra-year Câmara windows so adding nextDay stays within the 3-month ceiling', async () => {
  const base = { itens: '100', ordenarPor: 'data', ordem: 'desc', pagina: '1' };
  const http = upstream(
    route(
      c,
      { dados: [deputyVote('500-2', '2025-04-30')] },
      { total: 1, query: { ...base, dataInicio: '2025-02-01', dataFim: '2025-05-01' } },
    ),
    route(
      c,
      { dados: [deputyVote('500-1', '2025-01-15')] },
      { total: 1, query: { ...base, dataInicio: '2025-01-01', dataFim: '2025-02-01' } },
    ),
  );
  success(
    await runToolContract(searchVotesTool, {
      chamber: 'camara',
      start_date: '2025-01-01',
      end_date: '2025-04-30',
    }),
    {
      total: 2,
      items: [
        { id: '500-2', date: '2025-04-30' },
        { id: '500-1', date: '2025-01-15' },
      ],
    },
    ['500-2', '500-1', '"total" ` ` 2'],
  );
  expect(http.calls).toHaveLength(2);
});

it('filters captured Senado committee votes by bill, committee abbreviation, and senator without resolving the bill', async () => {
  const otherCommittee = {
    ...capturedCommitteeVotes.VotacoesComissao.Votacoes.Votacao[0],
    CodigoVotacao: '38099',
    SiglaColegiado: 'CAE',
    NomeColegiado: 'Comissão de Assuntos Econômicos',
  };
  const payload = {
    VotacoesComissao: {
      ...capturedCommitteeVotes.VotacoesComissao,
      Votacoes: {
        Votacao: [...capturedCommitteeVotes.VotacoesComissao.Votacoes.Votacao, otherCommittee],
      },
    },
  };
  const materiaUrl = `${senado}/votacaoComissao/materia/PLP/68/2024`;
  const http = upstream(route(materiaUrl, payload, { query: { comissao: 'CCJ' } }));

  const result = await runToolContract(searchVotesTool, {
    bill: 'PLP 68/2024',
    body: ' ccj ',
    limit: 2,
  });
  success(
    result,
    {
      total: 5,
      next_offset: 2,
      items: [
        {
          chamber: 'senado',
          id: '13252-38042',
          date: '2024-12-11',
          body: { id: '34', sigla: 'CCJ' },
          associated_bill: { identifier: 'PLP 68/2024' },
          upstream_totals: { yes: 4, no: 19, abstain: 2 },
        },
        {
          chamber: 'senado',
          id: '13252-38040',
          date: '2024-12-11',
          body: { id: '34', sigla: 'CCJ' },
        },
      ],
      coverage: [
        { chamber: 'camara', status: 'unsupported_filter', total: null },
        {
          chamber: 'senado',
          status: 'ok',
          total: 5,
          applied_scope: { body: 'CCJ', bill: 'PLP 68/2024' },
        },
      ],
      sources: [materiaUrl],
    },
    ['13252-38042', '13252-38040', 'CCJ', 'PLP 68/2024', 'unsupported_filter'],
  );
  expect(wireText(result)).not.toContain('38099');
  expect(http.calls).toHaveLength(1);

  const bySenator = await runToolContract(searchVotesTool, {
    chamber: 'senado',
    bill: 'PLP 68/2024',
    body: 'CCJ',
    senator_id: '5953',
  });
  success(bySenator, { total: 5 }, ['13252-38031', '"total" ` ` 5']);

  const nonParticipant = await runToolContract(searchVotesTool, {
    chamber: 'senado',
    bill: 'PLP 68/2024',
    body: 'CCJ',
    senator_id: '99999',
  });
  success(nonParticipant, { total: 0, items: [] }, ['"total" ` ` 0']);
});

it('queries date-scoped Senado committee votes via /votacaoComissao/comissao/{sigla}', async () => {
  const comissaoUrl = `${senado}/votacaoComissao/comissao/CCJ`;
  const http = upstream(
    route(comissaoUrl, capturedCommitteeVotes, {
      query: { dataInicio: '20241201', dataFim: '20241231' },
    }),
  );
  success(
    await runToolContract(searchVotesTool, {
      chamber: 'senado',
      body: 'CCJ',
      start_date: '2024-12-01',
      end_date: '2024-12-31',
      limit: 1,
    }),
    {
      total: 5,
      next_offset: 1,
      items: [{ id: '13252-38042', body: { sigla: 'CCJ' } }],
      coverage: [
        {
          chamber: 'senado',
          status: 'ok',
          total: 5,
          applied_scope: { body: 'CCJ', start_date: '2024-12-01', end_date: '2024-12-31' },
        },
      ],
      sources: [comissaoUrl],
    },
    ['13252-38042', comissaoUrl],
  );
  expect(http.calls).toHaveLength(1);
});

it('treats Senado committee envelope without Votacoes key as an empty result', async () => {
  const comissaoUrl = `${senado}/votacaoComissao/comissao/CCJ`;
  upstream(
    route(comissaoUrl, {
      VotacoesComissao: {
        Metadados: { VersaoServico: '1', DataVersaoServico: '2019-04-17' },
      },
    }),
  );
  success(
    await runToolContract(searchVotesTool, {
      chamber: 'senado',
      body: 'CCJ',
      start_date: '2024-01-01',
      end_date: '2024-01-02',
    }),
    { total: 0, items: [] },
    ['"total" ` ` 0'],
  );
});

it.each([
  [{ chamber: 'senado', body: 'CCJ' }, 'scope_required'],
  [{ chamber: 'senado', body: 'CCJ', senator_id: '5953' }, 'scope_required'],
  [
    { chamber: 'senado', body: 'CCJ', start_date: '2024-01-01', end_date: '2025-01-02' },
    'date_window_exceeded',
  ],
  [
    {
      chamber: 'senado',
      body: 'CCJ',
      senator_id: '5953',
      start_date: '2024-01-01',
      end_date: '2025-01-02',
    },
    'date_window_exceeded',
  ],
  [
    { chamber: 'camara', body: 'CCJ', start_date: '2024-12-01', end_date: '2024-12-31' },
    'filter_unsupported_for_chamber',
  ],
  [{ bill: 'camara:802', body: 'CCJ' }, 'filter_unsupported_for_chamber'],
] as const)(
  'rejects invalid committee vote scope %j with %s before any fetch',
  async (input, reason) => {
    const http = upstream();
    const result = await runToolContract(searchVotesTool, input);
    expect(result).toMatchObject({
      isError: true,
      structuredContent: { error: { code: -32007, data: { reason } } },
    });
    expect(wireText(result)).toContain(reason);
    expect(http.calls).toHaveLength(0);
  },
);
