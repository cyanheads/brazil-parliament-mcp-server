/** Offline contracts for Câmara and Senado quota receipts. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { searchExpensesTool } from '@/mcp-server/tools/definitions/search-expenses.tool.js';
import { camaraReceipts } from '@/services/expenses/camara-expenses.js';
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
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-28T12:00:00Z'));
  fetchMock.mockReset().mockRejectedValue(new Error('Unexpected request'));
  vi.stubGlobal('fetch', async (url: URL, init?: RequestInit) => {
    if (url.pathname === '/api/v2/legislaturas')
      return Response.json({
        dados: [{ id: 57, dataInicio: '2023-02-01', dataFim: '2027-01-31' }],
      });
    return fetchMock(url, init);
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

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
      idLegislatura: '53,54,55,56,57',
      ordenarPor: 'dataDocumento',
      ordem: 'DESC',
      pagina: '1',
      itens: '100',
    },
    {
      ano: '2019',
      mes: '6',
      idLegislatura: '53,54,55,56,57',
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
    grand_total: '9.31',
    totals_by_type: [
      { type: null, count: 101, amount: '10.21' },
      { type: 'Papel', count: 2, amount: '-0.90' },
    ],
    totals_by_supplier: [{ supplier: receipt.nomeFornecedor, count: 103, amount: '9.31' }],
    computed_totals: computedTotals,
    items: [{ amount: '0.10' }],
    notice: expect.stringContaining('gross less disallowed'),
  });
  expect(first.text).toContain('possible sign discrepancies');
  expect(first.text).toContain('net_amount retains the API’s published sign');
  expect(first.text).toContain('computed_totals');
  expect(first.text).toContain('gross_minus_disallowed');
  expect(first.text).toContain('"10.10"');
  expect(first.text).toContain('"-0.90"');
  expect(first.text).toContain('"9.20"');
  expect(first.text).toContain('gross less disallowed');
  const last = success(await runToolContract(searchExpensesTool, { ...input, offset: 100 }));
  expect(last.data).toMatchObject({
    grand_total: '9.31',
    computed_totals: computedTotals,
    items: [{ amount: '0.10', net_amount: '-0.10' }],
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
    sources: [
      'https://dadosabertos.camara.leg.br/api/v2/deputados/9040/despesas',
      'https://dadosabertos.camara.leg.br/api/v2/legislaturas',
    ],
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

/** Real Câmara 2025 receipts from deputy 209787 plus cod 15 trailing-space and null-type rows. */
const camara209787Page1 = [
  ...Array.from({ length: 97 }, () => ({
    ano: 2025,
    mes: 1,
    tipoDespesa: 'MANUTENÇÃO DE ESCRITÓRIO DE APOIO À ATIVIDADE PARLAMENTAR',
    tipoDocumento: 'Nota Fiscal',
    dataDocumento: '2025-01-17T00:00:00',
    numDocumento: '719',
    valorDocumento: 100.0,
    urlDocumento:
      'https://www.camara.leg.br/cota-parlamentar/documentos/publ/3605/2025/7868854.pdf',
    nomeFornecedor: 'Nexter Outsourcing de Impressão LTDA',
    cnpjCpfFornecedor: '31364173000112',
    valorLiquido: -100.0,
    valorGlosa: 0.0,
  })),
  {
    ano: 2025,
    mes: 2,
    tipoDespesa: 'MANUTENÇÃO DE ESCRITÓRIO DE APOIO À ATIVIDADE PARLAMENTAR',
    tipoDocumento: 'Recibos/Outros',
    dataDocumento: '2025-02-03T00:00:00',
    numDocumento: '351290225021',
    valorDocumento: 1495.57,
    urlDocumento:
      'https://www.camara.leg.br/cota-parlamentar/documentos/publ/3605/2025/7864177.pdf',
    nomeFornecedor: 'condominio do edificio dr justo antonio',
    cnpjCpfFornecedor: '33651737000123',
    valorLiquido: -1359.61,
    valorGlosa: 135.96,
  },
  {
    ano: 2025,
    mes: 1,
    tipoDespesa: 'COMBUSTÍVEIS E LUBRIFICANTES.',
    tipoDocumento: 'Nota Fiscal',
    dataDocumento: '2025-01-14T00:00:00',
    numDocumento: '470255',
    valorDocumento: 234.37,
    urlDocumento:
      'https://www.camara.leg.br/cota-parlamentar/documentos/publ/3605/2025/7855830.pdf',
    nomeFornecedor: 'posto expresso amazonas',
    cnpjCpfFornecedor: '33972298000150',
    valorLiquido: -234.37,
    valorGlosa: 0.0,
  },
  {
    ano: 2025,
    mes: 1,
    tipoDespesa: 'PASSAGEM AÉREA - SIGEPA',
    tipoDocumento: 'Nota Fiscal',
    dataDocumento: '2025-01-22T12:00:00',
    numDocumento: '9572216578433',
    valorDocumento: 363.33,
    urlDocumento: null,
    nomeFornecedor: 'TAM',
    cnpjCpfFornecedor: '02012862000160',
    valorLiquido: 363.33,
    valorGlosa: 0.0,
  },
];

