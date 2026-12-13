/** Offline contracts for Câmara and Senado quota receipts. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { searchExpensesTool } from '@/mcp-server/tools/definitions/search-expenses.tool.js';
import { senateYear } from '@/services/expenses/ceaps.js';
import { success } from '../services/tool-wire.js';
import ceaps2025 from './fixtures/ceaps-2025-sample.json' with { type: 'json' };

const fetchMock = vi.fn<(url: URL, init?: RequestInit) => Promise<Response>>();
const receipt = {
  ano: 2019,
  mes: 6,
  tipoDespesa: null,
  nomeFornecedor: 'Papelaria fictícia',
  valorDocumento: 0.31,
  valorGlosa: 0.21,
  valorLiquido: 0.1,
};
const cpfA = '99000000001';
const cpfB = '99011111101';
const member = { chamber: 'camara', member_id: '9001', year: 2019, month: 6 } as const;

beforeEach(() => {
  fetchMock.mockReset().mockRejectedValue(new Error('Unexpected request'));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

it('aggregates all filtered pages in exact cents before applying the requested cap and offset', async () => {
  const next = '/api/v2/deputados/9001/despesas?pagina=2&itens=100';
  fetchMock
    .mockResolvedValueOnce(
      Response.json(
        {
          dados: Array.from({ length: 100 }, () => ({ ...receipt, cnpjCpfFornecedor: cpfA })),
          links: [{ rel: 'next', href: next }],
        },
        { headers: { 'x-total-count': '101' } },
      ),
    )
    .mockResolvedValueOnce(
      Response.json(
        {
          dados: [
            { ...receipt, cnpjCpfFornecedor: cpfB, valorLiquido: 0.21, tipoDespesa: 'Papel' },
          ],
        },
        { headers: { 'x-total-count': '101' } },
      ),
    );
  const page = success(await runToolContract(searchExpensesTool, { ...member, limit: 200 }));
  expect(page.data).toMatchObject({
    attribution: 'Câmara dos Deputados',
    total: 101,
    limit: 100,
    next_offset: 100,
    grand_total: '10.21',
    totals_by_type: [
      { type: null, count: 100, amount: '10.00' },
      { type: 'Papel', count: 1, amount: '0.21' },
    ],
    totals_by_supplier: [
      { supplier_id: '990.***.***-01', count: 100, amount: '10.00' },
      { supplier_id: '990.***.***-01', count: 1, amount: '0.21' },
    ],
  });
  expect(page.text).toContain('"10.21"');
  expect(page.data).not.toHaveProperty('computed_totals');
  expect(page.text).not.toContain('computed_totals');
  expect(page.text).toContain('Câmara dos Deputados');
  expect(page.text).toContain('capped at 100');
  expect(page.text).toContain(' null ');
  expect(JSON.stringify(page)).not.toMatch(/990(?:000000|111111)01/);
  expect(fetchMock.mock.calls.map(([url]) => Object.fromEntries(url.searchParams))).toEqual([
    {
      ano: '2019',
      mes: '6',
      ordenarPor: 'dataDocumento',
      ordem: 'DESC',
      pagina: '1',
      itens: '100',
    },
    {
      ano: '2019',
      mes: '6',
      ordenarPor: 'dataDocumento',
      ordem: 'DESC',
      pagina: '2',
      itens: '100',
    },
  ]);

  const continued = success(await runToolContract(searchExpensesTool, { ...member, offset: 100 }));
  expect(continued.data).toMatchObject({
    items: [
      { amount: '0.21', gross_amount: '0.31', disallowed_amount: '0.21', net_amount: '0.21' },
    ],
    grand_total: '10.21',
    next_offset: null,
  });
  expect(continued.text).toContain('"0.31"');
  expect(continued.text).toContain('"net_amount"');
  const past = success(await runToolContract(searchExpensesTool, { ...member, offset: 101 }));
  expect(past.data).toMatchObject({
    items: [],
    grand_total: '10.21',
    total: 101,
    next_offset: null,
  });
  expect(past.text).toContain('offset is past');
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('refreshes the entire result when a later receipt page requires revalidation', async () => {
  const memberId = '9017';
  let lastAmount = 0.21;
  fetchMock.mockImplementation(async (url) => {
    const first = url.searchParams.get('pagina') === '1';
    const next = `/api/v2/deputados/${memberId}/despesas?pagina=2&itens=100`;
    return Response.json(
      first
        ? {
            dados: Array.from({ length: 100 }, () => receipt),
            links: [{ rel: 'next', href: next }],
          }
        : { dados: [{ ...receipt, valorLiquido: lastAmount }] },
      { headers: { 'x-total-count': '101', 'cache-control': first ? 'max-age=300' : 'no-cache' } },
    );
  });
  const input = { ...member, member_id: memberId, offset: 100 };
  const initial = success(await runToolContract(searchExpensesTool, input));
  expect(initial.data).toMatchObject({ total: 101, items: [{ amount: '0.21' }] });
  expect(initial.text).toContain('"0.21"');
  lastAmount = 0.22;
  const refreshed = success(await runToolContract(searchExpensesTool, input));
  expect(refreshed.data).toMatchObject({ total: 101, items: [{ amount: '0.22' }] });
  expect(refreshed.text).toContain('"0.22"');
  expect(fetchMock).toHaveBeenCalledTimes(4);
});

it('normalizes a CPF filter, bypasses the shared read, and masks the identifier on both surfaces', async () => {
  const input = { ...member, member_id: '9002', supplier_id: '990.000.000-01' };
  for (let amount = 1; amount <= 2; amount++) {
    fetchMock.mockResolvedValueOnce(
      Response.json({
        dados: [{ ...receipt, valorLiquido: amount, cnpjCpfFornecedor: '990.000.000-01' }],
      }),
    );
    const result = success(await runToolContract(searchExpensesTool, input));
    expect(result.data).toMatchObject({
      items: [{ supplier_id: '990.***.***-01', amount: `${amount}.00` }],
    });
    expect(result.text).toContain('990.***.***-01');
    expect(JSON.stringify(result)).not.toMatch(/990(?:\.000\.000-|000000)01/);
  }
  expect(fetchMock.mock.calls.map(([url]) => url.searchParams.get('cnpjCpfFornecedor'))).toEqual([
    cpfA,
    cpfA,
  ]);
  expect(fetchMock.mock.calls.map(([, init]) => init?.cache)).toEqual(['no-store', 'no-store']);
});

it('omits receipt URLs carrying a personal identifier and retains ordinary document links', async () => {
  fetchMock.mockResolvedValueOnce(
    Response.json({
      dados: [
        `https://receipts.invalid/doc?cpf=${cpfA}`,
        'https://receipts.invalid/doc?id=42',
        `https://receipts.invalid/doc#${cpfA}`,
        `https://receipts.invalid/doc?${cpfA}=receipt`,
        'https://receipts.invalid/990%2E000%2E000%2D01',
      ].map((urlDocumento) => ({ ...receipt, urlDocumento })),
    }),
  );
  const result = success(
    await runToolContract(searchExpensesTool, { ...member, member_id: '9003' }),
  );
  expect(result.data).toMatchObject({ total: 5 });
  expect(result.data).toHaveProperty('items.1.document_url', 'https://receipts.invalid/doc?id=42');
  for (const index of [0, 2, 3, 4])
    expect(result.data).toHaveProperty(`items.${index}.document_url`, undefined);
  expect(result.text).toContain('https://receipts.invalid/doc?id=42');
  expect(JSON.stringify(result)).not.toContain(cpfA);
});

it('reuses the redacted annual Senado file across members and publishes separate quota totals only when available', async () => {
  const annual = {
    ano: 2018,
    mes: 9,
    data: '2018-09-15',
    tipoDespesa: null,
    fornecedor: 'Fornecedor fictício',
    valorReembolsado: 0.1,
  };
  fetchMock.mockImplementation(async (url) => {
    if (url.pathname.endsWith('/despesas_ceaps/2018'))
      return Response.json([
        { ...annual, id: 2, codSenador: 9010, cpfCnpj: cpfA },
        { ...annual, id: 10, codSenador: '9010', cpfCnpj: cpfB, valorReembolsado: 0.2 },
        { ...annual, id: 11, codSenador: '9011', cpfCnpj: '990.***.***-01' },
        { ...annual, id: 12, codSenador: '9011', cpfCnpj: 'unknown', valorReembolsado: 0.25 },
      ]);
    if (url.pathname.endsWith('/9010/recursos-utilizados'))
      return Response.json({
        statusCode: 200,
        data: [
          {
            ano: 2018,
            cotas: { despesas: [{ recurso: 'Material', valor: 23.98 }], totalValor: 23.98 },
            pessoal: 'outside published scope',
          },
        ],
      });
    if (/\/901[12]\/recursos-utilizados$/.test(url.pathname))
      return Response.json({}, { status: 404 });
    throw new Error('Unexpected upstream route');
  });
  const query = { chamber: 'senado', year: 2018, member_id: '9010' } as const;
  const first = success(await runToolContract(searchExpensesTool, { ...query, limit: 1 }));
  expect(first.data).toMatchObject({
    items: [{ supplier_id: '990.***.***-01', amount: '0.20' }],
    total: 2,
    next_offset: 1,
    grand_total: '0.30',
    totals_by_supplier: [{ amount: '0.20' }, { amount: '0.10' }],
    senado_yearly_totals: { total: '23.98', categories: [{ type: 'Material', amount: '23.98' }] },
  });
  expect(first.text).toContain('"23.98"');
  expect(JSON.stringify(first)).not.toContain('outside published scope');
  const second = success(
    await runToolContract(searchExpensesTool, { ...query, member_id: '9011' }),
  );
  expect(second.data).toMatchObject({
    items: [{ amount: '0.25' }, { supplier_id: '990.***.***-01', amount: '0.10' }],
    grand_total: '0.35',
  });
  expect(second.data).toHaveProperty('items.0.supplier_id', undefined);
  expect(second.text).toContain('summary is unavailable');
  expect(second.text).not.toContain('senado_yearly_totals');
  const empty = success(await runToolContract(searchExpensesTool, { ...query, member_id: '9012' }));
  expect(empty.data).toMatchObject({ items: [], total: 0, grand_total: '0.00' });
  expect(first.data).not.toHaveProperty('computed_totals');
  expect(empty.data).not.toHaveProperty('computed_totals');
  expect(empty.text).toContain('brparl_search_members');
  const context = createMockContext();
  const cached = await senateYear(context, 2018, context.signal);
  expect(JSON.stringify(cached)).not.toMatch(/990(?:000000|111111)01/);
  expect(
    fetchMock.mock.calls.filter(([url]) => url.pathname.includes('despesas_ceaps')),
  ).toHaveLength(1);
});

it('preserves a genuine negative Câmara credit and a zero net without a sign notice', async () => {
  fetchMock.mockResolvedValueOnce(
    Response.json({
      dados: [
        { ...receipt, valorDocumento: -12.34, valorGlosa: 0, valorLiquido: -12.34 },
        { ...receipt, valorDocumento: 0.21, valorGlosa: 0.21, valorLiquido: 0 },
      ],
    }),
  );
  const result = success(
    await runToolContract(searchExpensesTool, { ...member, member_id: '9020' }),
  );
  expect(result.data).toMatchObject({
    grand_total: '-12.34',
    items: [{ amount: '-12.34' }, { amount: '0.00' }],
  });
  expect(result.data).not.toHaveProperty('notice');
  expect(result.data).not.toHaveProperty('computed_totals');
  expect(result.text).toContain('"-12.34"');
  expect(result.text).not.toContain('sign discrepancies');
});

it.each(['valorDocumento', 'valorGlosa', 'valorLiquido'] as const)(
  'rejects a Câmara receipt without %s',
  async (field) => {
    fetchMock.mockResolvedValueOnce(Response.json({ dados: [{ ...receipt, [field]: undefined }] }));
    const result = await runToolContract(searchExpensesTool, {
      ...member,
      member_id: '9024',
    });
    expect(result).toMatchObject({
      isError: true,
      structuredContent: {
        error: {
          code: JsonRpcErrorCode.ServiceUnavailable,
          data: { reason: 'upstream_shape_error', retryable: false },
        },
      },
      content: [{ type: 'text', text: expect.stringContaining('unrecognized CEAP receipt') }],
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  },
);

it('provides Senate filter recovery on both wire surfaces before any network call', async () => {
  const result = await runToolContract(searchExpensesTool, {
    ...member,
    chamber: 'senado',
    supplier_id: cpfA,
  });
  expect(result).toMatchObject({
    isError: true,
    structuredContent: {
      error: {
        code: JsonRpcErrorCode.ValidationError,
        data: {
          reason: 'senado_filter_unsupported',
          recovery: {
            hint: 'The Senado masks individual supplier identifiers. Remove the CPF filter, or use a company CNPJ.',
          },
        },
      },
    },
  });
  expect(JSON.stringify(result.content)).toContain(
    'The Senado masks individual supplier identifiers',
  );
  expect(JSON.stringify(result)).not.toContain(cpfA);
  expect(fetchMock).not.toHaveBeenCalled();
});

it('combines Senado accounting month and company filters before totals and pages', async () => {
  const cnpj = '99000000000001';
  const formatted = '99.000.000/0000-01';
  const base = {
    ano: 2017,
    mes: 3,
    data: '2017-03-01',
    tipoDespesa: 'Papel',
    fornecedor: 'Fictício',
    codSenador: 9021,
    valorReembolsado: 0.1,
  };
  fetchMock.mockImplementation(async (url) => {
    if (url.pathname.endsWith('/despesas_ceaps/2017'))
      return Response.json([
        { ...base, id: 1, cpfCnpj: formatted },
        { ...base, id: 2, cpfCnpj: formatted, valorReembolsado: 0.2 },
        { ...base, id: 3, cpfCnpj: cnpj, mes: 4, valorReembolsado: 0.4 },
        { ...base, id: 4, cpfCnpj: '990.***.***-01', valorReembolsado: 0.8 },
        { ...base, id: 5, cpfCnpj: formatted, codSenador: 9022, valorReembolsado: 1.6 },
      ]);
    return Response.json({
      statusCode: 200,
      data: [{ ano: 2017, cotas: { totalValor: 10, despesas: [] } }],
    });
  });
  const query = { chamber: 'senado', year: 2017, member_id: '9021' } as const;
  const run = async (filters: Record<string, unknown>) =>
    success(await runToolContract(searchExpensesTool, { ...query, ...filters }));
  const month = await run({ month: 3 });
  expect(month.data).toMatchObject({ total: 3, grand_total: '1.10' });
  const company = await run({ supplier_id: cnpj });
  expect(company.data).toMatchObject({ total: 3, grand_total: '0.70' });
  const scope = { year: 2017, month: 3, supplier_id: cnpj };
  const ledger = {
    total: 2,
    grand_total: '0.30',
    totals_by_type: [{ type: 'Papel', count: 2, amount: '0.30' }],
    totals_by_supplier: [{ supplier_id: formatted, count: 2, amount: '0.30' }],
    senado_yearly_totals: { total: '10.00' },
    coverage: [{ applied_scope: scope }],
  };
  const combined = await run({ month: 3, supplier_id: formatted, limit: 1 });
  expect(combined.data).toMatchObject({ ...ledger, items: [{ amount: '0.20' }], next_offset: 1 });
  expect(combined.text).toContain('"0.30"');
  expect(combined.text).toContain('"10.00"');
  expect(combined.text).toContain(cnpj);
  const continued = await run({ month: 3, supplier_id: cnpj, offset: 1, limit: 200 });
  expect(continued.data).toMatchObject({
    ...ledger,
    items: [{ amount: '0.10' }],
    limit: 100,
    next_offset: null,
  });
  expect(continued.text).toContain('capped at 100');
  const past = await run({ month: 3, supplier_id: cnpj, offset: 2 });
  expect(past.data).toMatchObject({
    ...ledger,
    items: [],
    notice: expect.stringContaining('past the last receipt'),
  });
  const miss = await run({ month: 5, supplier_id: cnpj });
  expect(miss.data).toMatchObject({
    total: 0,
    items: [],
    grand_total: '0.00',
    senado_yearly_totals: { total: '10.00' },
  });
  expect(miss.text).toContain('No receipts matched the Senado filters');
  expect(miss.text).toContain('accounting month or company CNPJ');
  const invalid = await runToolContract(searchExpensesTool, { ...query, month: 13 });
  expect(invalid.isError).toBe(true);
  expect(JSON.stringify(invalid.content)).toContain('month');
  expect(
    fetchMock.mock.calls.filter(([url]) => url.pathname.includes('despesas_ceaps')),
  ).toHaveLength(1);
});

it('flags a possible Câmara sign discrepancy beyond the requested page even when the total is positive', async () => {
  const id = '9023';
  const next = `/api/v2/deputados/${id}/despesas?pagina=2&itens=100`;
  fetchMock
    .mockResolvedValueOnce(
      Response.json(
        {
          dados: Array.from({ length: 100 }, () => receipt),
          links: [{ rel: 'next', href: next }],
        },
        { headers: { 'x-total-count': '103' } },
      ),
    )
    .mockResolvedValueOnce(
      Response.json(
        {
          dados: [
            { ...receipt, tipoDespesa: 'Papel', valorLiquido: -0.1 },
            {
              ...receipt,
              tipoDespesa: 'Papel',
              valorDocumento: -1,
              valorGlosa: 0,
              valorLiquido: -1,
            },
            { ...receipt, valorLiquido: 0.21 },
          ],
        },
        { headers: { 'x-total-count': '103' } },
      ),
    );
  const input = { ...member, member_id: id, limit: 1 };
  const computedTotals = {
    basis: 'gross_minus_disallowed',
    grand_total: '9.20',
    totals_by_type: [
      { type: null, count: 101, amount: '10.10' },
      { type: 'Papel', count: 2, amount: '-0.90' },
    ],
  };
  const first = success(await runToolContract(searchExpensesTool, input));
  expect(first.data).toMatchObject({
    total: 103,
    next_offset: 1,
    grand_total: '9.11',
    totals_by_type: [
      { type: null, count: 101, amount: '10.21' },
      { type: 'Papel', count: 2, amount: '-1.10' },
    ],
    totals_by_supplier: [{ supplier: receipt.nomeFornecedor, count: 103, amount: '9.11' }],
    computed_totals: computedTotals,
    items: [{ amount: '0.10' }],
    notice: expect.stringContaining('gross less disallowed'),
  });
  expect(first.text).toContain('possible sign discrepancies');
  expect(first.text).toContain('API’s reported amounts');
  expect(first.text).toContain('computed_totals');
  expect(first.text).toContain('gross_minus_disallowed');
  expect(first.text).toContain('"10.10"');
  expect(first.text).toContain('"-0.90"');
  expect(first.text).toContain('"9.20"');
  expect(first.text).toContain('gross less disallowed');
  const last = success(await runToolContract(searchExpensesTool, { ...input, offset: 100 }));
  expect(last.data).toMatchObject({
    grand_total: '9.11',
    computed_totals: computedTotals,
    items: [{ amount: '-0.10', net_amount: '-0.10' }],
    notice: expect.stringContaining('possible sign discrepancies'),
  });
  expect(last.text).toContain('"-0.10"');
  const past = success(await runToolContract(searchExpensesTool, { ...input, offset: 103 }));
  expect(past.data).toMatchObject({
    items: [],
    computed_totals: computedTotals,
    next_offset: null,
  });
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('returns an empty ledger for a real deputy without receipts in the year', async () => {
  fetchMock.mockResolvedValueOnce(
    Response.json({ dados: [] }, { headers: { 'x-total-count': '0' } }),
  );
  const result = success(
    await runToolContract(searchExpensesTool, { chamber: 'camara', member_id: '9030', year: 2015 }),
  );
  expect(result.data).toMatchObject({ items: [], total: 0, grand_total: '0.00' });
  expect(result.text).toContain('Confirm the member ID with brparl_search_members');
});

it('fails with member_not_found for a Câmara ID the chamber never issued, on every call', async () => {
  const hint = 'Find the deputy with brparl_search_members and retry with the returned ID.';
  // `/deputados/99999999/despesas` HTTP 404 body, as captured from the Câmara.
  const body = {
    status: 404,
    title: 'Recurso não encontrado',
    detail: 'A URL passada se refere a um recurso que não existe no sistema.',
    code: 6,
  };
  fetchMock.mockImplementation(async () => Response.json(body, { status: 404 }));
  for (let call = 1; call <= 2; call++) {
    const result = await runToolContract(searchExpensesTool, {
      chamber: 'camara',
      member_id: '99999999',
    });
    expect(result).toMatchObject({
      isError: true,
      structuredContent: {
        error: {
          code: JsonRpcErrorCode.NotFound,
          data: { reason: 'member_not_found', recovery: { hint } },
        },
      },
    });
    const text = JSON.stringify(result.content);
    expect(text).toContain('member_not_found');
    expect(text).toContain(hint);
    expect(fetchMock).toHaveBeenCalledTimes(call);
  }
});

it('keeps the exact member-scoped keys and values in both chambers', async () => {
  const senadoSources = [
    'https://adm.senado.gov.br/adm-dadosabertos/api/v1/senadores/despesas_ceaps/2025',
    'https://adm.senado.gov.br/adm-dadosabertos/api/v1/senadores/5732/recursos-utilizados?ano=2025',
  ];
  fetchMock.mockImplementation(async (url) => {
    if (url.hostname === 'adm.senado.gov.br' && url.pathname.endsWith('/despesas_ceaps/2025'))
      return Response.json(ceaps2025);
    // `/senadores/5732/recursos-utilizados?ano=2025` HTTP 404 body, as captured from the Senado.
    if (url.hostname === 'adm.senado.gov.br' && url.pathname.endsWith('/5732/recursos-utilizados'))
      return Response.json(
        { statusCode: 404, msg: 'Senador não encontrado para o código: 5732', data: [] },
        { status: 404 },
      );
    if (url.hostname === 'dadosabertos.camara.leg.br')
      return Response.json(
        {
          dados: [
            {
              ...receipt,
              tipoDespesa: 'Papel',
              dataDocumento: '2019-06-03',
              tipoDocumento: 'Nota Fiscal',
              numDocumento: 12,
              urlDocumento: 'https://receipts.invalid/doc?id=7',
              cnpjCpfFornecedor: '99000000000001',
              valorDocumento: 1.5,
              valorGlosa: 0.25,
              valorLiquido: 1.25,
            },
            { ...receipt, cnpjCpfFornecedor: cpfA },
          ],
        },
        { headers: { 'x-total-count': '2' } },
      );
    throw new Error('Unexpected upstream route');
  });
  const travel = 'Passagens aéreas, aquáticas e terrestres nacionais';
  const lodging = 'Locomoção, hospedagem, alimentação, combustíveis e lubrificantes';
  const senado = success(
    await runToolContract(searchExpensesTool, {
      chamber: 'senado',
      member_id: '5732',
      year: 2025,
      limit: 2,
    }),
  );
  expect(JSON.parse(JSON.stringify(senado.data))).toStrictEqual({
    items: [
      {
        chamber: 'senado',
        receipt_id: '2269190',
        year: 2025,
        month: 9,
        date: '2025-09-29',
        type: lodging,
        supplier: 'POSTO PIRAJARA LIMITADA',
        document_type: 'Nota Fiscal Eletrônica',
        document_number: '869929',
        amount: '276.98',
      },
      {
        chamber: 'senado',
        receipt_id: '2271161',
        year: 2025,
        month: 9,
        date: '2025-09-18',
        type: travel,
        supplier: 'Aerotur Serviços',
        supplier_id: '05.120.923/0001-09',
        document_type: 'Fatura',
        document_number: '2251012222',
        amount: '1170.49',
      },
    ],
    grand_total: '2401.42',
    totals_by_type: [
      { type: lodging, count: 2, amount: '477.04' },
      { type: travel, count: 2, amount: '1924.38' },
    ],
    totals_by_supplier: [
      { supplier: 'POSTO PIRAJARA LIMITADA', count: 1, amount: '276.98' },
      {
        supplier: 'Aerotur Serviços',
        supplier_id: '05.120.923/0001-09',
        count: 2,
        amount: '1924.38',
      },
      { supplier: 'Auto Posto Roselanche LTDA', count: 1, amount: '200.06' },
    ],
    offset: 0,
    limit: 2,
    total: 4,
    next_offset: 2,
    coverage: [{ chamber: 'senado', status: 'ok', total: 4, applied_scope: { year: 2025 } }],
    sources: senadoSources,
    attribution: 'Senado Federal',
    notice: 'The separate Senado yearly quota summary is unavailable.',
  });
  const camara = success(
    await runToolContract(searchExpensesTool, { ...member, member_id: '9040' }),
  );
  expect(JSON.parse(JSON.stringify(camara.data))).toStrictEqual({
    items: [
      {
        chamber: 'camara',
        year: 2019,
        month: 6,
        date: '2019-06-03',
        type: 'Papel',
        supplier: 'Papelaria fictícia',
        supplier_id: '99000000000001',
        document_type: 'Nota Fiscal',
        document_number: '12',
        document_url: 'https://receipts.invalid/doc?id=7',
        amount: '1.25',
        gross_amount: '1.50',
        disallowed_amount: '0.25',
        net_amount: '1.25',
      },
      {
        chamber: 'camara',
        year: 2019,
        month: 6,
        type: null,
        supplier: 'Papelaria fictícia',
        supplier_id: '990.***.***-01',
        amount: '0.10',
        gross_amount: '0.31',
        disallowed_amount: '0.21',
        net_amount: '0.10',
      },
    ],
    grand_total: '1.35',
    totals_by_type: [
      { type: 'Papel', count: 1, amount: '1.25' },
      { type: null, count: 1, amount: '0.10' },
    ],
    totals_by_supplier: [
      { supplier: 'Papelaria fictícia', supplier_id: '99000000000001', count: 1, amount: '1.25' },
      { supplier: 'Papelaria fictícia', supplier_id: '990.***.***-01', count: 1, amount: '0.10' },
    ],
    offset: 0,
    limit: 25,
    total: 2,
    next_offset: null,
    coverage: [
      { chamber: 'camara', status: 'ok', total: 2, applied_scope: { year: 2019, month: 6 } },
    ],
    sources: ['https://dadosabertos.camara.leg.br/api/v2/deputados/9040/despesas'],
    attribution: 'Câmara dos Deputados',
  });
  for (const { text } of [senado, camara])
    for (const key of ['member_id', 'totals_by_member', 'member_count', 'supplier_total', 'name'])
      expect(text).not.toContain(`"${key}"`);
  expect(fetchMock.mock.calls.map(([url]) => url.hostname + url.pathname).sort()).toEqual([
    'adm.senado.gov.br/adm-dadosabertos/api/v1/senadores/5732/recursos-utilizados',
    'adm.senado.gov.br/adm-dadosabertos/api/v1/senadores/despesas_ceaps/2025',
    'dadosabertos.camara.leg.br/api/v2/deputados/9040/despesas',
  ]);
});

/**
 * Synthetic CPF numbers with valid check digits, and look-alikes that must stay as published:
 * a failed check digit, a longer digit run, and company CNPJs.
 */
