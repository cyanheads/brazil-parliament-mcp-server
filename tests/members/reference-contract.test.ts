/** Reference vocabularies preserve native codes, labels, provenance, and coverage on the wire. */
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect, it, vi } from 'vitest';
import { listReferenceTool } from '@/mcp-server/tools/definitions/list-reference.tool.js';
import { camara, route, senado, success, upstream, wireText } from './contract-fixtures.js';

it('lists distinct Senado expense categories for the Brasília calendar year', async () => {
  vi.setSystemTime(new Date('2042-01-01T02:00:00Z'));
  try {
    const url = 'https://adm.senado.gov.br/adm-dadosabertos/api/v1/senadores/despesas_ceaps/2041';
    const expense = {
      codSenador: 22,
      ano: 2041,
      mes: 12,
      fornecedor: null,
      valorReembolsado: 10,
    };
    upstream(
      route(url, [
        { ...expense, id: 11, tipoDespesa: 'Material fictício' },
        { ...expense, id: 12, tipoDespesa: 'Material fictício' },
        { ...expense, id: 13, tipoDespesa: null },
      ]),
    );
    success(
      await runToolContract(listReferenceTool, { chamber: 'senado', topic: 'expense_types' }),
      {
        items: [{ code: 'Material fictício', label: 'Material fictício', details: { year: 2041 } }],
        total: 1,
        attribution: 'Senado Federal',
      },
      ['Material fictício', '2041', 'Senado Federal'],
    );
  } finally {
    vi.useRealTimers();
  }
});

it('keeps repeated bill-type codes with distinct labels and pages across both chambers', async () => {
  const path = `${camara}/referencias/proposicoes/siglaTipo`;
  upstream(
    route(path, {
      dados: [
        { cod: '139', sigla: 'PL', nome: 'Projeto Azul', descricao: '' },
        { cod: '140', sigla: 'PL', nome: 'Projeto Verde', descricao: '' },
      ],
    }),
    route(`${senado}/processo/siglas`, [
      { sigla: 'PL', descricao: 'Projeto Exemplo', dataInicio: '2042-01-01' },
    ]),
  );
  success(
    await runToolContract(listReferenceTool, { topic: 'bill_types', offset: 1, limit: 2 }),
    {
      topic: 'bill_types',
      total: 3,
      next_offset: null,
      items: [
        { chamber: 'camara', code: 'PL', label: 'Projeto Verde' },
        {
          chamber: 'senado',
          code: 'PL',
          label: 'Projeto Exemplo',
          details: { from: '2042-01-01' },
        },
      ],
    },
    ['Projeto Verde', 'Projeto Exemplo', '2042-01-01', path],
  );
});

