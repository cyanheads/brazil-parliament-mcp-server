/**
 * @fileoverview Bill search filters and exact selectors through the MCP tool contract.
 * @module tests/bills/bill-selectors.test
 */
import { z } from '@cyanheads/mcp-ts-core';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect, it } from 'vitest';
import { getBillTool } from '@/mcp-server/tools/definitions/get-bill.tool.js';
import { getVoteTool } from '@/mcp-server/tools/definitions/get-vote.tool.js';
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

const propositions = `${camara}/proposicoes`;
const processes = `${senado}/processo`;
const bill = { id: 801, siglaTipo: 'PL', numero: 2338, ano: 2023 };
const report = { id: 802, siglaTipo: 'PRL', numero: 2, ano: 0 };

it('keeps quoted Câmara name search and treats blank date endpoints as omitted', async () => {
  upstream(route(propositions, { dados: [bill] }, { query: { autor: '"Maria"' }, total: 1 }));
  const result = await runToolContract(searchBillsTool, {
    chamber: 'camara',
    author: ' Maria ',
    start_date: ' ',
    end_date: '',
  });
  success(
    result,
    {
      items: [{ identifier: 'PL 2338/2023' }],
      coverage: [{ chamber: 'camara', status: 'ok', total: 1 }],
    },
    ['PL 2338/2023'],
  );
});

it('retains mixed Câmara rows, detail and related records with year zero', async () => {
  const mock = upstream(
    route(propositions, { dados: [bill, report] }, { total: 2 }),
    route(`${propositions}/802`, { dados: report }),
    route(`${propositions}/802/autores`, { dados: [] }),
    route(`${propositions}/802/tramitacoes`, { dados: [] }),
    route(`${propositions}/802/relacionadas`, {
      dados: [bill, { ...report, id: 803, ano: '0' }],
    }),
    route(`${propositions}/802/votacoes`, { dados: [] }),
  );
  const result = await runToolContract(searchBillsTool, { chamber: 'camara', offset: 1, limit: 1 });
  success(
    result,
    { items: [{ id: '802', identifier: 'camara:802', type: 'PRL' }], total: 2, next_offset: null },
    ['camara:802'],
  );

  for (const selector of [
    { identifier: 'camara:802' },
    { chamber: 'camara', id: '802' },
  ] as const) {
    success(
      await runToolContract(getBillTool, selector),
      {
        stages: [
          {
            identifier: 'camara:802',
            related_bills: [
              { identifier: 'PL 2338/2023' },
              { identifier: 'camara:803', type: 'PRL' },
            ],
            section_coverage: { related_bills: { status: 'ok', total: 2 } },
          },
        ],
      },
      ['camara:802', 'camara:803', 'PRL'],
    );
  }
  success(
    await runToolContract(searchVotesTool, { bill: 'camara:802' }),
    {
      total: 0,
      coverage: [
        { chamber: 'camara', status: 'ok', applied_scope: { bill: 'camara:802' } },
        { chamber: 'senado', status: 'unsupported_filter' },
      ],
    },
    ['camara:802', 'unsupported_filter'],
  );
  expect(mock.calls.map(({ request }) => new URL(request.url).pathname)).toContain(
    '/api/v2/proposicoes/802/votacoes',
  );
  const invalid = await runToolContract(searchVotesTool, { chamber: 'senado', bill: 'camara:802' });
  expect(invalid.structuredContent).toMatchObject({ error: { code: -32007 } });
  expect(wireText(invalid)).toContain('Use Câmara scope');
});

it('keeps the exact-detail identity guard for a year-zero bill', async () => {
  upstream(route(`${propositions}/802`, { dados: { ...report, id: 803 } }));
  const result = await runToolContract(getBillTool, { identifier: 'camara:802' });
  expect(result.structuredContent).toMatchObject({ error: { code: -32000 } });
  expect(wireText(result)).toContain('differs from the requested bill ID');
});

