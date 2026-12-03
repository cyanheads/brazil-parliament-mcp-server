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
        { cod: 'PL', descricao: 'Projeto Azul' },
        { cod: 'PL', descricao: 'Projeto Verde' },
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
  upstream(route(url, { dados: [{ cod: 'AC', nome: 'Acre' }] }));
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
