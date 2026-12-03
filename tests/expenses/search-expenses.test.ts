/** Offline contracts for Câmara and Senado quota receipts. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { searchExpensesTool } from '@/mcp-server/tools/definitions/search-expenses.tool.js';
import { senateYear } from '@/services/expenses/ceaps.js';
import { success } from '../services/tool-wire.js';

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
      structuredContent: { error: { code: JsonRpcErrorCode.ServiceUnavailable } },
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