const cpf = {
  bare: '00000000191',
  formatted: '000.000.002-72',
  inName: '00000000434',
  documentFormatted: '000.000.003-53',
  documentBare: '00000000515',
  failedCheck: '00000000192',
  longerRun: '1000000003537',
  formattedFailedCheck: '000.000.001-00',
};

it('masks CPF numbers in Senado receipt text while keeping look-alikes and supplier grouping', async () => {
  const base = {
    ano: 2028,
    mes: 2,
    data: '2028-02-10',
    tipoDespesa: 'Material',
    tipoDocumento: 'Recibo',
    codSenador: 9060,
    nomeSenador: 'Senador fictício',
  };
  fetchMock.mockImplementation(async (url) => {
    if (url.hostname === 'adm.senado.gov.br' && url.pathname.endsWith('/despesas_ceaps/2028'))
      return Response.json([
        {
          ...base,
          id: 3,
          cpfCnpj: '12.345.678/0001-95',
          fornecedor: `MEI FICTÍCIO ${cpf.inName}`,
          documento: cpf.documentBare,
          detalhamento: `Passageiro ${cpf.bare}, acompanhante ${cpf.formatted}; protocolo ${cpf.failedCheck}; código ${cpf.longerRun}; empresa 12.345.678/0001-95 e 12345678000195; ${cpf.formattedFailedCheck}`,
          valorReembolsado: 1,
        },
        {
          ...base,
          id: 2,
          cpfCnpj: '12.345.678/0001-95',
          fornecedor: `MEI FICTÍCIO ${cpf.inName}`,
          documento: cpf.documentFormatted,
          detalhamento: null,
          valorReembolsado: 2,
        },
        {
          ...base,
          id: 1,
          cpfCnpj: '98.765.432/0001-98',
          fornecedor: 'Papelaria fictícia 2028',
          documento: 77,
          detalhamento: 'Material de escritório, nota 4521',
          valorReembolsado: 0.5,
        },
      ]);
    return Response.json({}, { status: 404 });
  });
  const masked = {
    supplier: 'MEI FICTÍCIO 000.***.***-34',
    details:
      'Passageiro 000.***.***-91, acompanhante 000.***.***-72; protocolo 00000000192; código 1000000003537; empresa 12.345.678/0001-95 e 12345678000195; 000.***.***-00',
  };
  const row = {
    chamber: 'senado',
    year: 2028,
    month: 2,
    date: '2028-02-10',
    type: 'Material',
    document_type: 'Recibo',
  };
  const context = createMockContext();
  const { receipts } = await senateYear(context, 2028, context.signal);
  expect(JSON.parse(JSON.stringify(receipts.map((entry) => entry.row)))).toStrictEqual([
    {
      ...row,
      receipt_id: '3',
      supplier: masked.supplier,
      supplier_id: '12.345.678/0001-95',
      document_number: cpf.documentBare,
      amount: '1.00',
      details: masked.details,
    },
    {
      ...row,
      receipt_id: '2',
      supplier: masked.supplier,
      supplier_id: '12.345.678/0001-95',
      document_number: '000.***.***-53',
      amount: '2.00',
    },
    {
      ...row,
      receipt_id: '1',
      supplier: 'Papelaria fictícia 2028',
      supplier_id: '98.765.432/0001-98',
      document_number: '77',
      amount: '0.50',
      details: 'Material de escritório, nota 4521',
    },
  ]);
  const raw = [cpf.bare, cpf.formatted, cpf.inName, cpf.documentFormatted];
  for (const args of [{ member_id: '9060' }, {}]) {
    const result = success(
      await runToolContract(searchExpensesTool, { chamber: 'senado', year: 2028, ...args }),
    );
    expect(result.data).toMatchObject({
      items: [
        { supplier: masked.supplier, document_number: cpf.documentBare, details: masked.details },
        { supplier: masked.supplier, document_number: '000.***.***-53' },
        { supplier: 'Papelaria fictícia 2028' },
      ],
      totals_by_supplier: [
        { supplier: masked.supplier, supplier_id: '12.345.678/0001-95', count: 2, amount: '3.00' },
        { supplier: 'Papelaria fictícia 2028', count: 1, amount: '0.50' },
      ],
    });
    for (const text of [masked.supplier, '000.***.***-91', '000.***.***-53', cpf.failedCheck])
      expect(result.text).toContain(text);
    for (const value of raw) expect(JSON.stringify(result)).not.toContain(value);
  }
});

