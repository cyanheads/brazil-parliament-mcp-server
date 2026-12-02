/** Member roster and profile contracts with synthetic official wire shapes. */
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect, it } from 'vitest';
import { getMemberTool } from '@/mcp-server/tools/definitions/get-member.tool.js';
import { searchMembersTool } from '@/mcp-server/tools/definitions/search-members.tool.js';
import { camara, route, senado, success, upstream, wireText } from './contract-fixtures.js';

const deputy = { id: 21, nome: 'Deputada Sintética', siglaPartido: 'EX', siglaUf: 'AC' };
const senator = {
  CodigoParlamentar: '022',
  NomeParlamentar: 'Órgão Fictício',
  SiglaPartidoParlamentar: 'EX',
  SexoParlamentar: 'Feminino',
  EmailParlamentar: 'private@example.invalid',
};
const senateMember = {
  IdentificacaoParlamentar: senator,
  Mandato: {
    CodigoMandato: '24',
    UfParlamentar: 'AC',
    SegundaLegislaturaDoMandato: { NumeroLegislatura: 56 },
  },
};

it('pages across chambers after normalizing the historic singleton roster and filters', async () => {
  const http = upstream(
    route(
      `${camara}/deputados`,
      {
        dados: [deputy, { ...deputy, id: 25, nome: 'Segunda Sintética' }],
      },
      {
        total: 2,
        query: { idLegislatura: '56', siglaPartido: 'EX', siglaUf: 'AC', siglaSexo: 'F' },
      },
    ),
    route(`${senado}/senador/lista/legislatura/56`, {
      ListaParlamentarLegislatura: { Parlamentares: { Parlamentar: senateMember } },
    }),
  );
  success(
    await runToolContract(searchMembersTool, {
      legislature: 56,
      offset: 1,
      limit: 2,
      party: ' ex ',
      state: ' ac ',
      sex: 'F',
    }),
    {
      items: [
        { id: '25', chamber: 'camara' },
        { id: '22', chamber: 'senado', state: 'AC' },
      ],
      total: 3,
      next_offset: null,
      notice: expect.stringContaining('later affiliation'),
    },
    ['Segunda Sintética', 'Órgão Fictício', 'later affiliation', 'next_offset'],
  );
  const search = await runToolContract(searchMembersTool, {
    chamber: 'senado',
    legislature: 56,
    name: 'orgao',
    offset: 1,
  });
  success(search, { items: [], total: 1, next_offset: null }, ['items', '[]', 'null']);
  expect(
    http.calls.every(({ request }) => !/\/(?:deputados|senador)\/\d+$/u.test(request.url)),
  ).toBe(true);
});

it('preserves the Câmara profile and every selected section while omitting CPF and private email', async () => {
  const url = `${camara}/deputados/21`;
  const photo = 'https://media.example.test/deputy.jpg';
  upstream(
    route(url, {
      dados: {
        id: 21,
        ultimoStatus: { ...deputy, email: 'private@example.invalid', urlFoto: photo },
        cpf: 'PRIVATE-CPF-SENTINEL',
      },
    }),
    route(`${url}/historico`, {
      dados: [
        { nome: deputy.nome, siglaPartido: 'EX', idLegislatura: 56, data: '2042-02-01' },
        { nome: deputy.nome, siglaPartido: 'YZ', idLegislatura: 56, data: '2042-03-01' },
      ],
    }),
    route(
      `${url}/orgaos`,
      { dados: [{ idOrgao: 3, siglaOrgao: 'CE', nomeOrgao: 'Comissão exemplo' }] },
      { total: 1 },
    ),
    route(`${url}/profissoes`, { dados: [{ titulo: 'Pesquisadora', codTipoProfissao: 3 }] }),
    route(`${url}/ocupacoes`, {
      dados: [{ titulo: 'Docente', entidadeUF: 'AC', anoInicio: 2040 }],
    }),
    route(`${url}/mandatosExternos`, {
      dados: [{ cargo: 'Vereadora', municipio: 'Cidade fictícia', siglaUf: 'AC' }],
    }),
  );
  const result = await runToolContract(getMemberTool, {
    chamber: 'camara',
    id: '0021',
    sections: [
      'history',
      'party_history',
      'committees',
      'professions',
      'occupations',
      'external_mandates',
    ],
  });
  const rendered = success(
    result,
    {
      found: true,
      member: {
        id: '21',
        name: deputy.nome,
        photo_url: photo,
        sections: {
          history: [
            { party: 'EX', legislature: 56 },
            { party: 'YZ', date: '2042-03-01' },
          ],
          party_history: [
            { sigla: 'EX', from: '2042-02-01' },
            { sigla: 'YZ', from: '2042-03-01' },
          ],
          committees: [{ id: '3', sigla: 'CE' }],
          professions: [{ name: 'Pesquisadora', code: '3' }],
          occupations: [{ title: 'Docente', place: 'AC', from: '2040' }],
          external_mandates: [{ office: 'Vereadora', constituency: 'Cidade fictícia, AC' }],
        },
      },
    },
    [
      '2042-03-01',
      'Comissão exemplo',
      'Pesquisadora',
      'Docente',
      'Cidade fictícia, AC',
      `![Photo](<${photo}>)`,
    ],
  );
  for (const privateValue of ['PRIVATE-CPF-SENTINEL', 'private@example.invalid']) {
    expect(rendered).not.toContain(privateValue);
    expect(JSON.stringify(result.structuredContent)).not.toContain(privateValue);
  }
});