const camara209787Page2 = [
  {
    ano: 2025,
    mes: 1,
    tipoDespesa: 'COMBUSTÍVEIS E LUBRIFICANTES.',
    tipoDocumento: 'Nota Fiscal',
    dataDocumento: '2025-01-31T00:00:00',
    numDocumento: '49026',
    valorDocumento: 230.1,
    urlDocumento:
      'https://www.camara.leg.br/cota-parlamentar/documentos/publ/3605/2025/7866120.pdf',
    nomeFornecedor: 'RABELO DERIVADOS DE PETROLEO LTDA',
    cnpjCpfFornecedor: '42981407000197',
    valorLiquido: -230.1,
    valorGlosa: 0.0,
  },
  {
    ano: 2025,
    mes: 1,
    tipoDespesa: 'PASSAGEM AÉREA - SIGEPA',
    tipoDocumento: 'Nota Fiscal',
    dataDocumento: '2025-01-31T12:00:00',
    numDocumento: 'GHBI9P',
    valorDocumento: -1723.49,
    urlDocumento: null,
    nomeFornecedor: 'AZUL',
    cnpjCpfFornecedor: '09296295000160',
    valorLiquido: -1723.49,
    valorGlosa: 0.0,
  },
  {
    ano: 2025,
    mes: 1,
    tipoDespesa: 'LOCAÇÃO DE VEÍCULOS AUTOMOTORES OU FRETAMENTO DE EMBARCAÇÕES ',
    tipoDocumento: 'Recibos/Outros',
    dataDocumento: '2025-01-20T00:00:00',
    numDocumento: '000167',
    valorDocumento: 500.0,
    urlDocumento: null,
    nomeFornecedor: 'LOCADORA A',
    cnpjCpfFornecedor: cpfA,
    valorLiquido: 500.0,
    valorGlosa: 0.0,
  },
  {
    ano: 2025,
    mes: 1,
    tipoDespesa: 'LOCAÇÃO DE VEÍCULOS AUTOMOTORES OU FRETAMENTO DE EMBARCAÇÕES ',
    tipoDocumento: 'Recibos/Outros',
    dataDocumento: '2025-01-21T00:00:00',
    numDocumento: '000168',
    valorDocumento: 250.0,
    urlDocumento: null,
    nomeFornecedor: 'LOCADORA B',
    cnpjCpfFornecedor: cpfB,
    valorLiquido: 250.0,
    valorGlosa: 0.0,
  },
  {
    ano: 2025,
    mes: 1,
    tipoDespesa: null,
    tipoDocumento: 'Nota Fiscal',
    dataDocumento: null,
    numDocumento: '7950599',
    valorDocumento: 10.0,
    urlDocumento: null,
    nomeFornecedor: 'RAMAL',
    cnpjCpfFornecedor: '00000000000006',
    valorLiquido: 10.0,
    valorGlosa: 0.0,
  },
];

function stubCamara209787(memberId: string) {
  fetchMock.mockImplementation(async (rawUrl) => {
    const url = new URL(rawUrl);
    if (
      url.hostname === 'dadosabertos.camara.leg.br' &&
      url.pathname === `/api/v2/deputados/${memberId}/despesas`
    ) {
      const page = url.searchParams.get('pagina');
      if (page === '1') {
        return Response.json(
          {
            dados: camara209787Page1,
            links: [
              { rel: 'next', href: `/api/v2/deputados/${memberId}/despesas?pagina=2&itens=100` },
            ],
          },
          { headers: { 'x-total-count': '105' } },
        );
      }
      if (page === '2') {
        return Response.json({ dados: camara209787Page2 }, { headers: { 'x-total-count': '105' } });
      }
    }
    throw new Error(`Unexpected upstream route: ${url.href}`);
  });
}