it('masks CPF numbers in Câmara supplier names and formatted receipt numbers on both surfaces', async () => {
  fetchMock.mockResolvedValueOnce(
    Response.json({
      dados: [
        {
          ...receipt,
          nomeFornecedor: `MEI FICTÍCIO ${cpf.inName}`,
          cnpjCpfFornecedor: '12345678000195',
          numDocumento: cpf.documentBare,
        },
        {
          ...receipt,
          nomeFornecedor: `MEI FICTÍCIO ${cpf.inName}`,
          cnpjCpfFornecedor: '12345678000195',
          numDocumento: cpf.documentFormatted,
        },
      ],
    }),
  );
  const result = success(
    await runToolContract(searchExpensesTool, { ...member, member_id: '9050' }),
  );
  const supplier = 'MEI FICTÍCIO 000.***.***-34';
  expect(result.data).toMatchObject({
    items: [
      { supplier, supplier_id: '12345678000195', document_number: cpf.documentBare },
      { supplier, supplier_id: '12345678000195', document_number: '000.***.***-53' },
    ],
    totals_by_supplier: [{ supplier, supplier_id: '12345678000195', count: 2, amount: '0.20' }],
  });
  expect(result.data).toHaveProperty('totals_by_supplier.length', 1);
  expect(result.text).toContain(supplier);
  expect(result.text).toContain('000.***.***-53');
  for (const value of [cpf.inName, cpf.documentFormatted])
    expect(JSON.stringify(result)).not.toContain(value);
});