it('resolves the member returned by search and projects historic Senado sections', async () => {
  const url = `${senado}/senador/22`;
  const http = upstream(
    route(`${senado}/senador/lista/legislatura/56`, {
      ListaParlamentarLegislatura: { Parlamentares: { Parlamentar: [senateMember] } },
    }),
    route(url, { DetalheParlamentar: { Parlamentar: senateMember } }),
    route(`${url}/mandatos`, {
      MandatoParlamentar: {
        Parlamentar: {
          Mandatos: {
            Mandato: {
              ...senateMember.Mandato,
              Exercicios: {
                Exercicio: [
                  { CodigoExercicio: 26 },
                  { CodigoExercicio: 27, DataFim: '2042-04-01' },
                ],
              },
            },
          },
        },
      },
    }),
    route(`${url}/historicoAcademico`, {
      HistoricoAcademicoParlamentar: {
        Parlamentar: { HistoricoAcademico: { Curso: { NomeCurso: 'Ciência Fictícia' } } },
      },
    }),
    route(`${senado}/senador/lista/atual`, {
      ListaParlamentarEmExercicio: { Parlamentares: null },
    }),
    route(`${url}/comissoes`, {
      MembroComissaoParlamentar: {
        Parlamentar: {
          MembroComissoes: {
            Comissao: { IdentificacaoComissao: { CodigoComissao: 2, SiglaComissao: 'EX' } },
          },
        },
      },
    }),
    route(`${url}/filiacoes`, {
      FiliacaoParlamentar: {
        Parlamentar: {
          Filiacoes: {
            Filiacao: {
              Partido: { CodigoPartido: 7, SiglaPartido: 'YZ' },
              DataFiliacao: '2042-01-01',
            },
          },
        },
      },
    }),
    route(`${url}/licencas`, {
      LicencaParlamentar: { Parlamentar: { Licencas: { Licenca: null } } },
    }),
  );
  const found = await runToolContract(searchMembersTool, {
    chamber: 'senado',
    legislature: 56,
    name: 'orgao',
  });
  success(found, { items: [{ chamber: 'senado', id: '22' }], total: 1 }, ['Órgão Fictício', '22']);
  expect(http.calls).toHaveLength(1);
  success(
    await runToolContract(getMemberTool, {
      chamber: 'senado',
      id: '22',
      sections: ['committees', 'party_history', 'leaves'],
    }),
    {
      found: true,
      member: {
        id: '22',
        name: 'Órgão Fictício',
        status: 'outside_current_exercise',
        education: ['Ciência Fictícia'],
        mandates: [
          {
            exercises: [{ id: '26' }, { id: '27', to: '2042-04-01' }],
            legislatures: [{ legislature: 56 }],
          },
        ],
        sections: {
          committees: [{ id: '2', sigla: 'EX' }],
          party_history: [{ id: '7', sigla: 'YZ' }],
          leaves: [],
        },
      },
    },
    ['outside_current_exercise', 'Ciência Fictícia', '2042-04-01', 'committees', 'leaves', 'YZ'],
  );
});