it('omits abbreviation-vocabulary rows that publish no abbreviation and pages the rest', async () => {
  const path = `${camara}/referencias/proposicoes/siglaTipo`;
  const states = `${camara}/referencias/deputados/siglaUF`;
  upstream(
    route(path, {
      dados: [
        { cod: '139', sigla: 'PL', nome: 'Projeto de Lei', descricao: 'Projeto de Lei' },
        {
          cod: '296',
          sigla: '',
          nome: 'D) PARECERES, MANIFESTAÇÕES E REDAÇÃO FINAL',
          descricao: 'E) PARECERES, MANIFESTAÇÕES E REDAÇÃO FINAL',
        },
        { cod: '147', sigla: 'REQ', nome: 'Requerimento', descricao: '' },
        {
          cod: '301',
          sigla: '',
          nome: 'A) PROPOSIÇÕES CF/88 Art. 59',
          descricao: 'A) PROPOSIÇÕES CF/88 Art. 59',
        },
        {
          cod: '150',
          sigla: 'REQ',
          nome: 'Requerimento de Convocação de Autoridade',
          descricao: '',
        },
        { cod: '833', sigla: '', nome: 'L) DOCUMENTOS DE CPI', descricao: '' },
      ],
    }),
    route(states, {
      dados: [
        { cod: '6', sigla: 'AC', nome: 'Acre', descricao: '' },
        { cod: '99', sigla: null, nome: 'Unidade sem sigla', descricao: '' },
      ],
    }),
  );
  const input = { chamber: 'camara', topic: 'bill_types', limit: 2 } as const;
  const first = success(
    await runToolContract(listReferenceTool, input),
    {
      total: 3,
      next_offset: 2,
      coverage: [{ chamber: 'camara', status: 'ok', total: 3 }],
      items: [
        { code: 'PL', label: 'Projeto de Lei', details: { raw_code: '139', sigla: 'PL' } },
        { code: 'REQ', label: 'Requerimento', details: { raw_code: '147', sigla: 'REQ' } },
      ],
    },
    ['Projeto de Lei', '139', '147'],
  );
  expect(first).not.toContain('PARECERES');
  const last = success(
    await runToolContract(listReferenceTool, { ...input, offset: 2 }),
    {
      total: 3,
      next_offset: null,
      items: [{ code: 'REQ', details: { raw_code: '150', sigla: 'REQ' } }],
    },
    ['Requerimento de Convocação de Autoridade', '150'],
  );
  expect(last).not.toMatch(/"(?:296|301|833)"/);
  success(
    await runToolContract(listReferenceTool, { chamber: 'senado', topic: 'states' }),
    { total: 1, items: [{ chamber: 'senado', code: 'AC', details: { raw_code: '6' } }] },
    ['Acre'],
  );
});

it.each([
  {
    topic: 'situations',
    path: '/processo/tipos-situacao',
    payload: [{ id: 5, sigla: 'EX', descricao: 'Situação Exemplo' }],
    expected: { code: '5', label: 'Situação Exemplo', details: { sigla: 'EX' } },
  },
  {
    topic: 'subjects',
    path: '/processo/assuntos',
    payload: [{ id: 6, assuntoGeral: 'Educação', assuntoEspecifico: 'Pesquisa exemplo' }],
    expected: { code: '6', label: 'Pesquisa exemplo', details: { category: 'Educação' } },
  },
  {
    topic: 'parties',
    path: '/senador/partidos',
    payload: {
      ListaPartidos: { Partidos: { Partido: { Codigo: 3, Sigla: 'EX', Nome: 'Partido Exemplo' } } },
    },
    expected: { code: 'EX', label: 'Partido Exemplo', details: { raw_code: '3', sigla: 'EX' } },
  },
  {
    topic: 'committees',
    path: '/comissao/lista/colegiados',
    payload: {
      ListaColegiados: {
        Colegiados: {
          Colegiado: [{ Codigo: 11, Sigla: 'CE', Nome: 'Comissão Exemplo', SiglaCasa: 'CN' }],
        },
      },
    },
    expected: { code: '11', label: 'Comissão Exemplo', details: { identifying_house: 'CN' } },
  },
  {
    topic: 'legislatures',
    path: '/plenario/lista/legislaturas',
    payload: {
      ListaLegislatura: {
        Legislaturas: {
          Legislatura: { NumeroLegislatura: 56, DataInicio: '2019-02-01', DataFim: '2023-01-31' },
        },
      },
    },
    expected: { code: '56', label: '56', details: { from: '2019-02-01', to: '2023-01-31' } },
  },
] as const)(
  'projects Senado $topic with official provenance',
  async ({ topic, path, payload, expected }) => {
    const url = senado + path;
    upstream(route(url, payload));
    success(
      await runToolContract(listReferenceTool, { chamber: 'senado', topic }),
      {
        topic,
        items: [{ ...expected, source_url: url }],
        total: 1,
      },
      [expected.label, expected.code, url],
    );
  },
);