it('gives exact-selector recovery when the Câmara proposition does not exist', async () => {
  const mock = upstream(route(`${propositions}/802`, {}, { status: 404 }));
  const result = await runToolContract(getBillTool, { identifier: ' CAMARA:000802 ' });
  success(
    result,
    {
      found: false,
      coverage: [
        {
          chamber: 'camara',
          status: 'not_found_under_known_numbers',
          identifiers_tried: ['camara:802'],
        },
      ],
      guidance: expect.stringContaining('exact Câmara identifier'),
    },
    ['camara:802', 'exact Câmara identifier'],
  );
  success(
    await runToolContract(searchVotesTool, { bill: 'camara:802' }),
    { total: 0, notice: expect.stringContaining('did not return a proposition for this exact ID') },
    ['did not return a proposition for this exact ID'],
  );
  expect(mock.calls.map(({ request }) => new URL(request.url).pathname)).toEqual([
    '/api/v2/proposicoes/802',
    '/api/v2/proposicoes/802',
  ]);
});

it('normalizes Câmara author and subject codes and preserves totals past the end', async () => {
  const mock = upstream(
    route(
      propositions,
      { dados: [bill] },
      {
        total: 1,
        query: { idDeputadoAutor: '25', codTema: '40' },
      },
    ),
  );
  success(
    await runToolContract(searchBillsTool, {
      chamber: 'camara',
      author_id: ' 0025 ',
      subject: '040',
      offset: 4,
      limit: 101,
    }),
    {
      items: [],
      total: 1,
      limit: 100,
      next_offset: null,
      coverage: [{ applied_scope: { author_id: '25', subject: '40' } }],
    },
    ['author_id', '25', 'subject', '40', 'capped'],
  );
  const invalid = await runToolContract(searchBillsTool, { subject: '40' });
  expect(invalid.structuredContent).toMatchObject({ error: { code: -32007 } });
  expect(wireText(invalid)).toContain('Select Câmara or Senado explicitly');
  expect(mock.calls).toHaveLength(1);
});

it('uses the Senado member and subject parameters without replacing its progress default', async () => {
  upstream(
    route(processes, [], {
      query: { codigoParlamentarAutor: '825', codAssuntoEspecifico: '146', tramitando: 'S' },
    }),
  );
  success(
    await runToolContract(searchBillsTool, {
      chamber: 'senado',
      author_id: '825',
      subject: '146',
    }),
    {
      total: 0,
      notice: expect.stringContaining('Check the author or subject code'),
      coverage: [
        {
          chamber: 'senado',
          status: 'ok',
          total: 0,
          applied_scope: { author_id: '825', subject: '146', in_progress: true },
        },
      ],
    },
    ['author_id', '825', 'subject', '146', 'Check the author or subject code'],
  );
});

it('explains how to broaden an empty Câmara subject query beyond the activity window', async () => {
  upstream(route(propositions, { dados: [] }, { query: { codTema: '40' }, total: 0 }));
  const guidance = 'Use an identifier year or provide both start_date and end_date';
  success(
    await runToolContract(searchBillsTool, { chamber: 'camara', subject: '40' }),
    {
      total: 0,
      notice: expect.stringContaining(guidance),
      coverage: [{ applied_scope: { activity_window_days: 30, subject: '40' } }],
    },
    ['Check the author or subject code', '30-day activity window', guidance],
  );
});

it('explains how to broaden an empty Senado query using the implicit progress filter', async () => {
  upstream(route(processes, [], { query: { codigoParlamentarAutor: '825', tramitando: 'S' } }));
  const guidance = 'Use in_progress: false for bills no longer in progress';
  const unfiltered = 'omit in_progress and use year or both start_date and end_date';
  success(
    await runToolContract(searchBillsTool, { chamber: 'senado', author_id: '825' }),
    { total: 0, notice: expect.stringContaining(guidance) },
    ['Check the author or subject code', guidance, unfiltered],
  );
});

it('keeps explicit progress and identifier year distinct from the implicit Senado filter', async () => {
  const notice =
    'Check the author or subject code against the selected chamber, or remove a filter to broaden the search.';
  const mock = upstream(route(processes, []));
  for (const [input, expected] of [
    [{ in_progress: true }, 'S'],
    [{ in_progress: false }, 'N'],
    [{ year: 2023 }, null],
    [{ start_date: '2023-01-01', end_date: '2023-02-01' }, null],
  ] as const) {
    success(
      await runToolContract(searchBillsTool, { chamber: 'senado', author_id: '825', ...input }),
      { total: 0, notice },
      [notice],
    );
    expect(new URL(mock.calls.at(-1)!.request.url).searchParams.get('tramitando')).toBe(expected);
  }
});