it('characterizes unfiltered multi-page Câmara aggregation, sign discrepancy totals, and warm cache reuse', async () => {
  const memberId = '209786';
  stubCamara209787(memberId);
  const first = success(
    await runToolContract(searchExpensesTool, {
      chamber: 'camara',
      member_id: memberId,
      year: 2025,
      limit: 2,
    }),
  );
  expect(first.data).toMatchObject({
    total: 105,
    limit: 2,
    next_offset: 2,
    grand_total: '10923.92',
    totals_by_type: [
      {
        type: 'MANUTENÇÃO DE ESCRITÓRIO DE APOIO À ATIVIDADE PARLAMENTAR',
        count: 98,
        amount: '11059.61',
      },
      { type: 'COMBUSTÍVEIS E LUBRIFICANTES.', count: 2, amount: '464.47' },
      { type: 'PASSAGEM AÉREA - SIGEPA', count: 2, amount: '-1360.16' },
      {
        type: 'LOCAÇÃO DE VEÍCULOS AUTOMOTORES OU FRETAMENTO DE EMBARCAÇÕES ',
        count: 2,
        amount: '750.00',
      },
      { type: null, count: 1, amount: '10.00' },
    ],
    computed_totals: {
      basis: 'gross_minus_disallowed',
      grand_total: '10923.92',
      totals_by_type: [
        {
          type: 'MANUTENÇÃO DE ESCRITÓRIO DE APOIO À ATIVIDADE PARLAMENTAR',
          count: 98,
          amount: '11059.61',
        },
        { type: 'COMBUSTÍVEIS E LUBRIFICANTES.', count: 2, amount: '464.47' },
        { type: 'PASSAGEM AÉREA - SIGEPA', count: 2, amount: '-1360.16' },
        {
          type: 'LOCAÇÃO DE VEÍCULOS AUTOMOTORES OU FRETAMENTO DE EMBARCAÇÕES ',
          count: 2,
          amount: '750.00',
        },
        { type: null, count: 1, amount: '10.00' },
      ],
    },
    coverage: [{ chamber: 'camara', status: 'ok', total: 105, applied_scope: { year: 2025 } }],
    notice: expect.stringContaining('possible sign discrepancies'),
  });
  expect(first.text).toContain('"-100.00"');
  expect(first.text).toContain('"10923.92"');
  expect(JSON.stringify(first)).not.toMatch(/990(?:000000|111111)01/);
  expect(fetchMock).toHaveBeenCalledTimes(2);

  // Second call on the same deputy/year reuses the cached projection with 0 extra fetches.
  const second = success(
    await runToolContract(searchExpensesTool, {
      chamber: 'camara',
      member_id: memberId,
      year: 2025,
      offset: 102,
      limit: 5,
    }),
  );
  expect(second.data).toMatchObject({
    total: 105,
    next_offset: null,
    items: [
      { supplier: 'LOCADORA A', supplier_id: '990.***.***-01', amount: '500.00' },
      { supplier: 'LOCADORA B', supplier_id: '990.***.***-01', amount: '250.00' },
      { type: null, supplier: 'RAMAL', amount: '10.00' },
    ],
  });
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('filters Câmara receipts by expense_type, reuses the redacted cache across categories without raw CPFs, and isolates cache mutations', async () => {
  const memberId = '209787';
  stubCamara209787(memberId);

  // 1. Category with sign discrepancy across pages 1 and 2 (cold load: 2 requests).
  const fuel = success(
    await runToolContract(searchExpensesTool, {
      chamber: 'camara',
      member_id: memberId,
      year: 2025,
      expense_type: '  combustiveis  ',
      limit: 1,
    }),
  );
  expect(fuel.data).toMatchObject({
    total: 2,
    limit: 1,
    next_offset: 1,
    grand_total: '464.47',
    items: [
      {
        type: 'COMBUSTÍVEIS E LUBRIFICANTES.',
        supplier: 'posto expresso amazonas',
        amount: '234.37',
        net_amount: '-234.37',
      },
    ],
    totals_by_type: [{ type: 'COMBUSTÍVEIS E LUBRIFICANTES.', count: 2, amount: '464.47' }],
    totals_by_supplier: [
      { supplier: 'posto expresso amazonas', count: 1, amount: '234.37' },
      { supplier: 'RABELO DERIVADOS DE PETROLEO LTDA', count: 1, amount: '230.10' },
    ],
    computed_totals: {
      basis: 'gross_minus_disallowed',
      grand_total: '464.47',
      totals_by_type: [{ type: 'COMBUSTÍVEIS E LUBRIFICANTES.', count: 2, amount: '464.47' }],
    },
    coverage: [
      {
        chamber: 'camara',
        status: 'ok',
        total: 2,
        applied_scope: { year: 2025, expense_type: 'combustiveis' },
      },
    ],
    notice: expect.stringContaining('possible sign discrepancies'),
  });
  expect(fuel.text).toContain('"-234.37"');
  expect(fuel.text).toContain('"464.47"');
  expect(fuel.text).toContain('"combustiveis"');
  expect(fetchMock).toHaveBeenCalledTimes(2);

  // Mutate returned arrays and item properties to verify cache-mutation isolation.
  const mutableFuel = fuel.data as {
    items: Record<string, unknown>[];
    totals_by_type: unknown[];
    totals_by_supplier: unknown[];
  };
  const [firstItem] = mutableFuel.items;
  expect(firstItem).toBeDefined();
  if (firstItem) firstItem.amount = '999999.99';
  mutableFuel.items.push({ chamber: 'camara', amount: '1.00' });
  mutableFuel.totals_by_type.pop();
  mutableFuel.totals_by_supplier.pop();

  // 2. Category without sign discrepancy (warm cache: 0 extra upstream requests).
  const airfare = success(
    await runToolContract(searchExpensesTool, {
      chamber: 'camara',
      member_id: memberId,
      year: 2025,
      expense_type: 'passagem aerea',
    }),
  );
  expect(airfare.data).toMatchObject({
    total: 2,
    grand_total: '-1360.16',
    totals_by_type: [{ type: 'PASSAGEM AÉREA - SIGEPA', count: 2, amount: '-1360.16' }],
    totals_by_supplier: [
      { supplier: 'TAM', count: 1, amount: '363.33' },
      { supplier: 'AZUL', count: 1, amount: '-1723.49' },
    ],
    coverage: [
      {
        chamber: 'camara',
        status: 'ok',
        total: 2,
        applied_scope: { year: 2025, expense_type: 'passagem aerea' },
      },
    ],
  });
  expect(airfare.data).not.toHaveProperty('computed_totals');
  expect(airfare.data).not.toHaveProperty('notice');
  expect(airfare.text).toContain('"-1360.16"');
  expect(airfare.text).not.toContain('sign discrepancies');
  expect(fetchMock).toHaveBeenCalledTimes(2);

  // 3. Combining-mark + space prefix trims after folding.
  const combiningPrefix = success(
    await runToolContract(searchExpensesTool, {
      chamber: 'camara',
      member_id: memberId,
      year: 2025,
      expense_type: '\u0301 Passagem',
    }),
  );
  expect(combiningPrefix.data).toMatchObject({
    total: 2,
    grand_total: '-1360.16',
    coverage: [{ applied_scope: { year: 2025, expense_type: '\u0301 Passagem' } }],
  });
  expect(fetchMock).toHaveBeenCalledTimes(2);

  // 4. Câmara cod 15 trailing-space label matches substring and full label (with or without trailing space),
  // preserving distinct masked CPF supplier groups.
  const cod15Full = 'LOCAÇÃO DE VEÍCULOS AUTOMOTORES OU FRETAMENTO DE EMBARCAÇÕES';
  for (const label of ['fretamento de embarcacoes', cod15Full, `${cod15Full} `]) {
    const boats = success(
      await runToolContract(searchExpensesTool, {
        chamber: 'camara',
        member_id: memberId,
        year: 2025,
        expense_type: label,
      }),
    );
    expect(boats.data).toMatchObject({
      total: 2,
      grand_total: '750.00',
      totals_by_type: [{ type: `${cod15Full} `, count: 2, amount: '750.00' }],
      totals_by_supplier: [
        { supplier: 'LOCADORA A', supplier_id: '990.***.***-01', count: 1, amount: '500.00' },
        { supplier: 'LOCADORA B', supplier_id: '990.***.***-01', count: 1, amount: '250.00' },
      ],
      coverage: [{ applied_scope: { year: 2025, expense_type: label.trim() } }],
    });
    expect(JSON.stringify(boats)).not.toMatch(/990(?:000000|111111)01/);
  }
  expect(fetchMock).toHaveBeenCalledTimes(2);

  // 5. Re-read mutated category and unfiltered/blank calls: still exact and uncorrupted, 0 extra requests.
  const fuelAgain = success(
    await runToolContract(searchExpensesTool, {
      chamber: 'camara',
      member_id: memberId,
      year: 2025,
      expense_type: 'combustiveis',
      offset: 2,
    }),
  );
  expect(fuelAgain.data).toMatchObject({
    total: 2,
    items: [],
    grand_total: '464.47',
    totals_by_type: [{ type: 'COMBUSTÍVEIS E LUBRIFICANTES.', count: 2, amount: '464.47' }],
    notice: expect.stringContaining('past the last receipt'),
  });
  for (const blank of [undefined, '', '   ']) {
    const unfiltered = success(
      await runToolContract(searchExpensesTool, {
        chamber: 'camara',
        member_id: memberId,
        year: 2025,
        expense_type: blank,
        limit: 200,
      }),
    );
    expect(unfiltered.data).toMatchObject({
      total: 105,
      limit: 100,
      next_offset: 100,
      grand_total: '10923.92',
      computed_totals: { basis: 'gross_minus_disallowed', grand_total: '10923.92' },
      coverage: [{ applied_scope: { year: 2025 } }],
    });
    expect(unfiltered.data).not.toHaveProperty('coverage.0.applied_scope.expense_type');
    expect(unfiltered.text).toContain('capped at 100');
  }
  expect(fetchMock).toHaveBeenCalledTimes(2);

  // 6. Zero matches with nonblank expense_type points to brparl_list_reference (expense_types) on both surfaces.
  const miss = success(
    await runToolContract(searchExpensesTool, {
      chamber: 'camara',
      member_id: memberId,
      year: 2025,
      expense_type: 'categoria inexistente',
    }),
  );
  expect(miss.data).toMatchObject({
    total: 0,
    items: [],
    grand_total: '0.00',
    totals_by_type: [],
    totals_by_supplier: [],
    coverage: [{ applied_scope: { year: 2025, expense_type: 'categoria inexistente' } }],
    notice: expect.stringContaining('brparl_list_reference'),
  });
  expect(miss.data).toMatchObject({ notice: expect.stringContaining('expense_types') });
  expect(miss.data).not.toHaveProperty('computed_totals');
  expect(miss.text).toContain('brparl_list_reference');
  expect(miss.text).toContain('expense_types');
  expect(fetchMock).toHaveBeenCalledTimes(2);

  // 7. Shared projection cache holds JSON-serializable redacted receipts with no raw CPFs and no BigInts.
  const ctx = createMockContext();
  const cached = await camaraReceipts(ctx, memberId, 2025, undefined, undefined, ctx.signal);
  expect(cached).toHaveLength(105);
  const serialized = JSON.stringify(cached);
  expect(serialized).not.toContain(cpfA);
  expect(serialized).not.toContain(cpfB);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('serves unfiltered-then-filtered Câmara calls in reverse order from the same warm cache, and keeps CPF bypass uncached', async () => {
  const memberId = '209788';
  stubCamara209787(memberId);

  const full = success(
    await runToolContract(searchExpensesTool, {
      chamber: 'camara',
      member_id: memberId,
      year: 2025,
      limit: 1,
    }),
  );
  expect(full.data).toMatchObject({ total: 105, grand_total: '10923.92' });
  expect(fetchMock).toHaveBeenCalledTimes(2);

  const office = success(
    await runToolContract(searchExpensesTool, {
      chamber: 'camara',
      member_id: memberId,
      year: 2025,
      expense_type: 'manutencao de escritorio',
      limit: 1,
    }),
  );
  expect(office.data).toMatchObject({
    total: 98,
    grand_total: '11059.61',
    computed_totals: { grand_total: '11059.61' },
    coverage: [{ applied_scope: { year: 2025, expense_type: 'manutencao de escritorio' } }],
  });
  const again = success(
    await runToolContract(searchExpensesTool, {
      chamber: 'camara',
      member_id: memberId,
      year: 2025,
      limit: 1,
    }),
  );
  expect(again.data).toMatchObject({ total: 105, grand_total: '10923.92' });
  expect(fetchMock).toHaveBeenCalledTimes(2);

  // Default 6-month window echoes both window and expense_type.
  fetchMock.mockReset().mockImplementation(async (rawUrl) => {
    const url = new URL(rawUrl);
    if (
      url.hostname === 'dadosabertos.camara.leg.br' &&
      url.pathname === '/api/v2/deputados/209789/despesas'
    ) {
      return Response.json(
        { dados: [camara209787Page1[98]] },
        { headers: { 'x-total-count': '1' } },
      );
    }
    if (
      url.hostname === 'dadosabertos.camara.leg.br' &&
      url.pathname === '/api/v2/deputados/209790/despesas'
    ) {
      return Response.json(
        { dados: [camara209787Page1[98]] },
        { headers: { 'x-total-count': '1' } },
      );
    }
    if (
      url.hostname === 'dadosabertos.camara.leg.br' &&
      url.pathname === '/api/v2/deputados/209791/despesas'
    ) {
      return Response.json(
        { dados: [camara209787Page2[2], camara209787Page2[4]] },
        { headers: { 'x-total-count': '2' } },
      );
    }
    throw new Error(`Unexpected upstream route: ${url.href}`);
  });

  const windowed = success(
    await runToolContract(searchExpensesTool, {
      chamber: 'camara',
      member_id: '209789',
      expense_type: 'combustiveis',
    }),
  );
  expect(windowed.data).toMatchObject({
    total: 1,
    coverage: [{ applied_scope: { window: 'last six months', expense_type: 'combustiveis' } }],
  });

  // Month-only zero match carries both the multi-year notice and the expense_types notice.
  const monthMiss = success(
    await runToolContract(searchExpensesTool, {
      chamber: 'camara',
      member_id: '209790',
      month: 1,
      expense_type: 'telefonia',
    }),
  );
  expect(monthMiss.data).toMatchObject({
    total: 0,
    coverage: [{ applied_scope: { month: 1, expense_type: 'telefonia' } }],
    notice: expect.stringContaining('across multiple accounting years'),
  });
  expect(monthMiss.text).toContain('brparl_list_reference');
  expect(monthMiss.text).toContain('expense_types');

  // Raw CPF supplier filter bypasses cache on every call even with expense_type.
  for (let call = 1; call <= 2; call++) {
    const cpfFiltered = success(
      await runToolContract(searchExpensesTool, {
        chamber: 'camara',
        member_id: '209791',
        year: 2025,
        supplier_id: '990.000.000-01',
        expense_type: 'fretamento de embarcacoes',
      }),
    );
    expect(cpfFiltered.data).toMatchObject({
      total: 1,
      grand_total: '500.00',
      items: [{ supplier: 'LOCADORA A', supplier_id: '990.***.***-01', amount: '500.00' }],
    });
    expect(JSON.stringify(cpfFiltered)).not.toMatch(/990(?:\.000\.000-|000000)01/);
  }
  const cpfCalls = fetchMock.mock.calls.filter(([u]) => new URL(u).pathname.includes('/209791/'));
  expect(cpfCalls).toHaveLength(2);
  expect(cpfCalls.map(([, init]) => init?.cache)).toEqual(['no-store', 'no-store']);
});

it('filters single-senator Senado receipts by expense_type, handles trailing spaces/periods and null types, and keeps senado_yearly_totals unfiltered', async () => {
  // Real captured Senado CEAPS 2025 rows for Confúcio Moura (codSenador 475), stored under year 2029.
  const trailingSpaceType =
    'Aquisição de material de consumo para uso no escritório político, inclusive aquisição ou locação de software, despesas postais, aquisição de publicações, locação de móveis e de equipamentos. ';
  const trailingPeriodType =
    'Aluguel de imóveis para escritório político, compreendendo despesas concernentes a eles.';
  const senadoRows = [
    {
      id: 2265049,
      tipoDocumento: 'Nota Fiscal Eletrônica',
      ano: 2029,
      mes: 8,
      codSenador: 475,
      nomeSenador: 'CONFÚCIO MOURA',
      tipoDespesa: 'Divulgação da atividade parlamentar',
      cpfCnpj: '33.922.957/0001-44',
      fornecedor: 'LEIVINHA PEREIRA DE OLIVEIRA',
      documento: '308',
      data: '2029-08-25',
      detalhamento: 'Despesa com divulgação da atividade parlamentar',
      valorReembolsado: 700,
    },
    {
      id: 2267505,
      tipoDocumento: 'Recibo',
      ano: 2029,
      mes: 9,
      codSenador: 475,
      nomeSenador: 'CONFÚCIO MOURA',
      tipoDespesa: trailingPeriodType,
      cpfCnpj: '457.***.***-00',
      fornecedor: 'DANIEL SLAVIERO FÁVERO',
      documento: '09',
      data: '2029-09-10',
      detalhamento: 'Despesa com aluguel do escritório de apoio',
      valorReembolsado: 1387.75,
    },
    {
      id: 2268602,
      tipoDocumento: 'Nota Fiscal Eletrônica',
      ano: 2029,
      mes: 9,
      codSenador: 475,
      nomeSenador: 'CONFÚCIO MOURA',
      tipoDespesa: trailingSpaceType,
      cpfCnpj: '06.115.157/0001-49',
      fornecedor: 'INVISUAL TECNOLOGIA LTDA.',
      documento: '1251',
      data: '2029-10-01',
      detalhamento: 'Despesa com serviço de licenciamento solução de e-mail ref. setembro',
      valorReembolsado: 840,
    },
    {
      id: 2263019,
      tipoDocumento: 'Passagem / Bilhete / Código Localizador',
      ano: 2029,
      mes: 8,
      codSenador: 475,
      nomeSenador: 'CONFÚCIO MOURA',
      tipoDespesa: 'Passagens aéreas, aquáticas e terrestres nacionais',
      cpfCnpj: '14.443.929/0001-08',
      fornecedor: 'MERLY VIAGENS & TURISMO LTDA-ME',
      documento: 'QOBFDX',
      data: '2029-07-08',
      detalhamento: 'Companhia Aérea: LATAM, Localizador: QOBFDX.',
      valorReembolsado: 2969,
    },
    {
      id: 2248901,
      tipoDocumento: 'Recibo',
      ano: 2029,
      mes: 1,
      codSenador: 475,
      nomeSenador: 'CONFÚCIO MOURA',
      tipoDespesa: null,
      cpfCnpj: '04.864.533/0001-72',
      fornecedor: 'CHIOVATO PARTICIPAÇÕES LTDA',
      documento: null,
      data: '2029-01-31',
      detalhamento: null,
      valorReembolsado: 3500,
    },
  ];
  fetchMock.mockImplementation(async (rawUrl) => {
    const url = new URL(rawUrl);
    if (
      url.hostname === 'adm.senado.gov.br' &&
      url.pathname === '/adm-dadosabertos/api/v1/senadores/despesas_ceaps/2029'
    ) {
      return Response.json(senadoRows);
    }
    if (
      url.hostname === 'adm.senado.gov.br' &&
      url.pathname === '/adm-dadosabertos/api/v1/senadores/475/recursos-utilizados'
    ) {
      return Response.json({
        statusCode: 200,
        data: [
          {
            ano: 2029,
            cotas: {
              totalValor: 9396.75,
              despesas: [
                { recurso: 'Divulgação', valor: 700 },
                { recurso: 'Aluguel', valor: 1387.75 },
                { recurso: 'Material', valor: 840 },
                { recurso: 'Passagens', valor: 2969 },
              ],
            },
          },
        ],
      });
    }
    throw new Error(`Unexpected upstream route: ${url.href}`);
  });

  // Trailing-space category matches substring and full label (with or without trailing space).
  for (const query of [
    'aquisicao de material',
    'equipamentos.',
    trailingSpaceType.trim(),
    trailingSpaceType,
  ]) {
    const res = success(
      await runToolContract(searchExpensesTool, {
        chamber: 'senado',
        member_id: '475',
        year: 2029,
        expense_type: query,
      }),
    );
    expect(res.data).toMatchObject({
      total: 1,
      grand_total: '840.00',
      items: [{ receipt_id: '2268602', type: trailingSpaceType, amount: '840.00' }],
      totals_by_type: [{ type: trailingSpaceType, count: 1, amount: '840.00' }],
      totals_by_supplier: [{ supplier: 'INVISUAL TECNOLOGIA LTDA.', count: 1, amount: '840.00' }],
      senado_yearly_totals: { total: '9396.75' },
      coverage: [{ applied_scope: { year: 2029, expense_type: query.trim() } }],
    });
    expect(res.text).toContain('"840.00"');
    expect(res.text).toContain('"9396.75"');
  }

  // Trailing-period category and combining-mark prefix.
  const rent = success(
    await runToolContract(searchExpensesTool, {
      chamber: 'senado',
      member_id: '475',
      year: 2029,
      expense_type: 'aluguel de imoveis',
    }),
  );
  expect(rent.data).toMatchObject({
    total: 1,
    grand_total: '1387.75',
    items: [{ receipt_id: '2267505', type: trailingPeriodType }],
    senado_yearly_totals: { total: '9396.75' },
    coverage: [{ applied_scope: { year: 2029, expense_type: 'aluguel de imoveis' } }],
  });

  const prefix = success(
    await runToolContract(searchExpensesTool, {
      chamber: 'senado',
      member_id: '475',
      year: 2029,
      expense_type: '\u0301 Passagens',
    }),
  );
  expect(prefix.data).toMatchObject({
    total: 1,
    grand_total: '2969.00',
    items: [{ receipt_id: '2263019' }],
  });

  // Blank expense_type acts as omitted and includes type: null receipts.
  const blank = success(
    await runToolContract(searchExpensesTool, {
      chamber: 'senado',
      member_id: '475',
      year: 2029,
      expense_type: '   ',
    }),
  );
  expect(blank.data).toMatchObject({
    total: 5,
    grand_total: '9396.75',
    coverage: [{ applied_scope: { year: 2029 } }],
  });
  expect(blank.data).not.toHaveProperty('coverage.0.applied_scope.expense_type');

  // Zero matches emit the expense_types notice on both surfaces and preserve senado_yearly_totals.
  const miss = success(
    await runToolContract(searchExpensesTool, {
      chamber: 'senado',
      member_id: '475',
      year: 2029,
      expense_type: 'seguranca privada',
    }),
  );
  expect(miss.data).toMatchObject({
    total: 0,
    items: [],
    grand_total: '0.00',
    totals_by_type: [],
    totals_by_supplier: [],
    senado_yearly_totals: { total: '9396.75' },
    coverage: [{ applied_scope: { year: 2029, expense_type: 'seguranca privada' } }],
    notice: expect.stringContaining('brparl_list_reference'),
  });
  expect(miss.data).toMatchObject({ notice: expect.stringContaining('expense_types') });
  expect(miss.text).toContain('brparl_list_reference');
  expect(miss.text).toContain('expense_types');

  expect(
    fetchMock.mock.calls.filter(([u]) => new URL(u).pathname.includes('despesas_ceaps')),
  ).toHaveLength(1);
});

it('rejects combining-mark-only expense_type with expense_type_empty before any upstream request on both chambers', async () => {
  const hint =
    'Pass an expense category label or substring (or call brparl_list_reference with topic=expense_types), or omit expense_type.';
  const invalidValues = ['\u0301', ' \u0301\u0327 ', '\u0301 \u0327\t\u0303'];
  const targets = [
    { chamber: 'camara', member_id: '209787' },
    { chamber: 'camara' },
    { chamber: 'senado', member_id: '475' },
    { chamber: 'senado' },
  ] as const;
  for (const target of targets) {
    for (const expense_type of invalidValues) {
      const result = await runToolContract(searchExpensesTool, { ...target, expense_type });
      expect(result).toMatchObject({
        isError: true,
        structuredContent: {
          error: {
            code: JsonRpcErrorCode.ValidationError,
            message: 'The expense_type filter is empty once accents are removed.',
            data: { reason: 'expense_type_empty', recovery: { hint } },
          },
        },
      });
      const text = JSON.stringify(result.content);
      expect(text).toContain('expense_type_empty');
      expect(text).toContain(hint);
    }
  }
  expect(fetchMock).not.toHaveBeenCalled();
});