it('keeps party abbreviations, historical records, and their official provenance across chambers', async () => {
  const parties = `${senado}/senador/partidos`;
  upstream(
    route(`${camara}/partidos`, {
      dados: [{ id: 36844, sigla: 'PT', nome: 'Partido dos Trabalhadores' }],
    }),
    route(parties, {
      ListaPartidos: {
        Partidos: {
          Partido: [
            { Codigo: 14, Sigla: 'PL', Nome: 'Partido Liberal', DataExtincao: '2006-10-26' },
            { Codigo: 23, Sigla: 'PL', Nome: 'Partido Liberal', DataCriacao: '2019-05-07' },
          ],
        },
      },
    }),
  );
  success(
    await runToolContract(listReferenceTool, { topic: 'parties' }),
    {
      total: 3,
      items: [
        {
          code: 'PT',
          source_url: `${camara}/partidos/36844`,
          details: { raw_code: '36844', sigla: 'PT' },
        },
        {
          code: 'PL',
          source_url: parties,
          details: { raw_code: '14', sigla: 'PL', to: '2006-10-26' },
        },
        {
          code: 'PL',
          source_url: parties,
          details: { raw_code: '23', sigla: 'PL', from: '2019-05-07' },
        },
      ],
    },
    ['PT', 'PL', 'raw_code', '14', '23', '2006-10-26', '2019-05-07', `${camara}/partidos/36844`],
  );
});

it('reuses Câmara state vocabulary with provenance and covers empty clamped pages', async () => {
  const url = `${camara}/referencias/deputados/siglaUF`;
  upstream(route(url, { dados: [{ cod: '6', sigla: 'AC', nome: 'Acre', descricao: '' }] }));
  success(
    await runToolContract(listReferenceTool, { topic: 'states', chamber: 'senado' }),
    {
      items: [{ code: 'AC', label: 'Acre', chamber: 'senado', source_url: url }],
      sources: [url],
    },
    ['Acre', url],
  );
  success(
    await runToolContract(listReferenceTool, {
      topic: 'states',
      chamber: 'senado',
      limit: 101,
      offset: 4,
    }),
    {
      items: [],
      total: 1,
      next_offset: null,
      limit: 100,
      notice: expect.stringContaining('capped at 100'),
    },
    ['capped at 100', 'next_offset', '[]'],
  );
});

it('exposes bundled coverage and vote positions without an upstream lookup', async () => {
  const http = upstream();
  success(
    await runToolContract(listReferenceTool, { topic: 'chambers' }),
    {
      items: [
        { code: 'camara', details: { identifying_house: 'CD' } },
        { code: 'senado', details: { identifying_house: 'SF' } },
      ],
    },
    ['Câmara dos Deputados', 'Senado Federal'],
  );
  success(
    await runToolContract(listReferenceTool, { topic: 'vote_codes', chamber: 'camara' }),
    {
      items: expect.arrayContaining([
        {
          chamber: 'camara',
          code: 'Sim',
          label: 'Sim',
          details: { raw_code: 'Sim', position: 'yes' },
        },
      ]),
    },
    ['Sim', 'yes'],
  );
  const invalid = await runToolContract(listReferenceTool, { topic: 'states', offset: -1 });
  expect(invalid.isError).toBe(true);
  expect(wireText(invalid)).toContain('offset');
  expect(http.calls).toHaveLength(0);
});

it('lists credited Senado attendance alongside the distinct absence and obstruction codes', async () => {
  const http = upstream();
  const present = ['P-NRV', 'MIS', 'P-OD', 'REP', 'MERC'];
  success(
    await runToolContract(listReferenceTool, { chamber: 'senado', topic: 'vote_codes' }),
    {
      items: expect.arrayContaining([
        ...present.map((raw_code) =>
          expect.objectContaining({ details: { raw_code, position: 'present_no_vote' } }),
        ),
        expect.objectContaining({ details: { raw_code: 'NCom', position: 'absent' } }),
        expect.objectContaining({ details: { raw_code: 'Obstrução', position: 'obstruction' } }),
      ]),
    },
    [...present, 'present_no_vote'],
  );
  expect(http.calls).toHaveLength(0);
});