it('suggests checking the law citation when a generated norm search is empty', async () => {
  upstream(route(processes, [], { query: { numeroNorma: '14133', anoNorma: '2021' } }));
  success(
    await runToolContract(searchBillsTool, { norm_number: '14.133', norm_year: 2021 }),
    { total: 0, notice: expect.stringContaining('Check the law number and year') },
    ['Check the law number and year'],
  );
});

it('returns enacted-law process identity and coverage using either norm filter', async () => {
  upstream({
    method: 'GET',
    match(request) {
      const url = new URL(request.url);
      return (
        url.origin + url.pathname === processes &&
        !url.searchParams.has('tramitando') &&
        (url.searchParams.get('numeroNorma') === '14133' ||
          url.searchParams.get('anoNorma') === '2021')
      );
    },
    respond: Response.json(
      [
        {
          id: 7823403,
          identificacao: 'PL 4253/2020 (Substitutivo-CD)',
          normaGerada: 'Lei nº 14.133 de 01/04/2021',
        },
      ],
      { headers: { 'cache-control': 'no-store' } },
    ),
  });
  for (const [input, scope] of [
    [{ norm_number: '14.133' }, { norm_number: '14133' }],
    [{ norm_year: 2021 }, { norm_year: 2021 }],
  ] as const) {
    success(
      await runToolContract(searchBillsTool, input),
      {
        items: [
          {
            id: '7823403',
            identifier: 'PL 4253/2020',
            published_identifier: 'PL 4253/2020 (Substitutivo-CD)',
            generated_norm: { label: 'Lei nº 14.133 de 01/04/2021' },
          },
        ],
        coverage: [
          { chamber: 'camara', status: 'unsupported_filter' },
          { chamber: 'senado', status: 'ok', total: 1, applied_scope: scope },
        ],
      },
      ['7823403', 'Substitutivo-CD', 'Lei nº 14.133', ...Object.keys(scope)],
    );
  }
});

it('accepts a full Brazilian citation while querying by canonical bill number', async () => {
  upstream(
    route(propositions, { dados: [bill] }, { total: 1, query: { numero: '2338' } }),
    route(processes, [], { query: { numero: '2338' } }),
    route(`${propositions}/801`, { dados: bill }),
    route(`${propositions}/801/autores`, { dados: [] }),
    route(`${propositions}/801/tramitacoes`, { dados: [] }),
    route(`${propositions}/801/votacoes`, { dados: [] }),
  );
  const numberSearch = await runToolContract(searchBillsTool, {
    chamber: 'camara',
    number: '2.338',
  });
  success(numberSearch, { items: [{ identifier: 'PL 2338/2023' }] }, ['PL 2338/2023']);
  expect(wireText(numberSearch)).not.toContain('activity_window_days');
  success(
    await runToolContract(getBillTool, {
      identifier: 'Projeto de Lei nº 2.338, de 2023',
      include_related: false,
    }),
    { stages: [{ identifier: 'PL 2338/2023' }] },
    ['PL 2338/2023'],
  );
  success(
    await runToolContract(searchVotesTool, { chamber: 'camara', bill: 'PL n.º 2.338/2023' }),
    { total: 0, coverage: [{ applied_scope: { bill: 'PL 2338/2023' } }] },
    ['PL 2338/2023'],
  );
});

it('resolves a compact citation through the same get-bill and vote lookups', async () => {
  const mock = upstream(
    route(
      propositions,
      { dados: [bill] },
      { total: 1, query: { siglaTipo: 'PL', numero: '2338', ano: '2023' } },
    ),
    route(processes, [], { query: { sigla: 'PL', numero: '2338', ano: '2023' } }),
    route(`${propositions}/801`, { dados: bill }),
    route(`${propositions}/801/autores`, { dados: [] }),
    route(`${propositions}/801/tramitacoes`, { dados: [] }),
    route(`${propositions}/801/votacoes`, { dados: [] }),
  );
  const lookup = async (identifier: string) => {
    success(
      await runToolContract(getBillTool, { identifier, include_related: false }),
      { stages: [{ identifier: 'PL 2338/2023' }] },
      ['PL 2338/2023'],
    );
    success(
      await runToolContract(searchVotesTool, { chamber: 'camara', bill: identifier }),
      { total: 0, coverage: [{ applied_scope: { bill: 'PL 2338/2023' } }] },
      ['PL 2338/2023'],
    );
  };
  await lookup('PL 2338/2023');
  const first = mock.calls.length;
  await lookup('PL2338/2023');
  const urls = mock.calls.map(({ request }) => request.url);
  expect(urls.slice(0, first).sort()).toEqual(urls.slice(first).sort());
});

