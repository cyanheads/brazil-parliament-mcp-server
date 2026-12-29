/** @fileoverview Vote search contracts through official HTTP fetch fixtures. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect, it } from 'vitest';
import { searchVotesTool } from '@/mcp-server/tools/definitions/search-votes.tool.js';
import { searchVotes } from '@/services/votes/search-votes.js';
import {
  camara,
  route,
  senado,
  success,
  upstream,
  wireText,
} from '../members/contract-fixtures.js';
import capturedCamaraDay from './fixtures/camara-votacoes-2025-10-23-24.json' with { type: 'json' };
import capturedColegiados from './fixtures/senado-colegiados.json' with { type: 'json' };
import capturedCpiPandemia from './fixtures/senado-votacao-comissao-cpipandemia-2021.json' with {
  type: 'json',
};
import capturedPlc38CommitteeVotes from './fixtures/senado-votacao-comissao-plc-38-2017.json' with {
  type: 'json',
};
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
    dataHoraRegistro: `${date}T12:00:00`,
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
    ordenarPor: 'dataHoraRegistro',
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
  const notice =
    'Widen the dates or look up a Câmara numeric code (such as CCJC) or Senado details.sigla (such as CCJ) with brparl_list_reference using topic=committees.';
  upstream(route(c, { dados: [] }, { total: 0 }), route(s, []));
  success(
    await runToolContract(searchVotesTool, {
      chamber: 'camara',
      start_date: '2042-01-01',
      end_date: '2042-01-02',
    }),
    { items: [], total: 0, notice },
    [notice],
  );
  success(
    await runToolContract(searchVotesTool, {
      chamber: 'senado',
      start_date: '2042-01-01',
      end_date: '2042-01-02',
    }),
    { items: [], total: 0, notice },
    [notice],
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

it.each([
  { chamber: 'senado' },
  { senator_id: '5012' },
  { body: 'CCJ' },
  { body: 'committees' },
] as const)('publishes selector-specific recovery before any fetch for %j', async (input) => {
  const http = upstream();
  const hint =
    'Use Câmara scope and omit senator_id and Senado committee body filters when passing a camara: bill selector.';
  const result = await runToolContract(searchVotesTool, { ...input, bill: 'camara:2487262' });
  expect(result).toMatchObject({
    isError: true,
    structuredContent: {
      error: {
        code: -32007,
        message:
          'Use Câmara scope without senator_id or Senado committee body filters for a camara: bill selector.',
        data: { reason: 'filter_unsupported_for_chamber', recovery: { hint } },
      },
    },
  });
  expect(wireText(result)).toContain(hint);
  expect(http.calls).toHaveLength(0);
});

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
    ordenarPor: 'dataHoraRegistro',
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
        { id: '2574552-2', date: '2025-10-23' },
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
    ['2574552-2', '2574551-2', '"total" ` ` 5'],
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
        { id: '2462204-52', date: '2025-10-23' },
        { id: '2462204-49', date: '2025-10-23' },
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
    ordenarPor: 'dataHoraRegistro',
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
          { ...deputyVote('900-101', '2042-01-03'), dataHoraRegistro: '2042-01-03T11:00:00' },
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
  const base = { itens: '100', ordenarPor: 'dataHoraRegistro', ordem: 'desc', pagina: '1' };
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
  const http = upstream({
    method: 'GET',
    match: (request) => {
      const actual = new URL(request.url);
      return actual.origin + actual.pathname === materiaUrl && !actual.searchParams.has('comissao');
    },
    respond: Response.json(payload, { headers: { 'cache-control': 'no-store' } }),
  });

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

const colegiadosUrl = `${senado}/comissao/lista/colegiados`;
const emptyCommitteeEnvelope = {
  VotacoesComissao: {
    Metadados: { VersaoServico: '1', DataVersaoServico: '2019-04-17' },
  },
};

it('treats Senado committee envelope without Votacoes key as an empty result', async () => {
  const comissaoUrl = `${senado}/votacaoComissao/comissao/CCJ`;
  const http = upstream(
    route(comissaoUrl, emptyCommitteeEnvelope),
    route(colegiadosUrl, capturedColegiados),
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
  expect(http.calls).toHaveLength(2);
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
    'body_format',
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

it('characterizes extinct Senado committees with votes and exact camara:<id> misses', async () => {
  const cpiUrl = `${senado}/votacaoComissao/comissao/CPIPANDEMIA`;
  const http = upstream(
    route(cpiUrl, capturedCpiPandemia, {
      query: { dataInicio: '20210601', dataFim: '20210831' },
    }),
    route(`${billEndpoint}/802`, {}, { status: 404 }),
  );
  success(
    await runToolContract(searchVotesTool, {
      chamber: 'senado',
      body: 'CPIPANDEMIA',
      start_date: '2021-06-01',
      end_date: '2021-08-31',
    }),
    {
      total: 3,
      items: [
        { id: '10157-32479', date: '2021-08-19', body: { id: '2441', sigla: 'CPIPANDEMIA' } },
        { id: '10042-32261', date: '2021-06-16', body: { id: '2441', sigla: 'CPIPANDEMIA' } },
        { id: '10032-32260', date: '2021-06-10', body: { id: '2441', sigla: 'CPIPANDEMIA' } },
      ],
    },
    ['10157-32479', 'CPIPANDEMIA'],
  );
  expect(http.calls).toHaveLength(1);

  success(
    await runToolContract(searchVotesTool, {
      chamber: 'senado',
      body: 'CPIPANDEMIA',
      start_date: '2021-06-01',
      end_date: '2021-08-31',
      senator_id: '99999',
    }),
    { total: 0, items: [] },
    ['"total" ` ` 0'],
  );
  expect(http.calls).toHaveLength(2);

  success(
    await runToolContract(searchVotesTool, { bill: 'camara:802' }),
    {
      total: 0,
      items: [],
      notice:
        'Câmara did not return a proposition for this exact ID. Check the identifier in brparl_search_bills.',
    },
    [
      'Câmara did not return a proposition for this exact ID. Check the identifier in brparl_search_bills.',
    ],
  );
  expect(http.calls).toHaveLength(3);
  expect(capturedColegiados.ListaColegiados.Colegiados.Colegiado.length).toBeGreaterThan(200);
  expect(capturedPlc38CommitteeVotes.VotacoesComissao.Votacoes.Votacao).toHaveLength(10);
});

it.each([
  { chamber: 'camara', body: 'CCJC', start_date: '2025-10-01', end_date: '2025-10-31' },
  { chamber: 'camara', body: 'invalid' },
  { chamber: 'camara', body: 'PLEN', start_date: '2025-10-01', end_date: '2025-10-31' },
  { chamber: 'senado', body: 'PLEN', start_date: '2025-10-01', end_date: '2025-10-31' },
  { chamber: 'both', body: 'plen', start_date: '2025-10-01', end_date: '2025-10-31' },
  { bill: 'camara:802', body: 'PLEN' },
] as const)('rejects %j upfront with body_format and zero upstream requests', async (input) => {
  const http = upstream();
  const result = await runToolContract(searchVotesTool, input);
  expect(result).toMatchObject({
    isError: true,
    structuredContent: {
      error: {
        code: JsonRpcErrorCode.ValidationError,
        data: {
          reason: 'body_format',
          recovery: {
            hint: expect.stringMatching(/CCJC.*details\.sigla.*CCJ/s),
          },
        },
      },
    },
  });
  const text = wireText(result);
  expect(text).toContain('body_format');
  expect(text).toContain('CCJC');
  expect(text).toContain('details.sigla');
  expect(text).toContain('CCJ');
  if (input.body.toLowerCase() === 'plen') expect(text).toContain('plenary');
  expect(http.calls).toHaveLength(0);
});

it.each([
  {
    label: '503 service unavailable',
    colegiados: () => route(colegiadosUrl, {}, { status: 503, retryAfter: '0' }),
    expectedCode: JsonRpcErrorCode.ServiceUnavailable,
  },
  {
    label: '429 rate limited',
    colegiados: () => route(colegiadosUrl, {}, { status: 429, retryAfter: '0' }),
    expectedCode: JsonRpcErrorCode.RateLimited,
  },
  {
    label: 'malformed shape error',
    colegiados: () => route(colegiadosUrl, { unexpected: true }),
    expectedCode: JsonRpcErrorCode.ServiceUnavailable,
  },
] as const)(
  'propagates $label from /comissao/lista/colegiados instead of misreporting body_format',
  async ({ colegiados, expectedCode }) => {
    upstream(
      route(`${senado}/votacaoComissao/comissao/CCJC`, emptyCommitteeEnvelope, {
        query: { dataInicio: '20251001', dataFim: '20251031' },
      }),
      colegiados(),
    );
    const result = await runToolContract(searchVotesTool, {
      chamber: 'senado',
      body: 'CCJC',
      start_date: '2025-10-01',
      end_date: '2025-10-31',
    });
    expect(result).toMatchObject({
      isError: true,
      structuredContent: { error: { code: expectedCode } },
    });
    expect(wireText(result)).not.toContain('body_format');
  },
);

it('propagates caller abort during 0-row committee validation instead of body_format', async () => {
  const abort = new AbortController();
  upstream(
    route(`${senado}/votacaoComissao/comissao/CCJC`, emptyCommitteeEnvelope, {
      query: { dataInicio: '20251001', dataFim: '20251031' },
    }),
    {
      method: 'GET',
      match: (request) => {
        const actual = new URL(request.url);
        return actual.origin + actual.pathname === colegiadosUrl;
      },
      respond: () => {
        abort.abort(new DOMException('Caller cancelled', 'AbortError'));
        return Promise.reject(abort.signal.reason);
      },
    },
  );
  const ctx = createMockContext({ signal: abort.signal });
  await expect(
    searchVotes(ctx, {
      chamber: 'senado',
      body: 'CCJC',
      start_date: '2025-10-01',
      end_date: '2025-10-31',
      offset: 0,
    }),
  ).rejects.toMatchObject({ name: 'AbortError' });
});

it.each([
  [{ chamber: 'senado', body: 'committees' }, 'scope_required', 'bill'],
  [
    { chamber: 'senado', body: 'committees', start_date: '2024-01-01', end_date: '2024-06-01' },
    'scope_required',
    'bill',
  ],
  [
    { chamber: 'senado', body: 'committees', start_date: '2020-01-01', end_date: '2025-01-01' },
    'scope_required',
    'bill',
  ],
  [
    { chamber: 'camara', bill: 'PLC 38/2017', body: 'committees' },
    'filter_unsupported_for_chamber',
    'chamber=senado',
  ],
  [{ bill: 'camara:802', body: 'committees' }, 'filter_unsupported_for_chamber', 'camara:'],
] as const)(
  'rejects invalid body=committees scope %j with %s before any fetch',
  async (input, reason, token) => {
    const http = upstream();
    const result = await runToolContract(searchVotesTool, input);
    expect(result).toMatchObject({
      isError: true,
      structuredContent: { error: { code: JsonRpcErrorCode.ValidationError, data: { reason } } },
    });
    expect(wireText(result)).toContain(reason);
    expect(wireText(result)).toContain(token);
    expect(http.calls).toHaveLength(0);
  },
);

const capturedPl6787Camara = {
  id: 2122076,
  uri: 'https://dadosabertos.camara.leg.br/api/v2/proposicoes/2122076',
  siglaTipo: 'PL',
  codTipo: 139,
  numero: 6787,
  ano: 2016,
  ementa: 'Altera a Consolidação das Leis do Trabalho (CLT).',
  dataApresentacao: '2016-12-23T16:38',
};
const capturedPlc38SenadoRow = {
  id: 5252519,
  codigoMateria: 129049,
  identificacao: 'PLC 38/2017',
  ementa: 'Altera a Consolidação das Leis do Trabalho (CLT).',
  dataApresentacao: '2017-04-28',
  tramitando: 'Não',
};
const capturedPlc38SenadoDetail = {
  id: 5252519,
  codigoMateria: 129049,
  identificacao: 'PLC 38/2017',
  sigla: 'PLC',
  numero: '38',
  ano: 2017,
  conteudo: { ementa: 'Altera a Consolidação das Leis do Trabalho (CLT).' },
  documento: { dataApresentacao: '2017-04-28' },
};

it('emits chamber-specific missing-bill notices across both, single-chamber, mixed, and unavailable cases', async () => {
  // Both chambers with PL 6787/2016: Câmara returns rows, Senado not_found_under_known_numbers
  upstream(
    route(
      billEndpoint,
      { dados: [capturedPl6787Camara] },
      { total: 1, query: { siglaTipo: 'PL', numero: '6787', ano: '2016' } },
    ),
    route(`${billEndpoint}/2122076`, { dados: capturedPl6787Camara }),
    route(`${billEndpoint}/2122076/votacoes`, {
      dados: [deputyVote('2122076-2', '2017-04-26'), deputyVote('2122076-1', '2017-04-26')],
    }),
    route(`${senado}/processo`, [], { query: { sigla: 'PL', numero: '6787', ano: '2016' } }),
  );
  const bothWithCamaraHits = await runToolContract(searchVotesTool, { bill: 'PL 6787/2016' });
  const bothHitText = success(
    bothWithCamaraHits,
    {
      total: 2,
      items: [{ id: '2122076-2' }, { id: '2122076-1' }],
      coverage: [
        { chamber: 'camara', status: 'ok', total: 2 },
        { chamber: 'senado', status: 'ok', total: 0 },
      ],
      notice: expect.stringMatching(/Senado.*PL 6787\/2016.*brparl_search_bills/),
    },
    ['Senado', 'PL 6787/2016', 'brparl_search_bills'],
  );
  expect(bothHitText).not.toContain('Symbolic approvals');

  // Senado plenary with PL 6787/2016: Senado missing-bill notice, no symbolic-approval notice
  upstream(
    route(`${senado}/processo`, [], { query: { sigla: 'PL', numero: '6787', ano: '2016' } }),
  );
  const senadoMiss = await runToolContract(searchVotesTool, {
    chamber: 'senado',
    bill: 'PL 6787/2016',
  });
  const senadoMissText = success(
    senadoMiss,
    {
      total: 0,
      items: [],
      notice: expect.stringMatching(/Senado.*PL 6787\/2016.*brparl_search_bills/),
    },
    ['Senado', 'PL 6787/2016', 'brparl_search_bills'],
  );
  expect(senadoMissText).not.toContain('Symbolic approvals');

  // Câmara with PLC 38/2017: Câmara missing-bill notice, no symbolic-approval notice
  upstream(
    route(
      billEndpoint,
      { dados: [] },
      { total: 0, query: { siglaTipo: 'PLC', numero: '38', ano: '2017' } },
    ),
  );
  const camaraMiss = await runToolContract(searchVotesTool, {
    chamber: 'camara',
    bill: 'PLC 38/2017',
  });
  const camaraMissText = success(
    camaraMiss,
    {
      total: 0,
      items: [],
      notice: expect.stringMatching(/Câmara.*PLC 38\/2017.*brparl_search_bills/),
    },
    ['Câmara', 'PLC 38/2017', 'brparl_search_bills'],
  );
  expect(camaraMissText).not.toContain('Symbolic approvals');

  // Mixed both: Câmara resolves with 0 roll calls, Senado not_found_under_known_numbers -> distinguishes both
  upstream(
    route(
      billEndpoint,
      { dados: [capturedPl6787Camara] },
      { total: 1, query: { siglaTipo: 'PL', numero: '6787', ano: '2016' } },
    ),
    route(`${billEndpoint}/2122076`, { dados: capturedPl6787Camara }),
    route(`${billEndpoint}/2122076/votacoes`, { dados: [] }),
    route(`${senado}/processo`, [], { query: { sigla: 'PL', numero: '6787', ano: '2016' } }),
  );
  const mixedResolvedEmpty = await runToolContract(searchVotesTool, { bill: 'PL 6787/2016' });
  success(
    mixedResolvedEmpty,
    {
      total: 0,
      items: [],
      notice: expect.stringMatching(
        /Senado.*PL 6787\/2016.*brparl_search_bills.*Câmara.*brparl_get_bill/,
      ),
    },
    ['Senado', 'PL 6787/2016', 'brparl_search_bills', 'Câmara', 'brparl_get_bill'],
  );

  // Both not found -> names both chambers, omits symbolic-approval notice
  upstream(
    route(
      billEndpoint,
      { dados: [] },
      { total: 0, query: { siglaTipo: 'PL', numero: '999999', ano: '2042' } },
    ),
    route(`${senado}/processo`, [], { query: { sigla: 'PL', numero: '999999', ano: '2042' } }),
  );
  const bothMiss = await runToolContract(searchVotesTool, { bill: 'PL 999999/2042' });
  const bothMissText = success(
    bothMiss,
    {
      total: 0,
      items: [],
      notice: expect.stringMatching(/Câmara and Senado.*PL 999999\/2042.*brparl_search_bills/),
    },
    ['Câmara and Senado', 'PL 999999/2042', 'brparl_search_bills'],
  );
  expect(bothMissText).not.toContain('Symbolic approvals');

  // Câmara unavailable (503) + Senado not_found -> total: null, both notices present
  upstream(
    route(billEndpoint, {}, { status: 503, retryAfter: '0' }),
    route(`${senado}/processo`, [], { query: { sigla: 'PL', numero: '6787', ano: '2016' } }),
  );
  const partialUnavailable = await runToolContract(searchVotesTool, { bill: 'PL 6787/2016' });
  success(
    partialUnavailable,
    {
      total: null,
      notice: expect.stringMatching(/Senado.*PL 6787\/2016.*Câmara is temporarily unavailable/),
    },
    ['Senado', 'PL 6787/2016', 'Câmara is temporarily unavailable'],
  );
});

it('runs lazy 0-raw-row resolveBill on Senado committee searches after committee validation and skips it when raw rows exist', async () => {
  const pl6787CommitteeUrl = `${senado}/votacaoComissao/materia/PL/6787/2016`;
  const plc38CommitteeUrl = `${senado}/votacaoComissao/materia/PLC/38/2017`;
  const plp68CommitteeUrl = `${senado}/votacaoComissao/materia/PLP/68/2024`;
  const processoUrl = `${senado}/processo`;

  // 1. body=committees with 0 raw rows -> 2 requests (/votacaoComissao + /processo), 0 /colegiados
  const httpCommittees = upstream(
    route(pl6787CommitteeUrl, emptyCommitteeEnvelope),
    route(processoUrl, [], { query: { sigla: 'PL', numero: '6787', ano: '2016' } }),
  );
  const committeesMiss = await runToolContract(searchVotesTool, {
    chamber: 'senado',
    bill: 'PL 6787/2016',
    body: 'committees',
  });
  const committeesMissText = success(
    committeesMiss,
    {
      total: 0,
      items: [],
      sources: [processoUrl, pl6787CommitteeUrl],
      notice: expect.stringMatching(/Senado.*PL 6787\/2016.*brparl_search_bills/),
    },
    ['Senado', 'PL 6787/2016', 'brparl_search_bills', processoUrl],
  );
  expect(committeesMissText).not.toContain('Symbolic approvals');
  expect(httpCommittees.calls).toHaveLength(2);

  // 2. body=CCJ with 0 raw rows -> 3 requests (/votacaoComissao + /colegiados + /processo)
  const httpCcj = upstream(
    route(pl6787CommitteeUrl, emptyCommitteeEnvelope),
    route(colegiadosUrl, capturedColegiados),
    route(processoUrl, [], { query: { sigla: 'PL', numero: '6787', ano: '2016' } }),
  );
  const ccjMiss = await runToolContract(searchVotesTool, {
    chamber: 'senado',
    bill: 'PL 6787/2016',
    body: 'CCJ',
  });
  const ccjMissText = success(
    ccjMiss,
    {
      total: 0,
      items: [],
      notice: expect.stringMatching(/Senado.*PL 6787\/2016.*brparl_search_bills/),
    },
    ['Senado', 'PL 6787/2016', 'brparl_search_bills'],
  );
  expect(ccjMissText).not.toContain('Symbolic approvals');
  expect(httpCcj.calls).toHaveLength(3);

  // 3. Invalid body=CCJC with 0 raw rows: committee validation throws body_format before bill lookup (0 /processo calls)
  const httpInvalid = upstream(
    route(pl6787CommitteeUrl, emptyCommitteeEnvelope),
    route(colegiadosUrl, capturedColegiados),
  );
  const ccjcErr = await runToolContract(searchVotesTool, {
    chamber: 'senado',
    bill: 'PL 6787/2016',
    body: 'CCJC',
  });
  expect(ccjcErr).toMatchObject({
    isError: true,
    structuredContent: {
      error: { code: JsonRpcErrorCode.ValidationError, data: { reason: 'body_format' } },
    },
  });
  expect(httpInvalid.calls).toHaveLength(2);

  // 4. 0 raw rows where Senado resolves the bill -> keeps symbolic-approval notice
  const httpResolved = upstream(
    route(plc38CommitteeUrl, emptyCommitteeEnvelope),
    route(processoUrl, [capturedPlc38SenadoRow], {
      query: { sigla: 'PLC', numero: '38', ano: '2017' },
    }),
    route(`${processoUrl}/5252519`, capturedPlc38SenadoDetail),
  );
  const resolvedEmpty = await runToolContract(searchVotesTool, {
    chamber: 'senado',
    bill: 'PLC 38/2017',
    body: 'committees',
  });
  const resolvedEmptyText = success(
    resolvedEmpty,
    {
      total: 0,
      items: [],
      notice: expect.stringContaining('Symbolic approvals can leave no roll call'),
    },
    ['Symbolic approvals can leave no roll call', 'brparl_get_bill'],
  );
  expect(resolvedEmptyText).not.toContain('brparl_search_bills');
  expect(httpResolved.calls).toHaveLength(3);

  // 5. Raw rows exist (PLP 68/2024 has 5 CCJ rows) but filtered to 0 by body=CAE -> 0 /processo calls!
  const httpFiltered = upstream(
    route(plp68CommitteeUrl, capturedCommitteeVotes),
    route(colegiadosUrl, capturedColegiados),
  );
  const filteredEmpty = await runToolContract(searchVotesTool, {
    chamber: 'senado',
    bill: 'PLP 68/2024',
    body: 'CAE',
  });
  success(
    filteredEmpty,
    {
      total: 0,
      items: [],
      notice: expect.stringContaining('Symbolic approvals can leave no roll call'),
    },
    ['Symbolic approvals can leave no roll call'],
  );
  expect(httpFiltered.calls).toHaveLength(2);

  // 6. Transient failure in lazy resolveBill -> keeps empty 200 result without error or false not-found notice
  const httpTransient = upstream(
    route(pl6787CommitteeUrl, emptyCommitteeEnvelope),
    route(processoUrl, {}, { status: 503, retryAfter: '0' }),
  );
  const transientEmpty = await runToolContract(searchVotesTool, {
    chamber: 'senado',
    bill: 'PL 6787/2016',
    body: 'committees',
  });
  const transientText = success(transientEmpty, { total: 0, items: [] }, ['"total" ` ` 0']);
  expect(transientEmpty.structuredContent).not.toHaveProperty('notice');
  expect(transientText).not.toContain('has no bill record');
  expect(httpTransient.calls.length).toBeGreaterThanOrEqual(2);
});

it('validates 0-row Senado committee abbreviations against cached colegiados while keeping active mixed-case committees', async () => {
  const cacheable = { headers: { 'cache-control': 'max-age=300' } };
  const http = upstream(
    route(`${senado}/votacaoComissao/comissao/CCJC`, emptyCommitteeEnvelope, {
      query: { dataInicio: '20251001', dataFim: '20251031' },
    }),
    route(`${senado}/votacaoComissao/comissao/INVALID`, emptyCommitteeEnvelope, {
      query: { dataInicio: '20251001', dataFim: '20251031' },
    }),
    route(`${senado}/votacaoComissao/comissao/CESP`, emptyCommitteeEnvelope, {
      query: { dataInicio: '20251001', dataFim: '20251031' },
    }),
    route(`${senado}/votacaoComissao/materia/PLP/68/2024`, capturedCommitteeVotes),
    {
      ...route(colegiadosUrl, capturedColegiados),
      respond: Response.json(capturedColegiados, cacheable),
    },
  );

  // Cold cache: 1 /votacaoComissao + 1 /colegiados -> body_format
  const ccjc = await runToolContract(searchVotesTool, {
    chamber: 'both',
    body: 'CCJC',
    start_date: '2025-10-01',
    end_date: '2025-10-31',
  });
  expect(ccjc).toMatchObject({
    isError: true,
    structuredContent: {
      error: { code: JsonRpcErrorCode.ValidationError, data: { reason: 'body_format' } },
    },
  });
  expect(wireText(ccjc)).toContain('CCJC');
  expect(wireText(ccjc)).toContain('details.sigla');
  expect(http.calls).toHaveLength(2);

  // Warm cache: 1 /votacaoComissao + 0 /colegiados -> body_format
  const invalid = await runToolContract(searchVotesTool, {
    chamber: 'senado',
    body: 'invalid',
    start_date: '2025-10-01',
    end_date: '2025-10-31',
  });
  expect(invalid).toMatchObject({
    isError: true,
    structuredContent: {
      error: { code: JsonRpcErrorCode.ValidationError, data: { reason: 'body_format' } },
    },
  });
  expect(http.calls).toHaveLength(3);

  // Active mixed-case Senado committee (CEsp) with 0 rows keeps total: 0 (warm cache: +1 call)
  const cesp = await runToolContract(searchVotesTool, {
    chamber: 'senado',
    body: 'cesp',
    start_date: '2025-10-01',
    end_date: '2025-10-31',
  });
  success(
    cesp,
    {
      total: 0,
      items: [],
      coverage: [{ chamber: 'senado', status: 'ok', total: 0, applied_scope: { body: 'CESP' } }],
      notice:
        'Widen the dates or look up a Câmara numeric code (such as CCJC) or Senado details.sigla (such as CCJ) with brparl_list_reference using topic=committees.',
    },
    ['"body" ` ` "CESP"', 'details.sigla'],
  );
  expect(http.calls).toHaveLength(4);

  // Bill-scoped query with raw rows for CCJ but invalid body CCJC -> body_format (warm cache: +1 call)
  const billCcjc = await runToolContract(searchVotesTool, {
    chamber: 'senado',
    bill: 'PLP 68/2024',
    body: 'CCJC',
  });
  expect(billCcjc).toMatchObject({
    isError: true,
    structuredContent: {
      error: { code: JsonRpcErrorCode.ValidationError, data: { reason: 'body_format' } },
    },
  });
  expect(http.calls).toHaveLength(5);
});

it('lists all Senado committee votes on a bill with body=committees, sorts newest first, filters, pages, and shares projection cache', async () => {
  const plcUrl = `${senado}/votacaoComissao/materia/PLC/38/2017`;
  const cacheable = { headers: { 'cache-control': 'max-age=300' } };
  const http = upstream({
    method: 'GET',
    match: (request) => {
      const actual = new URL(request.url);
      return actual.origin + actual.pathname === plcUrl && !actual.searchParams.has('comissao');
    },
    respond: Response.json(capturedPlc38CommitteeVotes, cacheable),
  });

  // Mixed-case "Committees" + chamber="both" (Câmara unsupported_filter), 1 upstream call, no colegiados
  const all = await runToolContract(searchVotesTool, {
    chamber: 'both',
    bill: 'PLC 38/2017',
    body: 'Committees',
    limit: 10,
  });
  const expectedIds = [
    '6272-16367',
    '6272-16365',
    '6272-16364',
    '6272-16360',
    '6239-15907',
    '6142-15765',
    '6142-15764',
    '6142-15763',
    '6142-15762',
    '6142-15585',
  ];
  success(
    all,
    {
      total: 10,
      next_offset: null,
      coverage: [
        { chamber: 'camara', status: 'unsupported_filter', total: null },
        {
          chamber: 'senado',
          status: 'ok',
          total: 10,
          applied_scope: { body: 'committees', bill: 'PLC 38/2017' },
        },
      ],
      sources: [plcUrl],
    },
    ['"body" ` ` "committees"', 'CCJ', 'CAS', 'CAE', '6272-16367', '6239-15907', '6142-15585'],
  );
  const allItems = (all.structuredContent as { items: { id: string; body?: { sigla?: string } }[] })
    .items;
  expect(allItems.map((item) => item.id)).toEqual(expectedIds);
  expect(allItems.map((item) => item.body?.sigla)).toEqual([
    'CCJ',
    'CCJ',
    'CCJ',
    'CCJ',
    'CAS',
    'CAE',
    'CAE',
    'CAE',
    'CAE',
    'CAE',
  ]);
  expect(http.calls).toHaveLength(1);

  // Pagination boundaries: first page, mid page, last item, past end + limit cap
  const page1 = await runToolContract(searchVotesTool, {
    chamber: 'senado',
    bill: 'PLC 38/2017',
    body: 'committees',
    limit: 3,
    offset: 0,
  });
  success(
    page1,
    {
      total: 10,
      next_offset: 3,
      items: [{ id: '6272-16367' }, { id: '6272-16365' }, { id: '6272-16364' }],
    },
    ['"next_offset" ` ` 3'],
  );
  const page2 = await runToolContract(searchVotesTool, {
    chamber: 'senado',
    bill: 'PLC 38/2017',
    body: 'committees',
    limit: 3,
    offset: 3,
  });
  success(
    page2,
    {
      total: 10,
      next_offset: 6,
      items: [{ id: '6272-16360' }, { id: '6239-15907' }, { id: '6142-15765' }],
    },
    ['6239-15907'],
  );
  const pastEnd = await runToolContract(searchVotesTool, {
    chamber: 'senado',
    bill: 'PLC 38/2017',
    body: 'committees',
    offset: 20,
    limit: 101,
  });
  success(
    pastEnd,
    {
      items: [],
      total: 10,
      limit: 100,
      next_offset: null,
      notice: expect.stringContaining('capped at 100'),
    },
    ['capped at 100', '[]'],
  );

  // Senator filter on merged list (Valdir Raupp 3372: 4 CCJ + 5 CAE, absent from CAS)
  const bySenator = await runToolContract(searchVotesTool, {
    chamber: 'senado',
    bill: 'PLC 38/2017',
    body: 'committees',
    senator_id: '3372',
  });
  success(bySenator, { total: 9 }, ['"total" ` ` 9']);
  expect(wireText(bySenator)).not.toContain('6239-15907');

  // Single-sigla queries on the same bill reuse the cached projection (0 new requests)
  const ccjOnly = await runToolContract(searchVotesTool, {
    chamber: 'senado',
    bill: 'PLC 38/2017',
    body: 'CCJ',
  });
  success(ccjOnly, { total: 4 }, ['"total" ` ` 4', '6272-16367']);
  const caeOnly = await runToolContract(searchVotesTool, {
    chamber: 'senado',
    bill: 'PLC 38/2017',
    body: 'CAE',
  });
  success(caeOnly, { total: 5 }, ['"total" ` ` 5', '6142-15765']);
  const casOnly = await runToolContract(searchVotesTool, {
    chamber: 'senado',
    bill: 'PLC 38/2017',
    body: 'CAS',
  });
  success(casOnly, { total: 1, items: [{ id: '6239-15907', body: { sigla: 'CAS' } }] }, [
    '6239-15907',
  ]);
  expect(http.calls).toHaveLength(1);

  // Date window on body=committees
  const datedHttp = upstream({
    method: 'GET',
    match: (request) => {
      const actual = new URL(request.url);
      return (
        actual.origin + actual.pathname === plcUrl &&
        actual.searchParams.get('dataInicio') === '20170615' &&
        actual.searchParams.get('dataFim') === '20170625' &&
        !actual.searchParams.has('comissao')
      );
    },
    respond: Response.json(capturedPlc38CommitteeVotes, {
      headers: { 'cache-control': 'no-store' },
    }),
  });
  const dated = await runToolContract(searchVotesTool, {
    chamber: 'senado',
    bill: 'PLC 38/2017',
    body: 'committees',
    start_date: '2017-06-15',
    end_date: '2017-06-25',
  });
  success(dated, { total: 1, items: [{ id: '6239-15907', body: { sigla: 'CAS' } }] }, [
    '6239-15907',
    'CAS',
  ]);
  expect(datedHttp.calls).toHaveLength(1);
});

it('keeps empty Senado committee search successful when follow-up resolveBill returns 404 JSON, 400 JSON, or ambiguous_bill', async () => {
  const emptyPlUrl = `${senado}/votacaoComissao/materia/PL/9999/2025`;
  const processoUrl = `${senado}/processo`;
  const scenarios: Array<{ label: string; respond: () => Response }> = [
    {
      label: '404 JSON',
      respond: () =>
        Response.json(
          { error: 'not found' },
          { status: 404, headers: { 'cache-control': 'no-store' } },
        ),
    },
    {
      label: '400 JSON',
      respond: () =>
        Response.json(
          { error: 'invalid type' },
          { status: 400, headers: { 'cache-control': 'no-store' } },
        ),
    },
    {
      label: 'ambiguous_bill',
      respond: () =>
        Response.json(
          [
            {
              id: 9001,
              identificacao: 'PL 9999/2025',
              ementa: 'First candidate',
              tramitando: 'Sim',
            },
            {
              id: 9002,
              identificacao: 'PL 9999/2025',
              ementa: 'Second candidate',
              tramitando: 'Sim',
            },
          ],
          { headers: { 'cache-control': 'no-store' } },
        ),
    },
  ];

  for (const scenario of scenarios) {
    const http = upstream(
      {
        method: 'GET',
        match: (request) =>
          new URL(request.url).origin + new URL(request.url).pathname === emptyPlUrl,
        respond: Response.json(emptyCommitteeEnvelope, {
          headers: { 'cache-control': 'no-store' },
        }),
      },
      {
        method: 'GET',
        match: (request) =>
          new URL(request.url).origin + new URL(request.url).pathname === processoUrl,
        respond: scenario.respond,
      },
    );
    const result = await runToolContract(searchVotesTool, {
      chamber: 'senado',
      bill: 'PL 9999/2025',
      body: 'committees',
    });
    expect(result.isError, scenario.label).not.toBe(true);
    success(result, { items: [], total: 0, next_offset: null }, ['"total" ` ` 0']);
    expect(wireText(result), scenario.label).not.toContain('no bill record under');
    expect(http.calls, scenario.label).toHaveLength(2);
  }
});