it('keeps Câmara numeric-code vocabularies, which publish no abbreviations, by their codes', async () => {
  const url = `${camara}/referencias/proposicoes/codSituacao`;
  upstream(
    route(url, {
      dados: [
        { cod: '900', sigla: '', nome: 'Aguardando Autógrafos na Mesa', descricao: '' },
        { cod: '901', sigla: '', nome: 'Aguardando Constituição de Comissão Temporária' },
      ],
    }),
  );
  success(
    await runToolContract(listReferenceTool, { chamber: 'camara', topic: 'situations' }),
    {
      total: 2,
      items: [
        { code: '900', label: 'Aguardando Autógrafos na Mesa', details: { raw_code: '900' } },
        { code: '901', label: 'Aguardando Constituição de Comissão Temporária' },
      ],
    },
    ['900', '901', 'Aguardando Autógrafos na Mesa', url],
  );
});

it('lists Câmara committees from the committee-type vocabulary and appends the plenary', async () => {
  const types = `${camara}/referencias/orgaos/codTipoOrgao`;
  const bodies = `${camara}/orgaos`;
  const http = upstream(
    route(types, {
      dados: [
        { cod: '2', sigla: '', nome: 'Comissão Permanente', descricao: '' },
        { cod: '26', sigla: '', nome: 'Plenário', descricao: '' },
      ],
    }),
    route(
      bodies,
      {
        dados: [
          {
            id: 2003,
            sigla: 'CCJC',
            nome: 'Comissão de Constituição e Justiça e de Cidadania',
            tipoOrgao: 'Comissão Permanente',
          },
        ],
      },
      { total: 1, query: { codTipoOrgao: '2' } },
    ),
  );
  success(
    await runToolContract(listReferenceTool, { chamber: 'camara', topic: 'committees' }),
    {
      total: 2,
      items: [
        { code: '180', label: 'Plenário', details: { sigla: 'PLEN' } },
        {
          code: '2003',
          details: { sigla: 'CCJC', category: 'Comissão Permanente', identifying_house: 'CD' },
        },
      ],
      coverage: [
        { chamber: 'camara', status: 'ok', total: 2, applied_scope: { topic: 'committees' } },
      ],
    },
    ['2003', 'CCJC', 'Plenário', `${bodies}/2003`],
  );
  expect(http.calls).toHaveLength(2);
});

const committeeTypes = route(`${camara}/referencias/orgaos/codTipoOrgao`, {
  dados: [
    { cod: '1', sigla: '', nome: 'Comissão Diretora', descricao: '' },
    { cod: '2', sigla: '', nome: 'Comissão Permanente', descricao: '' },
  ],
});
const permanent = 'Comissão Permanente';
const camaraCommittees = route(
  `${camara}/orgaos`,
  {
    dados: [
      {
        id: 4,
        sigla: 'MESA',
        nome: 'Mesa Diretora da Câmara dos Deputados',
        tipoOrgao: 'Comissão Diretora',
      },
      {
        id: 342,
        sigla: 'COMDIR',
        nome: 'COMISSÃO DIRETORA',
        tipoOrgao: 'Comissão do Senado Federal',
      },
      {
        id: 2003,
        sigla: 'CCJC',
        nome: 'Comissão de Constituição e Justiça e de Cidadania',
        tipoOrgao: permanent,
      },
      { id: 2004, sigla: 'CDC', nome: 'Comissão de Defesa do Consumidor', tipoOrgao: permanent },
    ],
  },
  { total: 4, query: { codTipoOrgao: '1,2' } },
);
const senadoCommittees = `${senado}/comissao/lista/colegiados`;
const senadoCommitteeRows = route(senadoCommittees, {
  ListaColegiados: {
    Colegiados: {
      Colegiado: [
        { Codigo: '38', Sigla: 'CAE', Nome: 'Comissão de Assuntos Econômicos', SiglaCasa: 'SF' },
        {
          Codigo: '1702',
          Sigla: 'CAEM',
          Nome: 'Comitê de Admissibilidade de Emendas',
          SiglaCasa: 'CN',
        },
        { Codigo: '40', Sigla: 'CAS', Nome: 'Comissão de Assuntos Sociais', SiglaCasa: 'SF' },
      ],
    },
  },
});
const codes = (result: Awaited<ReturnType<typeof runToolContract>>) =>
  (result.structuredContent as { items: { code: string }[] }).items.map(({ code }) => code);