it('advertises the date and ID formats while accepting existing whitespace and leading zeros', () => {
  const pattern = { pattern: expect.any(String) };
  const dates = { start_date: pattern, end_date: pattern };
  expect(z.toJSONSchema(searchBillsTool.input, { io: 'input' })).toMatchObject({
    properties: dates,
  });
  expect(z.toJSONSchema(searchVotesTool.input, { io: 'input' })).toMatchObject({
    properties: { ...dates, senator_id: pattern },
  });
  for (const tool of [getBillTool, getVoteTool]) {
    expect(z.toJSONSchema(tool.input, { io: 'input' })).toMatchObject({
      properties: { id: pattern },
    });
  }
  expect(getBillTool.input.safeParse({ chamber: 'camara', id: ' 00801 ' }).success).toBe(true);
  expect(getVoteTool.input.safeParse({ chamber: 'camara', id: ' 00801 - 002 ' }).success).toBe(
    true,
  );
  expect(
    searchVotesTool.input.safeParse({ start_date: ' 2024-02-29 ', senator_id: ' 00825 ' }).success,
  ).toBe(true);
});

it.each(['23.38', '2..338', '0.000', '14133-2'])(
  'rejects malformed norm number %s locally',
  async (norm_number) => {
    const mock = upstream();
    const result = await runToolContract(searchBillsTool, { norm_number });
    expect(result.structuredContent).toMatchObject({ error: { code: -32007 } });
    expect(wireText(result)).toContain('Use a positive norm_number');
    expect(mock.calls).toHaveLength(0);
  },
);

it.each([
  [{ number: '0' }, 'number_format', 'Use a positive decimal number', 'such as 2163-41'],
  [{ type: 'bad type' }, 'type_format', 'Use a bill type abbreviation', 'topic=bill_types'],
  [{ author_state: 'XX' }, 'state_format', 'Use a Brazilian UF abbreviation', 'such as SP'],
  [{ norm_number: '14.13' }, 'norm_number_format', 'Use a positive norm_number', '14133 or 14.133'],
] as const)(
  'publishes a matching runtime reason and recovery for %j',
  async (input, reason, message, recovery) => {
    const mock = upstream();
    const result = await runToolContract(searchBillsTool, input);
    expect(result).toMatchObject({
      isError: true,
      structuredContent: {
        error: {
          code: -32007,
          message: expect.stringContaining(message),
          data: { reason, recovery: { hint: expect.stringContaining(recovery) } },
        },
      },
    });
    const rendered = wireText(result);
    expect(rendered).toContain(reason);
    expect(rendered).toContain(recovery);
    expect(mock.calls).toHaveLength(0);
  },
);

it.each([{ author_id: 'abc' }, { subject: 'abc' }] as const)(
  'rejects malformed decimal input at the schema for %j',
  async (input) => {
    const mock = upstream();
    const result = await runToolContract(searchBillsTool, input);
    expect(result.structuredContent).toMatchObject({
      error: { code: -32602, data: { reason: 'invalid_arguments' } },
    });
    expect(mock.calls).toHaveLength(0);
  },
);

it.each([
  { chamber: 'camara', norm_year: 2021 },
  { author_state: 'SP', norm_number: '14133' },
  { chamber: 'camara', norm_number: '14133', author_id: '25' },
] as const)('rejects norm filters that leave no applicable chamber (%j)', async (input) => {
  const mock = upstream();
  const result = await runToolContract(searchBillsTool, input);
  expect(result.structuredContent).toMatchObject({ error: { code: -32007 } });
  expect(wireText(result)).toContain('brparl_search_bills');
  expect(mock.calls).toHaveLength(0);
});