it('echoes the six-month Câmara window only when both year and month are omitted, and notes multi-year month queries', async () => {
  fetchMock.mockImplementation(async () =>
    Response.json(
      { dados: [{ ...receipt, ano: 2024, mes: 6 }] },
      { headers: { 'x-total-count': '1' } },
    ),
  );
  const neither = success(
    await runToolContract(searchExpensesTool, { chamber: 'camara', member_id: '9070' }),
  );
  expect(neither.data).toMatchObject({
    coverage: [{ applied_scope: { window: 'last six months' } }],
  });
  expect(neither.data).not.toHaveProperty('notice');

  const monthOnly = success(
    await runToolContract(searchExpensesTool, { chamber: 'camara', member_id: '9071', month: 6 }),
  );
  expect(monthOnly.data).toMatchObject({
    coverage: [{ applied_scope: { month: 6 } }],
    notice: expect.stringContaining('across multiple accounting years'),
  });
  expect(monthOnly.data).not.toHaveProperty('coverage.0.applied_scope.window');
  expect(monthOnly.text).not.toContain('last six months');
  expect(monthOnly.text).toContain('across multiple accounting years');

  const both = success(
    await runToolContract(searchExpensesTool, {
      chamber: 'camara',
      member_id: '9072',
      year: 2024,
      month: 6,
    }),
  );
  expect(both.data).toMatchObject({
    coverage: [{ applied_scope: { year: 2024, month: 6 } }],
  });
  expect(both.data).not.toHaveProperty('coverage.0.applied_scope.window');
  expect(both.data).not.toHaveProperty('notice');
});

it('preserves distinct Senado receipt_id values for otherwise identical CEAPS rows', async () => {
  const row = {
    ano: 2016,
    mes: 4,
    data: '2016-04-10',
    tipoDespesa: 'Material',
    fornecedor: 'Papelaria Duplicada',
    documento: '100',
    codSenador: 9080,
    valorReembolsado: 50,
  };
  fetchMock.mockImplementation(async (url) => {
    if (url.pathname.endsWith('/despesas_ceaps/2016'))
      return Response.json([
        { ...row, id: 7001 },
        { ...row, id: 7002 },
      ]);
    return Response.json({}, { status: 404 });
  });
  const result = success(
    await runToolContract(searchExpensesTool, {
      chamber: 'senado',
      year: 2016,
      member_id: '9080',
    }),
  );
  expect(result.data).toMatchObject({
    total: 2,
    grand_total: '100.00',
    items: [
      { receipt_id: '7002', amount: '50.00' },
      { receipt_id: '7001', amount: '50.00' },
    ],
  });
  expect(result.text).toContain('"receipt_id" ` ` "7002"');
  expect(result.text).toContain('"receipt_id" ` ` "7001"');
});