it.each([
  { query: 'CCJC', matched: ['2003'] },
  { query: '2003', matched: ['2003'] },
  { query: 'consumidor', matched: ['2004'] },
  { query: '  constituicao E JUSTIÇA ', matched: ['2003'] },
  { query: 'Diretora', matched: ['4', '342'] },
  { query: 'Constituição Justiça', matched: [] },
  { query: 'Comissão Permanente', matched: [] },
])(
  'matches query $query against committee codes, labels, and abbreviations',
  async ({ query, matched }) => {
    upstream(committeeTypes, camaraCommittees);
    const result = await runToolContract(listReferenceTool, {
      chamber: 'camara',
      topic: 'committees',
      query,
    });
    const echoed = query.trim();
    success(
      result,
      {
        total: matched.length,
        next_offset: null,
        coverage: [
          {
            chamber: 'camara',
            status: 'ok',
            total: matched.length,
            applied_scope: { topic: 'committees', query: echoed },
          },
        ],
      },
      ['"query"', JSON.stringify(echoed), ...matched.map((code) => `"${code}"`)],
    );
    expect(codes(result)).toEqual(matched);
    if (matched.length === 0) {
      expect(result.structuredContent).toMatchObject({
        items: [],
        notice: 'No reference terms match query. Try a shorter query or omit it.',
      });
      expect(wireText(result)).toContain('No reference terms match query.');
    } else expect(result.structuredContent).not.toHaveProperty('notice');
  },
);

it('matches query against published descriptions as well as labels', async () => {
  upstream(
    route(`${camara}/referencias/proposicoes/siglaTipo`, {
      dados: [
        { cod: '139', sigla: 'PL', nome: 'Projeto de Lei', descricao: 'Projeto de Lei' },
        {
          cod: '136',
          sigla: 'PEC',
          nome: 'Proposta de Emenda à Constituição',
          descricao: 'Proposta de Emenda à Constituição (Art. 60 CF c/c art. 201 a 203, RICD)',
        },
      ],
    }),
  );
  const result = await runToolContract(listReferenceTool, {
    chamber: 'camara',
    topic: 'bill_types',
    query: 'ricd',
  });
  success(result, { total: 1, items: [{ code: 'PEC', details: { raw_code: '136' } }] }, ['RICD']);
});

it('pages accent- and case-insensitive query matches across both chambers', async () => {
  upstream(committeeTypes, camaraCommittees, senadoCommitteeRows);
  const pages = [];
  for (const query of ['Comissão', 'COMISSAO', 'comissão']) {
    const call = (offset: number, limit = 2) =>
      runToolContract(listReferenceTool, { topic: 'committees', query, offset, limit });
    const first = await call(0);
    const scope = { topic: 'committees', query };
    success(
      first,
      {
        total: 5,
        next_offset: 2,
        coverage: [
          { chamber: 'camara', status: 'ok', total: 3, applied_scope: scope },
          { chamber: 'senado', status: 'ok', total: 2, applied_scope: scope },
        ],
      },
      ['"query"', JSON.stringify(query), '"342"', '"2003"'],
    );
    const boundary = await call(2);
    success(boundary, { total: 5, next_offset: 4 }, ['"2004"', '"38"', senadoCommittees]);
    const last = await call(4);
    success(last, { total: 5, next_offset: null }, ['"40"']);
    const past = await call(9, 101);
    success(
      past,
      {
        items: [],
        total: 5,
        next_offset: null,
        limit: 100,
        notice: 'Requested limit 101 was capped at 100.',
      },
      ['capped at 100', '[]'],
    );
    pages.push([first, boundary, last].map(codes));
  }
  expect(pages[0]).toEqual([['342', '2003'], ['2004', '38'], ['40']]);
  expect(pages[1]).toEqual(pages[0]);
  expect(pages[2]).toEqual(pages[0]);
});