it('enforces the Câmara 3-month ceiling and Senado 1-year date-only ceiling on presentation dates', async () => {
  const mock = upstream(route(propositions, { dados: [bill] }, { total: 1 }), route(processes, []));
  // Câmara allows exactly 3 months; rejects 3 months + 1 day
  success(
    await runToolContract(searchBillsTool, {
      chamber: 'camara',
      start_date: '2025-01-01',
      end_date: '2025-04-01',
    }),
    { total: 1 },
    ['PL 2338/2023'],
  );
  const camaraOver = await runToolContract(searchBillsTool, {
    chamber: 'camara',
    start_date: '2025-01-01',
    end_date: '2025-04-02',
  });
  expect(camaraOver).toMatchObject({
    isError: true,
    structuredContent: {
      error: {
        code: -32007,
        message: expect.stringContaining('three months'),
        data: { reason: 'date_window_exceeded' },
      },
    },
  });
  expect(wireText(camaraOver)).toContain('three months');

  // Combined mode enforces Câmara's 3-month ceiling
  const bothOver = await runToolContract(searchBillsTool, {
    start_date: '2025-01-01',
    end_date: '2025-04-02',
  });
  expect(bothOver).toMatchObject({
    isError: true,
    structuredContent: { error: { data: { reason: 'date_window_exceeded' } } },
  });

  // Senado allows up to 1 year on date-only scope; rejects 1 year + 1 day; year lifts the ceiling
  success(
    await runToolContract(searchBillsTool, {
      chamber: 'senado',
      start_date: '2024-01-01',
      end_date: '2025-01-01',
    }),
    { total: 0 },
    ['"total" ` ` 0'],
  );
  const senadoOver = await runToolContract(searchBillsTool, {
    chamber: 'senado',
    start_date: '2024-01-01',
    end_date: '2025-01-02',
  });
  expect(senadoOver).toMatchObject({
    isError: true,
    structuredContent: {
      error: {
        code: -32007,
        message: expect.stringContaining('one year'),
        data: { reason: 'date_window_exceeded' },
      },
    },
  });
  expect(wireText(senadoOver)).toContain('one year');

  success(
    await runToolContract(searchBillsTool, {
      chamber: 'senado',
      year: 2023,
      start_date: '2023-01-01',
      end_date: '2025-01-02',
    }),
    { total: 0 },
    ['"total" ` ` 0'],
  );
  expect(mock.calls).toHaveLength(3);
});

it('requires an additional Senado narrowing scope for in_progress=false while allowing in_progress=true unscoped', async () => {
  const mock = upstream(route(processes, []));
  for (const rejected of [
    { chamber: 'senado', in_progress: false },
    { in_progress: false },
    { chamber: 'senado', in_progress: false, keywords: 'educacao' },
    { chamber: 'senado', in_progress: false, author: 'Paim' },
  ] as const) {
    const result = await runToolContract(searchBillsTool, rejected);
    expect(result).toMatchObject({
      isError: true,
      structuredContent: {
        error: { code: -32007, data: { reason: 'scope_required' } },
      },
    });
    expect(wireText(result)).toContain('scope_required');
  }
  expect(mock.calls).toHaveLength(0);

  for (const allowed of [
    { chamber: 'senado', in_progress: true },
    { chamber: 'senado', in_progress: false, type: 'PL' },
    { chamber: 'senado', in_progress: false, number: '2338' },
    { chamber: 'senado', in_progress: false, year: 2023 },
    { chamber: 'senado', in_progress: false, author_id: '825' },
    { chamber: 'senado', in_progress: false, subject: '146' },
    { chamber: 'senado', in_progress: false, norm_number: '14133' },
    { chamber: 'senado', in_progress: false, norm_year: 2021 },
    {
      chamber: 'senado',
      in_progress: false,
      start_date: '2024-01-01',
      end_date: '2024-06-01',
    },
  ] as const) {
    const result = await runToolContract(searchBillsTool, allowed);
    expect(result.isError).not.toBe(true);
  }
  expect(mock.calls).toHaveLength(9);
});

