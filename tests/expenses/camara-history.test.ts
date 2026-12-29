/** Câmara calendar coverage, CEAP precision and spending signs across terms. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { searchExpensesTool } from '@/mcp-server/tools/definitions/search-expenses.tool.js';
import { success } from '../services/tool-wire.js';

const input = { chamber: 'camara', member_id: '73433' } as const;
const receipt = {
  ano: 2014,
  mes: 3,
  tipoDespesa: 'TELEFONIA',
  nomeFornecedor: null,
  valorDocumento: 72.466827,
  valorGlosa: 0,
  valorLiquido: 0,
};
const term = { id: 57, dataInicio: '2023-02-01', dataFim: '2027-01-31' };
const request = vi.fn<(url: URL, init?: RequestInit) => Promise<Response>>();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-02-01T02:59:59Z'));
  vi.stubGlobal('fetch', request.mockReset());
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('keeps the six-month default independent of the calendar and retains ticket credits', async () => {
  request.mockResolvedValueOnce(
    Response.json({
      dados: [
        {
          ...receipt,
          tipoDespesa: 'PASSAGEM AÉREA - RPA',
          valorDocumento: -815.93,
          valorLiquido: -815.93,
        },
      ],
    }),
  );
  const result = success(await runToolContract(searchExpensesTool, input));
  expect(result.data).toMatchObject({
    grand_total: '-815.93',
    items: [{ amount: '-815.93', net_amount: '-815.93' }],
  });
  expect(result.text).toContain('"-815.93"');
  expect(result.data).not.toHaveProperty('notice');
  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0]?.[0].searchParams.has('idLegislatura')).toBe(false);
});

it('refreshes the calendar and the filtered receipt cache on the Brasília term boundary', async () => {
  const next = { id: 58, dataInicio: '2027-02-01', dataFim: '2031-01-31' };
  const calendars = [[term], [next, term]];
  const queries: string[] = [];
  request.mockImplementation(async (url) => {
    if (url.pathname.endsWith('/legislaturas')) return Response.json({ dados: calendars.shift() });
    queries.push(url.search);
    return Response.json({ dados: [] });
  });
  const query = { ...input, month: 3, supplier_id: '33.972.298/0001-50', expense_type: 'telefone' };
  const before = success(await runToolContract(searchExpensesTool, query));
  expect(before.text).toContain('across multiple accounting years');
  expect(before.data).toMatchObject({ total: 0, grand_total: '0.00' });
  vi.setSystemTime(new Date('2027-02-01T03:00:00Z'));
  success(await runToolContract(searchExpensesTool, query));
  expect(queries.map((q) => new URLSearchParams(q).get('idLegislatura'))).toEqual([
    '53,54,55,56,57',
    '53,54,55,56,57,58',
  ]);
  for (const queryString of queries) {
    const params = new URLSearchParams(queryString);
    expect(params.get('mes')).toBe('3');
    expect(params.has('ano')).toBe(false);
    expect(params.get('cnpjCpfFornecedor')).toBe('33972298000150');
  }
});

it('fails an uncovered calendar and checks again after a short cache interval', async () => {
  vi.setSystemTime(new Date('2035-02-01T03:00:00Z'));
  let published = false;
  request.mockImplementation(async (url) => {
    if (!url.pathname.endsWith('/legislaturas')) return Response.json({ dados: [] });
    const latest = { id: 60, dataInicio: '2035-02-01', dataFim: '2039-01-31' };
    return Response.json(
      { dados: published ? [latest, term] : [term] },
      {
        headers: { 'cache-control': 'max-age=86400' },
      },
    );
  });
  const search = () => runToolContract(searchExpensesTool, { ...input, year: 2014 });
  const result = await search();
  expect(result).toMatchObject({
    isError: true,
    structuredContent: {
      error: {
        code: JsonRpcErrorCode.ServiceUnavailable,
        data: { reason: 'upstream_shape_error' },
      },
    },
  });
  expect(JSON.stringify(result.content)).toContain('legislature calendar');
  expect((await search()).isError).toBe(true);
  expect(request).toHaveBeenCalledTimes(1);
  published = true;
  vi.setSystemTime(new Date('2035-02-01T03:02:00Z'));
  expect(success(await search()).data).toMatchObject({ total: 0 });
  expect(request).toHaveBeenCalledTimes(3);
});

it.each([52, 999999])('rejects an implausible current legislature %i', async (id) => {
  vi.setSystemTime(new Date('2024-01-01T12:00:00Z'));
  request.mockResolvedValueOnce(
    Response.json({ dados: [{ ...term, id }] }, { headers: { 'cache-control': 'no-store' } }),
  );
  const result = await runToolContract(searchExpensesTool, { ...input, year: 2008 });
  expect(result).toMatchObject({
    isError: true,
    structuredContent: { error: { data: { reason: 'upstream_shape_error' } } },
  });
  expect(request).toHaveBeenCalledTimes(1);
});

it('propagates caller cancellation during an explicit-year calendar lookup', async () => {
  vi.setSystemTime(new Date('2031-02-01T03:00:00Z'));
  const controller = new AbortController();
  request.mockImplementation(async (_url, init) => {
    controller.abort();
    init?.signal?.throwIfAborted();
    return Response.json({ dados: [] });
  });
  const result = await runToolContract(
    searchExpensesTool,
    { ...input, year: 2014 },
    { context: { signal: controller.signal } },
  );
  expect(result).toMatchObject({
    isError: true,
    structuredContent: { error: { code: JsonRpcErrorCode.RequestCancelled } },
  });
  expect(request.mock.calls[0]?.[0].pathname).toBe('/api/v2/legislaturas');
  expect(request).toHaveBeenCalledTimes(1);
});

it('rounds each historical field to cents before summing, with half ties away from zero', async () => {
  request.mockImplementation(async (url) =>
    Response.json({
      dados: url.pathname.endsWith('/legislaturas')
        ? [term]
        : [
            receipt,
            {
              ...receipt,
              tipoDespesa: 'PASSAGEM AÉREA - RPA',
              valorDocumento: -1.005,
              valorLiquido: -1.005,
            },
            { ...receipt, valorDocumento: 1.005, valorGlosa: 0.005, valorLiquido: 0.995 },
            { ...receipt, valorDocumento: 0, valorLiquido: -0.004 },
          ],
    }),
  );
  const result = success(await runToolContract(searchExpensesTool, { ...input, year: 2014 }));
  expect(result.data).toMatchObject({
    grand_total: '-0.01',
    items: [
      { gross_amount: '72.47', net_amount: '0.00' },
      { gross_amount: '-1.01', amount: '-1.01' },
      { gross_amount: '1.01', disallowed_amount: '0.01', amount: '1.00' },
      { amount: '0.00', net_amount: '0.00' },
    ],
  });
  expect(result.text).toContain('"72.47"');
  expect(result.text).toContain('"-0.01"');
});

it.each([
  ['SERVIÇOS POSTAIS', -34.61, -34.61, '34.61'],
  ['TELEFONIA ', -247.01, -247.01, '247.01'],
  ['DIVULGAÇÃO DA ATIVIDADE PARLAMENTAR.', 10000, -8060.01, '8060.01'],
  ['PASSAGEM AÉREA - REEMBOLSO', 3265.62, -3109.47, '3109.47'],
] as const)(
  'explains isolated %s adjustments without a formula discrepancy',
  async (type, gross, net, amount) => {
    request.mockResolvedValueOnce(
      Response.json(
        {
          dados: [{ ...receipt, tipoDespesa: type, valorDocumento: gross, valorLiquido: net }],
        },
        { headers: { 'cache-control': 'no-store' } },
      ),
    );
    const result = success(
      await runToolContract(searchExpensesTool, { ...input, member_id: '66828' }),
    );
    expect(result.data).toMatchObject({
      grand_total: amount,
      totals_by_type: [{ amount }],
      totals_by_supplier: [{ amount }],
      items: [{ amount, net_amount: String(net) }],
      notice: expect.stringContaining('net_amount'),
    });
    expect(result.data).not.toHaveProperty('computed_totals');
    expect(result.text).toContain('net_amount');
    expect(result.text).toContain('sign');
    expect(result.text).toContain(amount);
  },
);