it('treats a blank query as omitted and keeps the unfiltered scope unchanged', async () => {
  upstream(committeeTypes, camaraCommittees);
  const input = { chamber: 'camara', topic: 'committees' } as const;
  const unfiltered = await runToolContract(listReferenceTool, input);
  expect(unfiltered.structuredContent).toMatchObject({ total: 5 });
  expect(
    (unfiltered.structuredContent as { coverage: { applied_scope: object }[] }).coverage[0]
      ?.applied_scope,
  ).toEqual({ topic: 'committees' });
  expect(wireText(unfiltered)).not.toContain('"query"');
  for (const query of ['', '   ', '\t\n']) {
    const blank = await runToolContract(listReferenceTool, { ...input, query });
    expect(blank.structuredContent).toEqual(unfiltered.structuredContent);
    expect(wireText(blank)).toBe(wireText(unfiltered));
  }
});

it.each([
  {
    query: 'Comissão',
    items: ['342', '2003'],
    total: 3,
    continuation: { continuation: { chamber: 'camara', offset: 2 } },
    notice: [],
  },
  {
    query: 'CAE',
    items: [],
    total: 0,
    continuation: {},
    notice: ['No reference terms match query. Try a shorter query or omit it.'],
  },
])(
  'keeps partial-coverage guidance when one chamber is down with query $query',
  async ({ query, items, total, continuation, notice }) => {
    upstream(
      committeeTypes,
      camaraCommittees,
      route(senadoCommittees, {}, { status: 503, retryAfter: '0' }),
    );
    const result = await runToolContract(listReferenceTool, {
      topic: 'committees',
      query,
      limit: 2,
    });
    const partial =
      'Senado is temporarily unavailable. The combined total and continuation are unknown.';
    const scope = { topic: 'committees', query };
    success(
      result,
      {
        total: null,
        next_offset: null,
        offset_basis: 'camara',
        ...continuation,
        coverage: [
          { chamber: 'camara', status: 'ok', total, applied_scope: scope },
          { chamber: 'senado', status: 'unavailable', total: null, applied_scope: scope },
        ],
        notice: [partial, ...notice].join(' '),
      },
      [partial, ...notice, 'unavailable'],
    );
    expect(codes(result)).toEqual(items);
    if (total === 0) expect(result.structuredContent).not.toHaveProperty('continuation');
  },
);

it('names Câmara and restarts on Senado when Câmara is down past offset 0', async () => {
  upstream(
    committeeTypes,
    route(`${camara}/orgaos`, {}, { status: 503, retryAfter: '0', query: { codTipoOrgao: '1,2' } }),
    senadoCommitteeRows,
  );
  const result = await runToolContract(listReferenceTool, {
    topic: 'committees',
    offset: 3,
    limit: 2,
  });
  const notice =
    'Câmara is unavailable. Restart at offset 0 with chamber=senado to page Senado results.';
  success(
    result,
    {
      items: [],
      total: null,
      next_offset: null,
      continuation: { chamber: 'senado', offset: 0 },
      coverage: [
        { chamber: 'camara', status: 'unavailable', total: null },
        { chamber: 'senado', status: 'ok' },
      ],
      notice,
    },
    [notice, 'unavailable'],
  );
  expect(result.structuredContent).not.toHaveProperty('offset_basis');
});