const camaraPachecoCapture = {
  dados: [
    {
      id: 13479,
      uri: 'https://dadosabertos.camara.leg.br/api/v2/proposicoes/13479',
      siglaTipo: 'PDC',
      codTipo: 135,
      numero: 2,
      ano: 1999,
      ementa: 'Aprova a Programação Monetária relativa ao primeiro trimestre de 1999.',
      dataApresentacao: '1999-02-25T00:00',
    },
    {
      id: 13499,
      uri: 'https://dadosabertos.camara.leg.br/api/v2/proposicoes/13499',
      siglaTipo: 'PDC',
      codTipo: 135,
      numero: 42,
      ano: 1999,
      ementa: 'Aprova a Programação Monetária relativa ao segundo trimestre de 1999.',
      dataApresentacao: '1999-04-07T00:00',
    },
  ],
};
const camaraDavilaCapture = {
  dados: [
    {
      id: 340741,
      uri: 'https://dadosabertos.camara.leg.br/api/v2/proposicoes/340741',
      siglaTipo: 'PEC',
      codTipo: 136,
      numero: 4,
      ano: 2007,
      ementa: 'Dá nova redação ao art. 55 da Constituição Federal.',
      dataApresentacao: '2007-02-14T14:52',
    },
  ],
};
const camaraAiCapture = {
  dados: [
    {
      id: 2349685,
      uri: 'https://dadosabertos.camara.leg.br/api/v2/proposicoes/2349685',
      siglaTipo: 'PL',
      codTipo: 139,
      numero: 759,
      ano: 2023,
      ementa: 'Regulamenta os sistemas de Inteligência Artificial, e dá outras providências.',
      dataApresentacao: '2023-03-01T15:20',
    },
  ],
};
const senadoPachecoCapture = [
  {
    id: 8083359,
    identificacao: 'PEC 13/2021',
    casaIdentificadora: 'SF',
    codigoMateria: 148543,
    dataApresentacao: '2020-11-06',
    ementa: 'Acrescenta o art. 115 ao Ato das Disposições Constitucionais Transitórias.',
    tramitando: 'Não',
  },
  {
    id: 8024583,
    identificacao: 'PL 534/2021',
    casaIdentificadora: 'SF',
    codigoMateria: 146696,
    dataApresentacao: '2021-02-23',
    ementa: 'Dispõe sobre a responsabilidade civil relativa a eventos adversos pós-vacinação.',
    tramitando: 'Não',
  },
];

it('preserves apostrophes, hyphens, accents, and blank-as-omitted on author and keywords', async () => {
  const mock = upstream(
    route(propositions, camaraDavilaCapture, { query: { autor: '"D\'Ávila"' }, total: 1 }),
    route(propositions, camaraPachecoCapture, { query: { autor: '"João-Paulo"' }, total: 2 }),
    route(propositions, { dados: [] }, { total: 0 }),
  );
  success(
    await runToolContract(searchBillsTool, {
      chamber: 'camara',
      author: " D'Ávila ",
      limit: 1,
    }),
    { items: [{ identifier: 'PEC 4/2007' }], total: 1 },
    ['PEC 4/2007'],
  );
  success(
    await runToolContract(searchBillsTool, {
      chamber: 'camara',
      author: 'João-Paulo',
      limit: 1,
    }),
    { items: [{ identifier: 'PDC 2/1999' }], total: 2 },
    ['PDC 2/1999'],
  );
  success(
    await runToolContract(searchBillsTool, {
      chamber: 'camara',
      author: '   ',
      keywords: '\t ',
    }),
    {
      items: [],
      total: 0,
      coverage: [{ chamber: 'camara', applied_scope: { activity_window_days: 30 } }],
    },
    ['activity_window_days'],
  );
  const blankUrl = new URL(mock.calls[2]!.request.url);
  expect(blankUrl.searchParams.has('autor')).toBe(false);
  expect(blankUrl.searchParams.has('keywords')).toBe(false);
  expect(mock.calls).toHaveLength(3);
});