it.each([
  {
    label: 'published courses and qualifications',
    academic: {
      HistoricoAcademico: {
        Curso: [
          {
            NomeCurso: 'Curso Técnico',
            GrauInstrucao: 'Ensino médio',
            Estabelecimento: 'Escola Fictícia',
          },
          { NomeCurso: 'Metalurgia', Estabelecimento: 'Instituto Fictício' },
        ],
      },
    },
    education: [
      'Curso Técnico',
      'Ensino médio',
      'Escola Fictícia',
      'Metalurgia',
      'Instituto Fictício',
    ],
  },
  {
    label: 'explicitly empty courses',
    academic: { HistoricoAcademico: { Curso: null } },
    education: [],
  },
  {
    label: 'explicitly null academic history',
    academic: { HistoricoAcademico: null },
    education: [],
  },
  {
    label: 'missing course collection',
    academic: { HistoricoAcademico: {} },
    education: undefined,
  },
  {
    label: 'unrecognized history wrapper',
    academic: { Unexpected: { Curso: [] } },
    education: undefined,
  },
])('reports $label without treating changed data as empty', async ({ academic, education }) => {
  const url = `${senado}/senador/22`;
  upstream(
    route(url, { DetalheParlamentar: { Parlamentar: senateMember } }),
    route(`${url}/mandatos`, { MandatoParlamentar: { Parlamentar: { Mandatos: null } } }),
    route(`${url}/historicoAcademico`, {
      HistoricoAcademicoParlamentar: { Parlamentar: academic },
    }),
    route(`${senado}/senador/lista/atual`, {
      ListaParlamentarEmExercicio: { Parlamentares: null },
    }),
  );
  const result = await runToolContract(getMemberTool, { chamber: 'senado', id: '22' });
  const status = education === undefined ? 'unavailable' : 'ok';
  const rendered = success(
    result,
    {
      found: true,
      member: { section_coverage: expect.arrayContaining([{ section: 'education', status }]) },
    },
    [
      'education',
      status,
      ...(education === undefined ? ['supplementary sources were unavailable'] : education),
    ],
  );
  if (education === undefined) {
    expect(result.structuredContent).not.toHaveProperty('member.education');
  } else {
    expect(result.structuredContent).toHaveProperty('member.education', education);
    expect(rendered).not.toContain('supplementary sources were unavailable');
  }
});

it('keeps the core member when a requested section becomes unavailable', async () => {
  const url = `${camara}/deputados/21`;
  upstream(
    route(url, { dados: { id: 21, ultimoStatus: deputy } }),
    route(`${url}/profissoes`, {}, { status: 503, retryAfter: '0' }),
    route(`${url}/ocupacoes`, { dados: [] }),
  );
  const result = await runToolContract(getMemberTool, {
    chamber: 'camara',
    id: '21',
    sections: ['professions', 'occupations'],
  });
  success(
    result,
    {
      found: true,
      member: {
        name: deputy.nome,
        sections: { occupations: [] },
        section_coverage: [
          { section: 'professions', status: 'unavailable' },
          { section: 'occupations', status: 'ok' },
        ],
      },
      notice: expect.stringContaining('professions'),
    },
    [deputy.nome, 'professions', 'occupations', 'unavailable'],
  );
  expect(result.structuredContent).not.toHaveProperty('member.sections.professions');
});

it('distinguishes a confirmed miss from an invalid section request', async () => {
  const http = upstream(route(`${camara}/deputados/23`, {}, { status: 404 }));
  success(
    await runToolContract(getMemberTool, { chamber: 'camara', id: '23' }),
    {
      found: false,
      guidance: expect.stringContaining('brparl_search_members'),
    },
    ['brparl_search_members', 'false'],
  );
  for (const sections of [['leaves'], ['committees', 'committees']] as const) {
    const invalid = await runToolContract(getMemberTool, {
      chamber: 'camara',
      id: '23',
      sections: [...sections],
    });
    expect(invalid.isError).toBe(true);
    expect(wireText(invalid)).toMatch(/section/iu);
  }
  expect(http.calls).toHaveLength(1);
});