it('filters a cached vocabulary again without another upstream request', async () => {
  const url = `${camara}/referencias/proposicoes/codTema`;
  const http = upstream({
    method: 'GET',
    match: (request) => {
      const actual = new URL(request.url);
      return actual.origin + actual.pathname === url;
    },
    respond: Response.json({
      dados: [
        { cod: '46', sigla: '', nome: 'Educação', descricao: '' },
        { cod: '56', sigla: '', nome: 'Saúde', descricao: '' },
      ],
    }),
  });
  const call = (query: string) =>
    runToolContract(listReferenceTool, { chamber: 'camara', topic: 'subjects', query });
  success(await call('saude'), { total: 1, items: [{ code: '56', label: 'Saúde' }] }, ['Saúde']);
  success(await call('EDUCACAO'), { total: 1, items: [{ code: '46', label: 'Educação' }] }, [
    'Educação',
  ]);
  expect(http.calls).toHaveLength(1);
});

it('filters bundled vocabularies without an upstream lookup', async () => {
  const http = upstream();
  const result = await runToolContract(listReferenceTool, {
    chamber: 'senado',
    topic: 'vote_codes',
    query: 'obstrução',
  });
  success(result, { items: [{ code: 'Obstrução', details: { position: 'obstruction' } }] }, [
    'Obstrução',
  ]);
  expect(codes(result)).toEqual(['Obstrução']);
  expect(http.calls).toHaveLength(0);
});

it('advertises both Senado vote identifier formats and S/N/A committee vote codes without upstream calls', async () => {
  const http = upstream();
  const chambers = await runToolContract(listReferenceTool, {
    topic: 'chambers',
    chamber: 'senado',
  });
  success(
    chambers,
    {
      total: 1,
      items: [
        {
          chamber: 'senado',
          code: 'senado',
          details: {
            vote_identifier: expect.stringMatching(/session\/session-vote.*meeting-vote/),
          },
        },
      ],
    },
    ['session/session-vote', 'meeting-vote'],
  );

  const senadoCodes = await runToolContract(listReferenceTool, {
    topic: 'vote_codes',
    chamber: 'senado',
  });
  success(
    senadoCodes,
    {
      total: 23,
      next_offset: null,
      items: expect.arrayContaining([
        {
          chamber: 'senado',
          code: 'S',
          label: 'S',
          details: { raw_code: 'S', position: 'yes' },
        },
        {
          chamber: 'senado',
          code: 'N',
          label: 'N',
          details: { raw_code: 'N', position: 'no' },
        },
        {
          chamber: 'senado',
          code: 'A',
          label: 'A',
          details: { raw_code: 'A', position: 'abstain' },
        },
      ]),
    },
    ['"total" ` ` 23', '"S"', '"N"', '"A"'],
  );

  const camaraCodes = await runToolContract(listReferenceTool, {
    topic: 'vote_codes',
    chamber: 'camara',
  });
  success(camaraCodes, { total: 5, next_offset: null }, ['"total" ` ` 5']);

  const bothFirst = await runToolContract(listReferenceTool, { topic: 'vote_codes' });
  success(bothFirst, { total: 28, next_offset: 25 }, ['"total" ` ` 28', '"next_offset" ` ` 25']);
  const bothTail = await runToolContract(listReferenceTool, { topic: 'vote_codes', offset: 25 });
  success(bothTail, { total: 28, next_offset: null }, ['"next_offset" ` ` null']);
  expect((bothTail.structuredContent as { items: unknown[] }).items).toHaveLength(3);
  const bothPast = await runToolContract(listReferenceTool, {
    topic: 'vote_codes',
    offset: 30,
    limit: 101,
  });
  success(
    bothPast,
    {
      items: [],
      total: 28,
      limit: 100,
      next_offset: null,
      notice: expect.stringContaining('capped at 100'),
    },
    ['capped at 100', '[]'],
  );
  expect(http.calls).toHaveLength(0);
});