it('strips straight, curly, and guillemet double quotes from author and keywords across both chambers', async () => {
  const mock = upstream(
    route(propositions, camaraPachecoCapture, {
      query: { autor: '"Rodrigo Pacheco"' },
      total: 2,
    }),
    route(propositions, camaraAiCapture, {
      query: { keywords: 'inteligência artificial', ano: '2023' },
      total: 1,
    }),
    route(processes, senadoPachecoCapture, { query: { autor: 'Rodrigo Pacheco', ano: '2021' } }),
    route(processes, senadoPachecoCapture, {
      query: { termo: 'inteligência artificial', ano: '2023' },
    }),
    // Simulate real upstream failure modes if raw double quotes leak through.
    route(propositions, { detail: 'blocked' }, { status: 403 }),
    route(processes, []),
  );

  for (const author of [
    'Rodrigo "Pacheco"',
    '"Rodrigo Pacheco"',
    'Rodrigo \u{201C}Pacheco\u{201D}',
    'Rodrigo \u{00AB}Pacheco\u{00BB}',
    'Rodrigo"Pacheco',
  ]) {
    const camaraRes = await runToolContract(searchBillsTool, {
      chamber: 'camara',
      author,
      limit: 2,
    });
    success(
      camaraRes,
      { items: [{ identifier: 'PDC 2/1999' }, { identifier: 'PDC 42/1999' }], total: 2 },
      ['PDC 2/1999', 'PDC 42/1999'],
    );
    const senadoRes = await runToolContract(searchBillsTool, {
      chamber: 'senado',
      author,
      year: 2021,
    });
    success(
      senadoRes,
      { items: [{ identifier: 'PL 534/2021' }, { identifier: 'PEC 13/2021' }], total: 2 },
      ['PL 534/2021', 'PEC 13/2021'],
    );
  }

  const bothRes = await runToolContract(searchBillsTool, {
    chamber: 'both',
    author: 'Rodrigo "Pacheco"',
    year: 2021,
    limit: 2,
  });
  success(
    bothRes,
    {
      coverage: [
        { chamber: 'camara', status: 'ok', total: 2 },
        { chamber: 'senado', status: 'ok', total: 2 },
      ],
    },
    ['PDC 2/1999'],
  );

  for (const keywords of [
    'inteligência "artificial"',
    '"inteligência artificial"',
    'inteligência \u{201C}artificial\u{201D}',
    'inteligência \u{00AB}artificial\u{00BB}',
  ]) {
    success(
      await runToolContract(searchBillsTool, {
        chamber: 'camara',
        keywords,
        year: 2023,
        limit: 1,
      }),
      { items: [{ identifier: 'PL 759/2023' }], total: 1 },
      ['PL 759/2023'],
    );
    success(
      await runToolContract(searchBillsTool, {
        chamber: 'senado',
        keywords,
        year: 2023,
      }),
      { total: 2 },
      ['PL 534/2021'],
    );
  }

  // 5 author variants * 2 chambers + 1 both (2 calls) + 4 keywords variants * 2 chambers = 20
  expect(mock.calls).toHaveLength(20);
});

it.each([
  { field: 'author', value: '""', reason: 'author_empty' },
  { field: 'author', value: '\u{00AB}\u{00BB}', reason: 'author_empty' },
  { field: 'author', value: '\u{201C}\u{201D}', reason: 'author_empty' },
  { field: 'author', value: '"  "', reason: 'author_empty' },
  { field: 'keywords', value: '""', reason: 'keywords_empty' },
  { field: 'keywords', value: ' , «», ', reason: 'keywords_empty' },
  { field: 'keywords', value: '\u{201C}\u{201D}', reason: 'keywords_empty' },
  { field: 'keywords', value: ' \u{00AB} \u{00BB} ', reason: 'keywords_empty' },
] as const)(
  'rejects empty $field ($value) with $reason and zero upstream requests across chambers',
  async ({ field, value, reason }) => {
    const mock = upstream(route(propositions, { dados: [] }, { total: 0 }), route(processes, []));
    for (const chamber of ['camara', 'senado', 'both'] as const) {
      const result = await runToolContract(searchBillsTool, { chamber, [field]: value });
      expect(result).toMatchObject({
        isError: true,
        structuredContent: {
          error: {
            code: -32007,
            data: {
              reason,
              recovery: { hint: expect.stringContaining('double quotes') },
            },
          },
        },
      });
      const rendered = wireText(result);
      expect(rendered).toContain(reason);
      expect(rendered).toContain('double quotes');
    }
    expect(mock.calls).toHaveLength(0);
  },
);

it('documents quote handling in brparl_search_bills input descriptions', () => {
  const schema = z.toJSONSchema(searchBillsTool.input, { io: 'input' }) as {
    properties: Record<string, { description?: string }>;
  };
  expect(schema.properties.author?.description).toContain('Double-quote characters are ignored');
  expect(schema.properties.keywords?.description).toContain('Double-quote characters are ignored');
});
