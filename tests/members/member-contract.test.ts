/** Member roster and profile contracts with synthetic official wire shapes. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { getMemberTool } from '@/mcp-server/tools/definitions/get-member.tool.js';
import { searchMembersTool } from '@/mcp-server/tools/definitions/search-members.tool.js';
import { camara, route, senado, success, upstream, wireText } from './contract-fixtures.js';
import {
  pachecoAcademic,
  pachecoDetail,
  pachecoMandates,
  paimAcademic,
  paimDetail,
  unknownSenatorDetail,
} from './senado-member-captures.js';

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

afterEach(() => vi.useRealTimers());

function currentCalendar() {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-03T01:00:00Z'));
  return route(`${camara}/legislaturas`, {
    dados: [{ id: 57, dataInicio: '2023-02-01', dataFim: '2027-01-31' }],
  });
}

it('uses legislature-only filters for a historical Câmara roster', async () => {
  const http = upstream(
    route(
      `${camara}/deputados`,
      {
        dados: [
          { ...deputy, situacao: 'Exercício' },
          { ...deputy, siglaPartido: 'YZ', situacao: 'Vacância' },
        ],
      },
      { total: 2 },
    ),
  );
  const result = await runToolContract(searchMembersTool, { chamber: 'camara', legislature: 56 });
  success(
    result,
    {
      items: [
        { id: '21', legislature: 56, party: 'EX', parties: ['EX', 'YZ'], status: 'Exercício' },
      ],
      total: 1,
      next_offset: null,
    },
    ['Deputada Sintética', 'EX', 'YZ', 'parties', 'Exercício'],
  );
  expect(http.calls).toHaveLength(1);
  const query = new URL(http.calls[0]!.request.url).searchParams;
  expect(query.get('idLegislatura')).toBe('56');
  expect(query.has('dataInicio')).toBe(false);
  expect(query.has('dataFim')).toBe(false);
  expect(wireText(result)).not.toContain('"status" ` ` "in_office"');
});

it('merges IDs across source pages before applying the caller offset and coverage', async () => {
  const path = `${camara}/deputados`;
  const first = Array.from({ length: 100 }, (_, index) => ({ ...deputy, id: index + 1 }));
  upstream(
    route(
      path,
      { dados: first, links: [{ rel: 'next', href: '?pagina=2&itens=100' }] },
      { total: 103, query: { idLegislatura: '56', pagina: '1' } },
    ),
    route(
      path,
      {
        dados: [
          { ...deputy, id: 100 },
          { ...deputy, id: 100, siglaPartido: 'YZ' },
          { ...deputy, id: 101 },
        ],
      },
      { total: 103, query: { idLegislatura: '56', pagina: '2' } },
    ),
    route(`${senado}/senador/lista/legislatura/56`, {
      ListaParlamentarLegislatura: { Parlamentares: { Parlamentar: senateMember } },
    }),
  );
  success(
    await runToolContract(searchMembersTool, { legislature: 56, offset: 99, limit: 2 }),
    {
      items: [
        { id: '100', party: 'EX', parties: ['EX', 'YZ'] },
        { id: '101', party: 'EX', parties: ['EX'] },
      ],
      total: 102,
      next_offset: 101,
      coverage: [
        { chamber: 'camara', total: 101 },
        { chamber: 'senado', total: 1 },
      ],
    },
    ['"id" ` ` "100"', '"id" ` ` "101"', 'parties', 'YZ'],
  );
  success(
    await runToolContract(searchMembersTool, { legislature: 56, offset: 101, limit: 200 }),
    {
      items: [{ id: '22', chamber: 'senado' }],
      total: 102,
      limit: 100,
      next_offset: null,
    },
    ['Órgão Fictício', '"limit" ` ` 100'],
  );
  success(
    await runToolContract(searchMembersTool, { chamber: 'camara', legislature: 56, offset: 101 }),
    { items: [], total: 101, next_offset: null },
    ['"items" ` ` []', '"next_offset" ` ` null'],
  );
});

it('rejects a schema-invalid legislature before loading a roster or calendar', async () => {
  const http = upstream();
  const result = await runToolContract(searchMembersTool, { chamber: 'camara', legislature: 0 });
  expect(result.structuredContent).toMatchObject({
    error: { code: -32602, data: { reason: 'invalid_arguments' } },
  });
  expect(wireText(result)).toContain('invalid_arguments');
  expect(http.calls).toHaveLength(0);
});

it('returns the current legislature and recovery on an in-office scope conflict', async () => {
  const http = upstream(currentCalendar());
  const result = await runToolContract(searchMembersTool, {
    chamber: 'camara',
    legislature: 55,
    in_office: true,
  });
  const hint =
    'Omit legislature, set it to 57, or set in_office to false for the historical roster.';
  expect(result.structuredContent).toMatchObject({
    error: {
      code: -32007,
      message:
        'in_office=true requires the current legislature. Omit legislature or use the current value.',
      data: { legislature: 57, reason: 'legislature_not_current', recovery: { hint } },
    },
  });
  expect(wireText(result)).toContain('legislature_not_current');
  expect(wireText(result)).toContain(hint);
  expect(http.calls.map(({ request }) => new URL(request.url).pathname)).toEqual([
    '/api/v2/legislaturas',
  ]);
});

it('pages through the Brasília-day exercise roster with omitted or explicit current legislature', async () => {
  const url = `${camara}/deputados`;
  const first = Array.from({ length: 100 }, (_, index) => ({ ...deputy, id: index + 1 }));
  const currentFilters = { dataInicio: '2026-12-02', dataFim: '2026-12-02', siglaUf: 'AC' };
  const http = upstream(
    currentCalendar(),
    route(url, { dados: [] }, { total: 0, query: { nome: 'missing' } }),
    route(
      url,
      {
        dados: [
          { ...deputy, id: 220587 },
          { ...deputy, id: 220587, siglaPartido: 'YZ' },
        ],
      },
      {
        total: 2,
        query: { idLegislatura: '57' },
      },
    ),
    route(
      url,
      { dados: first, links: [{ rel: 'next', href: '?pagina=2&itens=100' }] },
      {
        total: 102,
        query: { ...currentFilters, pagina: '1' },
      },
    ),
    route(
      url,
      {
        dados: [
          { ...deputy, id: 101 },
          { ...deputy, id: 102 },
        ],
      },
      {
        total: 102,
        query: { ...currentFilters, pagina: '2' },
      },
    ),
  );
  const input = { chamber: 'camara', state: 'AC', in_office: true } as const;
  success(
    await runToolContract(searchMembersTool, { ...input, offset: 99, limit: 2 }),
    {
      items: [
        { id: '100', status: 'in_office', legislature: 57 },
        { id: '101', status: 'in_office', legislature: 57 },
      ],
      total: 102,
      next_offset: 101,
    },
    ['"id" ` ` "100"', '"id" ` ` "101"', '"in_office"'],
  );
  success(
    await runToolContract(searchMembersTool, {
      ...input,
      legislature: 57,
      offset: 101,
      limit: 200,
    }),
    {
      items: [{ id: '102', status: 'in_office', legislature: 57 }],
      total: 102,
      limit: 100,
      next_offset: null,
    },
    ['"id" ` ` "102"', '"limit" ` ` 100'],
  );
  for (const [extra, total] of [
    [{ offset: 103 }, 102],
    [{ name: 'missing' }, 0],
  ] as const) {
    success(
      await runToolContract(searchMembersTool, { ...input, ...extra }),
      { items: [], total, next_offset: null },
      ['"items" ` ` []', '"next_offset" ` ` null'],
    );
  }
  const queries = http.calls
    .map(({ request }) => new URL(request.url))
    .filter(({ pathname }) => pathname.endsWith('/deputados'))
    .map(({ searchParams }) => searchParams);
  expect(queries.map((query) => query.get('pagina'))).toEqual(['1', '2', '1', '2', '1', '1']);
  for (const query of queries) {
    expect(query.get('dataInicio')).toBe('2026-12-02');
    expect(query.get('dataFim')).toBe('2026-12-02');
    expect(query.has('idLegislatura')).toBe(false);
  }
});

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
        { id: '25', chamber: 'camara', parties: ['EX'] },
        { id: '22', chamber: 'senado', state: 'AC' },
      ],
      total: 3,
      next_offset: null,
      notice: expect.stringContaining('later affiliation'),
    },
    ['Segunda Sintética', 'Órgão Fictício', 'later affiliation', 'next_offset', 'parties'],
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

it('treats a whitespace-only name as an omitted filter', async () => {
  const http = upstream(
    route(`${senado}/senador/lista/legislatura/56`, {
      ListaParlamentarLegislatura: { Parlamentares: { Parlamentar: senateMember } },
    }),
  );
  success(
    await runToolContract(searchMembersTool, { chamber: 'senado', legislature: 56, name: ' \t ' }),
    { items: [{ chamber: 'senado', id: '22' }], total: 1 },
    ['Órgão Fictício'],
  );
  expect(http.calls).toHaveLength(1);
});

const nameEmptyHint =
  'Pass letters from the parliamentary name, or omit name to list every member.';
const acute = String.fromCodePoint(0x301);
const dotBelow = String.fromCodePoint(0x323);

it.each([
  { chamber: 'senado', name: acute },
  { chamber: 'senado', name: `${acute} ${dotBelow}` },
  { chamber: 'camara', name: acute },
  { chamber: 'both', name: acute + acute },
] as const)(
  'rejects a $chamber name that folds to nothing before any upstream call',
  async ({ chamber, name }) => {
    const http = upstream(
      route(`${senado}/senador/lista/legislatura/56`, {
        ListaParlamentarLegislatura: { Parlamentares: { Parlamentar: senateMember } },
      }),
      route(`${camara}/deputados`, { dados: [deputy] }, { total: 1 }),
    );
    const result = await runToolContract(searchMembersTool, { chamber, legislature: 56, name });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.ValidationError,
        data: { reason: 'name_empty', recovery: { hint: nameEmptyHint } },
      },
    });
    expect(wireText(result)).toContain('name_empty');
    expect(wireText(result)).toContain(nameEmptyHint);
    expect(http.calls).toHaveLength(0);
  },
);

it('bounds the CPU time of the name guard', async () => {
  const http = upstream();
  const start = process.threadCpuUsage();
  const result = await runToolContract(searchMembersTool, {
    legislature: 56,
    name: (acute + dotBelow).repeat(40_000),
  });
  const elapsed = process.threadCpuUsage(start);
  expect(result.structuredContent).toMatchObject({ error: { data: { reason: 'name_empty' } } });
  expect((elapsed.user + elapsed.system) / 1000).toBeLessThan(1000);
  expect(http.calls).toHaveLength(0);
}, 0);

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
        { nome: deputy.nome, siglaPartido: 'YZ', idLegislatura: 56, dataHora: '2042-03-01' },
        { nome: deputy.nome, siglaPartido: 'ZZ', idLegislatura: 56 },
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
            { party: 'ZZ', legislature: 56 },
          ],
          party_history: [
            { sigla: 'EX', legislature: 56, observed_at: '2042-02-01' },
            { sigla: 'YZ', legislature: 56, observed_at: '2042-03-01' },
            { sigla: 'ZZ', legislature: 56 },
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
      'observed_at',
      'ZZ',
      'Comissão exemplo',
      'Pesquisadora',
      'Docente',
      'Cidade fictícia, AC',
      `![Photo](<${photo}>)`,
    ],
  );
  expect(result.structuredContent).not.toHaveProperty('member.sections.party_history.0.from');
  for (const privateValue of ['PRIVATE-CPF-SENTINEL', 'private@example.invalid']) {
    expect(rendered).not.toContain(privateValue);
    expect(JSON.stringify(result.structuredContent)).not.toContain(privateValue);
  }
});

it('reads dated Câmara committee history across source pages and keeps distinct assignments', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-03T01:00:00Z'));
  const url = `${camara}/deputados/21`;
  const path = `${url}/orgaos`;
  const first = { idOrgao: 3, titulo: 'Titular', dataInicio: '2021-01-01', dataFim: '2021-03-01' };
  const second = { ...first, titulo: 'Suplente', dataInicio: '2021-03-02', dataFim: null };
  const dataFim = '2026-12-02';
  const http = upstream(
    route(url, { dados: { id: 21, ultimoStatus: deputy } }),
    route(
      path,
      {
        dados: Array.from({ length: 100 }, () => first),
        links: [{ rel: 'next', href: '?pagina=2&itens=100' }],
      },
      { total: 102, query: { dataFim, pagina: '1' } },
    ),
    route(path, { dados: [first, second] }, { total: 102, query: { dataFim, pagina: '2' } }),
    route(path, { dados: [] }, { total: 0 }),
  );
  const result = await runToolContract(getMemberTool, {
    chamber: 'camara',
    id: '21',
    sections: ['committees'],
  });
  success(
    result,
    {
      sources: [url, `${path}?dataFim=${dataFim}`],
      member: {
        section_coverage: [{ section: 'committees', status: 'ok' }],
        sections: {
          committees: [
            { id: '3', participation: 'Titular', from: '2021-01-01', to: '2021-03-01' },
            { id: '3', participation: 'Suplente', from: '2021-03-02' },
          ],
        },
      },
    },
    ['Titular', 'Suplente', '2021-01-01', '2021-03-02', `dataFim=${dataFim}`],
  );
  expect(
    http.calls.slice(1).map(({ request }) => {
      const query = new URL(request.url).searchParams;
      return [query.get('dataFim'), query.get('dataInicio'), query.get('pagina')];
    }),
  ).toEqual([
    [dataFim, null, '1'],
    [dataFim, null, '2'],
  ]);
});

it.each([false, true])(
  'only reports an empty committee history when all pages are available (late page loss: %s)',
  async (latePageLoss) => {
    const url = `${camara}/deputados/21`;
    const path = `${url}/orgaos`;
    upstream(
      route(url, { dados: { id: 21, ultimoStatus: deputy } }),
      route(
        path,
        latePageLoss
          ? {
              dados: Array.from({ length: 100 }, () => ({ idOrgao: 3 })),
              links: [{ rel: 'next', href: '?pagina=2&itens=100' }],
            }
          : { dados: [] },
        { total: latePageLoss ? 101 : 0, query: { pagina: '1' } },
      ),
      route(path, {}, { status: 404, query: { pagina: '2' } }),
    );
    const result = await runToolContract(getMemberTool, {
      chamber: 'camara',
      id: '21',
      sections: ['committees'],
    });
    const status = latePageLoss ? 'unavailable' : 'ok';
    success(
      result,
      {
        found: true,
        member: { section_coverage: [{ section: 'committees', status }] },
      },
      ['committees', status],
    );
    if (latePageLoss) {
      expect(result.structuredContent).not.toHaveProperty('member.sections.committees');
      expect(wireText(result)).toContain('supplementary sources were unavailable (committees)');
    } else {
      expect(result.structuredContent).toHaveProperty('member.sections.committees', []);
    }
  },
);

it('pages distinct Senado assignments while retaining supplementary failure notices', async () => {
  const url = `${senado}/senador/22`;
  const rows = Array.from({ length: 227 }, (_, i) => ({
    IdentificacaoComissao: { CodigoComissao: 2, SiglaComissao: 'EX' },
    DescricaoParticipacao: `Role-${i}`,
  }));
  upstream(
    route(url, { DetalheParlamentar: { Parlamentar: senateMember } }),
    route(`${url}/comissoes`, {
      MembroComissaoParlamentar: {
        Parlamentar: {
          MembroComissoes: { Comissao: [rows[0], ...rows] },
        },
      },
    }),
    route(`${senado}/senador/lista/atual`, {
      ListaParlamentarEmExercicio: { Parlamentares: null },
    }),
    ...['mandatos', 'historicoAcademico', 'licencas'].map((path) =>
      route(`${url}/${path}`, {}, { status: 404 }),
    ),
  );
  const selector = getMemberTool.input.parse({
    chamber: 'senado',
    id: '22',
    sections: ['committees', 'leaves'],
  });
  const first = await runToolContract(getMemberTool, selector);
  success(first, { notice: expect.stringContaining('227') }, [
    'list_offset=25',
    '227',
    'unavailable',
    'Role-24',
  ]);
  expect(first.structuredContent).toHaveProperty('member.sections.committees.length', 25);
  expect(first.structuredContent).not.toHaveProperty('has_more');
  expect(wireText(first)).not.toContain('has_more');
  const next = await runToolContract(getMemberTool, {
    ...selector,
    list_limit: 555,
    list_offset: 25,
  });
  success(next, { notice: expect.stringContaining('list_offset=125') }, [
    'capped at 100',
    'list_offset=125',
    'Role-25',
    'Role-124',
  ]);
  success(next, { has_more: true }, ['has_more']);
  const past = await runToolContract(getMemberTool, { ...selector, list_offset: 250 });
  success(
    past,
    { member: { sections: { committees: [] } }, notice: expect.stringContaining('227') },
    ['227', 'unavailable'],
  );
  expect(wireText(past)).not.toContain('list_offset=');
  success(past, { has_more: false }, ['has_more']);
});

it('reports committee continuation only for explicitly paged requested sections', async () => {
  const url = `${camara}/deputados/21`;
  upstream(
    route(url, { dados: { id: 21, ultimoStatus: deputy } }),
    route(`${url}/orgaos`, {}, { status: 404 }),
  );
  const selector = { chamber: 'camara', id: '21', list_offset: 0 } as const;
  const omitted = await runToolContract(getMemberTool, selector);
  expect(omitted.structuredContent).not.toHaveProperty('has_more');
  const unavailable = await runToolContract(getMemberTool, {
    ...selector,
    sections: ['committees'],
  });
  success(unavailable, { has_more: null }, ['has_more', 'unavailable']);
  expect(wireText(unavailable)).not.toContain('total.');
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
        Parlamentar: {
          Codigo: '22',
          HistoricoAcademico: { Curso: { NomeCurso: 'Ciência Fictícia' } },
        },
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
              DataDesfiliacao: '2042-03-01',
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
          party_history: [{ id: '7', sigla: 'YZ', from: '2042-01-01', to: '2042-03-01' }],
          leaves: [],
        },
      },
    },
    [
      'outside_current_exercise',
      'Ciência Fictícia',
      '2042-04-01',
      'committees',
      'leaves',
      'YZ',
      '2042-01-01',
      '2042-03-01',
    ],
  );
});

it.each([
  {
    label: 'published courses and qualifications',
    academic: {
      Codigo: '022',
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
    academic: { Codigo: '022', HistoricoAcademico: { Curso: null } },
    education: [],
  },
  {
    label: 'explicitly null academic history',
    academic: { Codigo: '022', HistoricoAcademico: null },
    education: [],
  },
  {
    label: 'an omitted academic history for the requested senator',
    academic: { Codigo: '022', Nome: 'Órgão Fictício' },
    education: [],
  },
  {
    label: 'missing course collection',
    academic: { Codigo: '022', HistoricoAcademico: {} },
    education: undefined,
  },
  {
    label: 'unrecognized history wrapper',
    academic: { Codigo: '022', Unexpected: { Curso: [] } },
    education: undefined,
  },
  {
    label: 'an omitted academic history without a senator code',
    academic: { Nome: 'Órgão Fictício' },
    education: undefined,
  },
  {
    label: 'an omitted academic history for another senator',
    academic: { Codigo: '23', Nome: 'Outro Fictício' },
    education: undefined,
  },
  {
    label: 'courses published for another senator',
    academic: { Codigo: '23', HistoricoAcademico: { Curso: { NomeCurso: 'Outro curso' } } },
    education: undefined,
  },
  {
    label: 'a null academic history without a senator code',
    academic: { HistoricoAcademico: null },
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

it.each([
  {
    id: '5732',
    detail: pachecoDetail,
    mandates: pachecoMandates,
    academic: pachecoAcademic,
    education: [],
  },
  {
    id: '825',
    detail: paimDetail,
    mandates: { MandatoParlamentar: { Parlamentar: { Mandatos: null } } },
    academic: paimAcademic,
    education: [
      'Ginásio',
      'Ginásio Sta. Catarina',
      'Metalurgia',
      'Serviço Nacional de Aprendizado Industrial (SENAI)',
    ],
  },
])(
  'reads the published academic history of senator $id',
  async ({ id, detail, mandates, academic, education }) => {
    const url = `${senado}/senador/${id}`;
    upstream(
      route(url, detail),
      route(`${url}/mandatos`, mandates),
      route(`${url}/historicoAcademico`, academic),
      route(`${senado}/senador/lista/atual`, {
        ListaParlamentarEmExercicio: { Parlamentares: null },
      }),
    );
    const result = await runToolContract(getMemberTool, { chamber: 'senado', id });
    const rendered = success(
      result,
      {
        found: true,
        member: {
          id,
          education,
          section_coverage: [
            { section: 'mandates', status: 'ok' },
            { section: 'education', status: 'ok' },
            { section: 'exercise', status: 'ok' },
          ],
        },
      },
      ['education', ...education],
    );
    expect(result.structuredContent).not.toHaveProperty('notice');
    expect(rendered).not.toContain('supplementary sources were unavailable');
  },
);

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

it('returns found false for an ID the Senado never issued without reading any other source', async () => {
  const url = `${senado}/senador/99999999`;
  const http = upstream({
    ...route(url, unknownSenatorDetail),
    respond: Response.json(unknownSenatorDetail, { headers: { 'cache-control': 'max-age=300' } }),
  });
  for (let call = 1; call <= 2; call++) {
    const result = await runToolContract(getMemberTool, {
      chamber: 'senado',
      id: '99999999',
      sections: ['committees', 'party_history', 'leaves'],
    });
    success(
      result,
      {
        found: false,
        sources: [url],
        coverage: [{ chamber: 'senado', status: 'ok', total: 0 }],
        guidance:
          'Call brparl_search_members with the chamber, name, and legislature to find the member ID.',
      },
      ['brparl_search_members', '"found" ` ` false'],
    );
    expect(result.structuredContent).not.toHaveProperty('member');
    expect(result.structuredContent).not.toHaveProperty('notice');
    expect(http.calls.map(({ request }) => request.url)).toEqual(Array(call).fill(url));
  }
});

it.each([
  { label: 'a body without the detail envelope', body: { Unexpected: {} } },
  { label: 'a null detail envelope', body: { DetalheParlamentar: null } },
  { label: 'a null member record', body: { DetalheParlamentar: { Parlamentar: null } } },
  {
    label: 'a profile for another senator',
    body: {
      DetalheParlamentar: {
        Parlamentar: { IdentificacaoParlamentar: { ...senator, CodigoParlamentar: '23' } },
      },
    },
  },
])('reports $label as an unavailable Senado profile', async ({ body }) => {
  const http = upstream(route(`${senado}/senador/22`, body));
  const result = await runToolContract(getMemberTool, { chamber: 'senado', id: '22' });
  expect(result.isError).toBe(true);
  expect(result.structuredContent).toMatchObject({
    error: {
      code: JsonRpcErrorCode.ServiceUnavailable,
      data: { reason: 'upstream_shape_error', retryable: false },
    },
  });
  expect(http.calls).toHaveLength(1);
});

it('validates party and state filters on brparl_search_members and treats blanks as omitted', async () => {
  const http = upstream(
    route(`${senado}/senador/lista/legislatura/56`, {
      ListaParlamentarLegislatura: { Parlamentares: { Parlamentar: senateMember } },
    }),
  );
  for (const [filters, reason] of [
    [{ state: 'XX' }, 'state_format'],
    [{ state: 'São Paulo' }, 'state_format'],
    [{ party: acute }, 'party_empty'],
  ] as const) {
    const invalid = await runToolContract(searchMembersTool, {
      chamber: 'senado',
      legislature: 56,
      ...filters,
    });
    expect(invalid).toMatchObject({
      isError: true,
      structuredContent: {
        error: { code: JsonRpcErrorCode.ValidationError, data: { reason } },
      },
    });
    expect(wireText(invalid)).toContain(reason);
  }
  expect(http.calls).toHaveLength(0);

  success(
    await runToolContract(searchMembersTool, {
      chamber: 'senado',
      legislature: 56,
      party: '   ',
      state: ' \t ',
    }),
    { items: [{ chamber: 'senado', id: '22' }], total: 1 },
    ['Órgão Fictício'],
  );
  expect(http.calls).toHaveLength(1);
});

it('preserves real partial member section rows including undeclared profession and state-only external mandate', async () => {
  const url209787 = `${camara}/deputados/209787`;
  const url74079 = `${camara}/deputados/74079`;
  upstream(
    route(url209787, { dados: { id: 209787, ultimoStatus: { ...deputy, id: 209787 } } }),
    route(`${url209787}/profissoes`, {
      dados: [
        {
          dataHora: '2023-08-08T12:49',
          codTipoProfissao: 887,
          titulo: 'Profissão não declarada',
        },
      ],
    }),
    route(url74079, { dados: { id: 74079, ultimoStatus: { ...deputy, id: 74079 } } }),
    route(`${url74079}/mandatosExternos`, {
      dados: [
        {
          cargo: 'Vereador(a)',
          siglaUf: 'PA',
          municipio: 'Belém',
          anoInicio: '1989',
          anoFim: '1991',
          siglaPartidoEleicao: 'PMDB',
        },
        {
          cargo: 'Deputado(a) Estadual',
          siglaUf: 'PA',
          municipio: null,
          anoInicio: '1991',
          anoFim: '1995',
          siglaPartidoEleicao: 'PMDB',
        },
      ],
    }),
  );

  success(
    await runToolContract(getMemberTool, {
      chamber: 'camara',
      id: '209787',
      sections: ['professions'],
    }),
    {
      found: true,
      member: {
        sections: { professions: [{ name: 'Profissão não declarada', code: '887' }] },
        section_coverage: [{ section: 'professions', status: 'ok' }],
      },
    },
    ['Profissão não declarada', '887'],
  );

  success(
    await runToolContract(getMemberTool, {
      chamber: 'camara',
      id: '74079',
      sections: ['external_mandates'],
    }),
    {
      found: true,
      member: {
        sections: {
          external_mandates: [
            { office: 'Vereador(a)', constituency: 'Belém, PA', from: '1989', to: '1991' },
            { office: 'Deputado(a) Estadual', constituency: 'PA', from: '1991', to: '1995' },
          ],
        },
        section_coverage: [{ section: 'external_mandates', status: 'ok' }],
      },
    },
    ['Belém, PA', 'Deputado(a) Estadual', '"constituency" ` ` "PA"'],
  );
});

it('drops all-null and all-blank placeholder rows across all six all-optional member sections while preserving populated rows', async () => {
  const camaraPlaceholder = {
    titulo: null,
    entidade: null,
    entidadeUF: null,
    entidadePais: null,
    anoInicio: null,
    anoFim: null,
  };
  const url209787 = `${camara}/deputados/209787`;
  const url74079 = `${camara}/deputados/74079`;
  const urlSen = `${senado}/senador/22`;
  const http = upstream(
    route(url209787, { dados: { id: 209787, ultimoStatus: { ...deputy, id: 209787 } } }),
    route(`${url209787}/ocupacoes`, { dados: [camaraPlaceholder] }),
    route(url74079, { dados: { id: 74079, ultimoStatus: { ...deputy, id: 74079 } } }),
    route(`${url74079}/ocupacoes`, {
      dados: [
        camaraPlaceholder,
        {
          titulo: '   ',
          entidade: '',
          entidadeUF: null,
          entidadePais: null,
          anoInicio: '   ',
          anoFim: '\t',
        },
      ],
    }),
    route(`${url74079}/profissoes`, {
      dados: [
        { titulo: null, codTipoProfissao: null },
        { titulo: '   ', codTipoProfissao: null },
        { titulo: 'Advogado', codTipoProfissao: null },
      ],
    }),
    route(`${url74079}/mandatosExternos`, {
      dados: [
        {
          cargo: null,
          municipio: null,
          siglaUf: null,
          siglaPartidoEleicao: null,
          anoInicio: '  ',
          anoFim: null,
        },
        {
          cargo: null,
          municipio: null,
          siglaUf: 'PA',
          siglaPartidoEleicao: null,
          anoInicio: null,
          anoFim: null,
        },
      ],
    }),
    route(`${url74079}/historico`, {
      dados: [
        {
          idLegislatura: null,
          nome: null,
          siglaPartido: null,
          siglaUf: null,
          situacao: null,
          dataHora: null,
          data: null,
        },
        {
          idLegislatura: null,
          nome: null,
          siglaPartido: null,
          siglaUf: null,
          situacao: 'Exercício',
          dataHora: null,
          data: null,
        },
      ],
    }),
    route(urlSen, { DetalheParlamentar: { Parlamentar: senateMember } }),
    route(`${urlSen}/mandatos`, { MandatoParlamentar: { Parlamentar: { Mandatos: null } } }),
    route(`${urlSen}/historicoAcademico`, {
      HistoricoAcademicoParlamentar: { Parlamentar: { Codigo: '22', HistoricoAcademico: null } },
    }),
    route(`${senado}/senador/lista/atual`, {
      ListaParlamentarEmExercicio: { Parlamentares: null },
    }),
    route(`${urlSen}/filiacoes`, {
      FiliacaoParlamentar: {
        Parlamentar: {
          Filiacoes: {
            Filiacao: [
              {
                Partido: { CodigoPartido: null, SiglaPartido: null, NomePartido: null },
                DataFiliacao: null,
                DataDesfiliacao: '   ',
              },
              {
                Partido: { CodigoPartido: null, SiglaPartido: 'EX', NomePartido: null },
                DataFiliacao: null,
                DataDesfiliacao: null,
              },
            ],
          },
        },
      },
    }),
    route(`${urlSen}/licencas`, {
      LicencaParlamentar: {
        Parlamentar: {
          Licencas: {
            Licenca: [
              {
                Codigo: null,
                DescricaoTipoAfastamento: null,
                SiglaTipoAfastamento: '  ',
                DataInicio: null,
                DataFim: null,
                DataInicioPrevista: null,
                DataFimPrevista: null,
              },
              {
                Codigo: null,
                DescricaoTipoAfastamento: null,
                SiglaTipoAfastamento: null,
                DataInicio: null,
                DataFim: null,
                DataInicioPrevista: '2025-05-01',
                DataFimPrevista: null,
              },
            ],
          },
        },
      },
    }),
  );

  // Captured Câmara 209787 occupations: single all-null object -> [] with ok coverage, 2 upstream calls.
  const occ209787 = await runToolContract(getMemberTool, {
    chamber: 'camara',
    id: '209787',
    sections: ['occupations'],
  });
  const rendered209787 = success(
    occ209787,
    {
      found: true,
      member: {
        sections: { occupations: [] },
        section_coverage: [{ section: 'occupations', status: 'ok' }],
      },
    },
    ['"occupations" ` ` []'],
  );
  expect(rendered209787).not.toContain('{}');
  expect(http.calls).toHaveLength(2);

  // Câmara 74079: all-null & whitespace-year placeholders dropped across all 4 Câmara sections.
  const camara74079 = await runToolContract(getMemberTool, {
    chamber: 'camara',
    id: '74079',
    sections: ['occupations', 'professions', 'external_mandates', 'history'],
  });
  const rendered74079 = success(
    camara74079,
    {
      found: true,
      member: {
        sections: {
          occupations: [],
          professions: [{ name: 'Advogado' }],
          external_mandates: [{ constituency: 'PA' }],
          history: [{ status: 'Exercício' }],
        },
        section_coverage: [
          { section: 'occupations', status: 'ok' },
          { section: 'professions', status: 'ok' },
          { section: 'external_mandates', status: 'ok' },
          { section: 'history', status: 'ok' },
        ],
      },
    },
    ['"occupations" ` ` []', 'Advogado', '"constituency" ` ` "PA"', 'Exercício'],
  );
  expect(rendered74079).not.toContain('{}');

  // Senado: all-null/blank placeholders dropped across party_history and leaves while partial rows survive.
  const senado22 = await runToolContract(getMemberTool, {
    chamber: 'senado',
    id: '22',
    sections: ['party_history', 'leaves'],
  });
  const renderedSen = success(
    senado22,
    {
      found: true,
      member: {
        sections: {
          party_history: [{ sigla: 'EX' }],
          leaves: [{ planned_from: '2025-05-01' }],
        },
        section_coverage: expect.arrayContaining([
          { section: 'party_history', status: 'ok' },
          { section: 'leaves', status: 'ok' },
        ]),
      },
    },
    ['"sigla" ` ` "EX"', '2025-05-01'],
  );
  expect(renderedSen).not.toContain('{}');
});
