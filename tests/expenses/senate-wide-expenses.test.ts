/** Senado quota receipts across every senator, read from the annual CEAPS file. */
import { z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { searchExpensesTool } from '@/mcp-server/tools/definitions/search-expenses.tool.js';
import { success } from '../services/tool-wire.js';
import ceaps2025 from './fixtures/ceaps-2025-sample.json' with { type: 'json' };

const fetchMock = vi.fn<(url: URL, init?: RequestInit) => Promise<Response>>();
const fileUrl = 'https://adm.senado.gov.br/adm-dadosabertos/api/v1/senadores/despesas_ceaps/2025';
const consulting =
  'Contratação de consultorias, assessorias, pesquisas, trabalhos técnicos e outros serviços de apoio ao exercício do mandato parlamentar';
const travel = 'Passagens aéreas, aquáticas e terrestres nacionais';
const lodging = 'Locomoção, hospedagem, alimentação, combustíveis e lubrificantes';
const bora = 'BORA COMUNICAÇÃO E MARKETING DIGITAL LTDA';
const aerotur = { supplier: 'Aerotur Serviços', supplier_id: '05.120.923/0001-09' };
/** Every supplier total of the 2025 sample, in the declared order. */
const suppliers2025 = [
  { ...aerotur, count: 7, amount: '9989.95', member_count: 2 },
  {
    supplier: bora,
    supplier_id: '31.837.019/0001-10',
    count: 3,
    amount: '75000.00',
    member_count: 1,
  },
  {
    supplier: 'CHIOVATO PARTICIPAÇÕES LTDA',
    supplier_id: '04.864.533/0001-72',
    count: 1,
    amount: '3500.00',
    member_count: 1,
  },
  {
    supplier: 'LATAM',
    supplier_id: '33.937.681/0001-78',
    count: 1,
    amount: '1306.77',
    member_count: 1,
  },
  // The file publishes a 13-digit cpfCnpj for these payees, so no identifier is shown.
  { supplier: 'POSTO PIRAJARA LIMITADA', count: 1, amount: '276.98', member_count: 1 },
  { supplier: 'Auto Posto Roselanche LTDA', count: 1, amount: '200.06', member_count: 1 },
];
/** Member and document number of each 2025 sample receipt, newest first, receipt ID descending on ties. */
const order2025 = [
  '35:464/E',
  '6372:4463310874',
  '6372:2265252663',
  '6372:2265251839',
  '6372:4463310473',
  '6372:2265004656',
  '35:454/E',
  '35:453/E',
  '35:MWIBCG',
  '5732:869929',
  '5732:2251012222',
  '5732:0005106474',
  '5732:673863',
  '6341:none',
];
interface WidePage {
  items: { member_id: string; document_number?: string }[];
  totals_by_supplier: unknown[];
}
const receiptKeys = (data: unknown) =>
  (data as WidePage).items.map((item) => `${item.member_id}:${item.document_number ?? 'none'}`);

beforeEach(() => {
  fetchMock.mockReset().mockImplementation(async (url) => {
    if (url.hostname === 'adm.senado.gov.br' && url.pathname.endsWith('/despesas_ceaps/2025'))
      return Response.json(ceaps2025);
    // `/senadores/5732/recursos-utilizados?ano=2025` HTTP 404 body, as captured from the Senado.
    if (url.hostname === 'adm.senado.gov.br' && url.pathname.endsWith('/5732/recursos-utilizados'))
      return Response.json(
        { statusCode: 404, msg: 'Senador não encontrado para o código: 5732', data: [] },
        { status: 404 },
      );
    throw new Error('Unexpected upstream route');
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const run = async (args: Record<string, unknown>) =>
  success(await runToolContract(searchExpensesTool, { chamber: 'senado', year: 2025, ...args }));

/** The cached year file serves every later call in this module, so it downloads at most once. */
function expectOnlyTheYearFile() {
  expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(1);
  for (const [url] of fetchMock.mock.calls) expect(url.href).toBe(fileUrl);
}

it('reads every senator’s receipts with totals by senator and supplier reach from one download', async () => {
  const first = await run({ limit: 2 });
  expect(JSON.parse(JSON.stringify(first.data))).toStrictEqual({
    items: [
      {
        chamber: 'senado',
        receipt_id: '2281378',
        member_id: '35',
        year: 2025,
        month: 12,
        date: '2025-12-30',
        type: consulting,
        supplier: bora,
        supplier_id: '31.837.019/0001-10',
        document_type: 'Nota Fiscal Eletrônica',
        document_number: '464/E',
        amount: '25000.00',
        details: ceaps2025[4]?.detalhamento,
      },
      {
        chamber: 'senado',
        receipt_id: '2296909',
        member_id: '6372',
        year: 2025,
        month: 12,
        date: '2025-12-19',
        type: travel,
        ...aerotur,
        document_type: 'Fatura',
        document_number: '4463310874',
        amount: '67.00',
      },
    ],
    grand_total: '90273.76',
    totals_by_type: [
      { type: consulting, count: 3, amount: '75000.00' },
      { type: travel, count: 8, amount: '11296.72' },
      { type: lodging, count: 2, amount: '477.04' },
      { type: null, count: 1, amount: '3500.00' },
    ],
    totals_by_member: [
      { member_id: '35', name: 'JADER BARBALHO', count: 4, amount: '76306.77' },
      { member_id: '6372', name: 'BRUNO BONETTI', count: 5, amount: '8065.57' },
      { member_id: '6341', name: 'HAMILTON MOURÃO', count: 1, amount: '3500.00' },
      { member_id: '5732', name: 'RODRIGO PACHECO', count: 4, amount: '2401.42' },
    ],
    totals_by_supplier: suppliers2025.slice(0, 2),
    supplier_total: 6,
    offset: 0,
    limit: 2,
    total: 14,
    next_offset: 2,
    coverage: [{ chamber: 'senado', status: 'ok', total: 14, applied_scope: { year: 2025 } }],
    sources: [fileUrl],
    attribution: 'Senado Federal',
  });
  for (const fragment of [
    '"member_id"',
    '"35"',
    '"totals_by_member"',
    '"JADER BARBALHO"',
    '"member_count"',
    '"supplier_total"',
    '"90273.76"',
    '\\r\\nDO MANDATO',
  ])
    expect(first.text).toContain(fragment);
  expect(first.text).not.toContain('senado_yearly_totals');
  expect(first.text).not.toContain('recursos-utilizados');

  const pacheco = await run({ member_id: '5732', limit: 1 });
  expect(pacheco.data).toMatchObject({ total: 4, grand_total: '2401.42' });
  for (const key of ['totals_by_member', 'supplier_total'])
    expect(pacheco.data).not.toHaveProperty(key);
  expect(pacheco.data).not.toHaveProperty('items.0.member_id');
  expect(pacheco.data).not.toHaveProperty('totals_by_supplier.0.member_count');
  expect(fetchMock.mock.calls.map(([url]) => url.pathname)).toEqual([
    '/adm-dadosabertos/api/v1/senadores/despesas_ceaps/2025',
    '/adm-dadosabertos/api/v1/senadores/5732/recursos-utilizados',
  ]);
});

it('pages supplier totals with the receipt offset, then continues receipts alone', async () => {
  const whole = await run({ limit: 200 });
  expect(whole.data).toMatchObject({
    limit: 100,
    total: 14,
    next_offset: null,
    supplier_total: 6,
    totals_by_supplier: suppliers2025,
  });
  expect(whole.text).toContain('capped at 100');
  expect(receiptKeys(whole.data)).toEqual(order2025);

  const pages: WidePage[] = [];
  for (let offset = 0; offset < 14; offset += 4) {
    const page = await run({ offset, limit: 4 });
    expect(page.data).toMatchObject({
      offset,
      supplier_total: 6,
      next_offset: offset + 4 < 14 ? offset + 4 : null,
    });
    pages.push(page.data as unknown as WidePage);
  }
  expect(pages.flatMap((page) => page.totals_by_supplier)).toEqual(suppliers2025);
  expect(pages.map((page) => page.totals_by_supplier.length)).toEqual([4, 2, 0, 0]);
  expect(pages.flatMap(receiptKeys)).toEqual(order2025);
  const beyondSuppliers = await run({ offset: 6, limit: 2 });
  expect(beyondSuppliers.data).toMatchObject({
    totals_by_supplier: [],
    supplier_total: 6,
    total: 14,
    next_offset: 8,
    items: [{ document_number: '454/E' }, { document_number: '453/E' }],
  });
  expect(beyondSuppliers.data).not.toHaveProperty('notice');
  const past = await run({ offset: 14 });
  expect(past.data).toMatchObject({
    items: [],
    totals_by_supplier: [],
    supplier_total: 6,
    grand_total: '90273.76',
    next_offset: null,
    notice: 'The offset is past the last receipt. Use a smaller offset.',
  });
  expect(past.text).toContain('past the last receipt');
  expectOnlyTheYearFile();
});

it('applies company and accounting-month filters to every senator before totals and pages', async () => {
  const company = await run({ supplier_id: '05120923000109', limit: 1 });
  expect(company.data).toMatchObject({
    total: 7,
    next_offset: 1,
    grand_total: '9989.95',
    items: [{ member_id: '6372', document_number: '4463310874' }],
    totals_by_member: [
      { member_id: '6372', name: 'BRUNO BONETTI', count: 5, amount: '8065.57' },
      { member_id: '5732', name: 'RODRIGO PACHECO', count: 2, amount: '1924.38' },
    ],
    totals_by_supplier: [suppliers2025[0]],
    supplier_total: 1,
    coverage: [{ applied_scope: { year: 2025, supplier_id: '05120923000109' } }],
  });
  expect(company.data).toHaveProperty('totals_by_member.length', 2);
  expect(company.text).toContain('"BRUNO BONETTI"');
  expect(company.text).not.toContain('"JADER BARBALHO"');

  const month = await run({ month: 11, supplier_id: '' });
  expect(month.data).toMatchObject({
    total: 2,
    grand_total: '26306.77',
    totals_by_type: [
      { type: consulting, count: 1, amount: '25000.00' },
      { type: travel, count: 1, amount: '1306.77' },
    ],
    totals_by_member: [{ member_id: '35', name: 'JADER BARBALHO', count: 2, amount: '26306.77' }],
    totals_by_supplier: [
      {
        supplier: bora,
        supplier_id: '31.837.019/0001-10',
        count: 1,
        amount: '25000.00',
        member_count: 1,
      },
      {
        supplier: 'LATAM',
        supplier_id: '33.937.681/0001-78',
        count: 1,
        amount: '1306.77',
        member_count: 1,
      },
    ],
    supplier_total: 2,
    coverage: [{ applied_scope: { year: 2025, month: 11 } }],
  });

  const miss = await run({ month: 2 });
  expect(miss.data).toMatchObject({
    items: [],
    total: 0,
    grand_total: '0.00',
    totals_by_type: [],
    totals_by_member: [],
    totals_by_supplier: [],
    supplier_total: 0,
    next_offset: null,
    notice:
      'No receipts matched the Senado filters. Check the accounting month or company CNPJ, or remove a filter to broaden the search.',
  });
  expect(miss.text).not.toContain('brparl_search_members');
  expectOnlyTheYearFile();
});

it('reports an empty year file without pointing to member identification', async () => {
  fetchMock.mockImplementation(async (url) => {
    if (url.hostname === 'adm.senado.gov.br' && url.pathname.endsWith('/despesas_ceaps/2031'))
      return Response.json([]);
    throw new Error('Unexpected upstream route');
  });
  const empty = await run({ year: 2031 });
  expect(empty.data).toMatchObject({
    items: [],
    total: 0,
    totals_by_member: [],
    totals_by_supplier: [],
    supplier_total: 0,
    notice: 'No Senado receipts were found for this year. Choose another year.',
  });
  expect(empty.text).toContain('Choose another year');
  expect(empty.text).not.toContain('brparl_search_members');
});

it('ranks ties by member code, then supplier name and identifier, and keeps unknown names null', async () => {
  const masked = '990.***.***-01';
  // Synthetic rows: one date, so the receipt ID orders them, newest first.
  const receipt = (
    id: number,
    codSenador: number | string,
    nomeSenador: string | null | undefined,
    cpfCnpj: string,
    fornecedor: string,
    valorReembolsado: number,
  ) => ({
    id,
    codSenador,
    ...(nomeSenador !== undefined && { nomeSenador }),
    ano: 2030,
    mes: 1,
    data: '2030-01-10',
    tipoDespesa: 'Material',
    cpfCnpj,
    fornecedor,
    valorReembolsado,
  });
  fetchMock.mockImplementation(async (url) => {
    if (url.hostname === 'adm.senado.gov.br' && url.pathname.endsWith('/despesas_ceaps/2030'))
      return Response.json([
        receipt(1, 2, '  ', '44.444.444/0001-44', 'Alfa', 1),
        receipt(2, 10, 'Nome B', '11.111.111/0001-11', 'Gama', 1),
        receipt(3, 10, 'Nome A', '22.222.222/0001-22', 'Gama', 1),
        receipt(4, '2', undefined, '33.333.333/0001-33', 'Beta', 1.25),
        receipt(5, 3, 'Nome C', masked, 'Pessoa fictícia', 0.25),
        receipt(6, 3, null, masked, 'Outra pessoa fictícia', 3),
        receipt(7, 10, 'Nome A', masked, 'Pessoa fictícia', 0.25),
      ]);
    throw new Error('Unexpected upstream route');
  });
  const supplier = (name: string, id: string, amount: string, members = 1, count = 1) => ({
    supplier: name,
    supplier_id: id,
    count,
    amount,
    member_count: members,
  });
  const expected = [
    supplier('Pessoa fictícia', masked, '0.50', 2, 2),
    supplier('Outra pessoa fictícia', masked, '3.00'),
    supplier('Beta', '33.333.333/0001-33', '1.25'),
    supplier('Alfa', '44.444.444/0001-44', '1.00'),
    supplier('Gama', '11.111.111/0001-11', '1.00'),
    supplier('Gama', '22.222.222/0001-22', '1.00'),
  ];
  const first = await run({ year: 2030, limit: 4 });
  expect(first.data).toMatchObject({
    total: 7,
    next_offset: 4,
    grand_total: '7.75',
    items: [
      { member_id: '10', supplier: 'Pessoa fictícia' },
      { member_id: '3', supplier: 'Outra pessoa fictícia' },
      { member_id: '3', supplier: 'Pessoa fictícia' },
      { member_id: '2', supplier: 'Beta' },
    ],
    totals_by_member: [
      { member_id: '3', name: 'Nome C', count: 2, amount: '3.25' },
      { member_id: '2', name: null, count: 2, amount: '2.25' },
      { member_id: '10', name: null, count: 3, amount: '2.25' },
    ],
    totals_by_supplier: expected.slice(0, 4),
    supplier_total: 6,
  });
  expect(first.text).toContain('` "name" ` ` "Nome C" `');
  expect(first.text.split('` "name" ` ` null `')).toHaveLength(3);
  const second = await run({ year: 2030, offset: 4, limit: 4 });
  expect(second.data).toMatchObject({
    next_offset: null,
    items: [
      { member_id: '10', supplier: 'Gama', supplier_id: '22.222.222/0001-22' },
      { member_id: '10', supplier: 'Gama', supplier_id: '11.111.111/0001-11' },
      { member_id: '2', supplier: 'Alfa' },
    ],
    totals_by_supplier: expected.slice(4),
  });
});

it('fails a Câmara search without member_id and a Senado CPF filter before any request', async () => {
  const hint = 'Find a deputy with brparl_search_members and pass their ID as member_id.';
  for (const member_id of [undefined, '', '   ']) {
    const result = await runToolContract(searchExpensesTool, { chamber: 'camara', member_id });
    expect(result).toMatchObject({
      isError: true,
      structuredContent: {
        error: {
          code: JsonRpcErrorCode.ValidationError,
          message: 'Câmara expense searches require member_id from brparl_search_members.',
          data: { reason: 'member_required', recovery: { hint } },
        },
      },
    });
    const text = JSON.stringify(result.content);
    expect(text).toContain('member_required');
    expect(text).toContain(hint);
  }
  const cpf = await runToolContract(searchExpensesTool, {
    chamber: 'senado',
    supplier_id: '990.000.000-01',
  });
  expect(cpf).toMatchObject({
    isError: true,
    structuredContent: {
      error: {
        code: JsonRpcErrorCode.ValidationError,
        data: { reason: 'senado_filter_unsupported' },
      },
    },
  });
  expect(JSON.stringify(cpf)).not.toContain('990.000.000-01');
  const invalid = await runToolContract(searchExpensesTool, { chamber: 'senado', member_id: '0' });
  expect(invalid).toMatchObject({
    isError: true,
    structuredContent: { error: { code: JsonRpcErrorCode.InvalidParams } },
  });
  expect(fetchMock).not.toHaveBeenCalled();
});

it('treats a blank Senado member_id as every senator', async () => {
  const blank = await run({ member_id: ' ', limit: 1 });
  expect(blank.data).toMatchObject({ total: 14, supplier_total: 6, sources: [fileUrl] });
  expect(blank.data).toHaveProperty('totals_by_member.3.member_id', '5732');
});

it('advertises member_id and expense_type as optional and the all-senator fields as optional outputs', () => {
  const input = z.toJSONSchema(searchExpensesTool.input, { io: 'input' }) as {
    required: string[];
    properties: Record<string, object>;
  };
  expect(input.required).toEqual(['chamber']);
  expect(input.properties.member_id).toMatchObject({ type: 'string', pattern: '^0*[1-9]\\d*$' });
  expect(input.properties.expense_type).toMatchObject({ type: 'string' });
  const output = z.toJSONSchema(searchExpensesTool.output, { io: 'output' }) as {
    required: string[];
    properties: Record<string, { items?: { required: string[]; properties: object } }>;
  };
  expect(output.required).not.toContain('totals_by_member');
  expect(output.required).not.toContain('supplier_total');
  expect(output.properties).toHaveProperty('totals_by_member');
  expect(output.properties).toHaveProperty('supplier_total');
  expect(output.properties.items?.items?.properties).toHaveProperty('member_id');
  expect(output.properties.items?.items?.required).not.toContain('member_id');
  expect(output.properties.totals_by_supplier?.items?.properties).toHaveProperty('member_count');
  expect(output.properties.totals_by_supplier?.items?.required).not.toContain('member_count');
});

it('filters all-senator receipts by expense_type before member, supplier, and category totals', async () => {
  const travelPage = await run({ expense_type: '  passagens aereas  ', limit: 2 });
  expect(travelPage.data).toMatchObject({
    total: 8,
    limit: 2,
    next_offset: 2,
    grand_total: '11296.72',
    totals_by_type: [{ type: travel, count: 8, amount: '11296.72' }],
    totals_by_member: [
      { member_id: '6372', name: 'BRUNO BONETTI', count: 5, amount: '8065.57' },
      { member_id: '5732', name: 'RODRIGO PACHECO', count: 2, amount: '1924.38' },
      { member_id: '35', name: 'JADER BARBALHO', count: 1, amount: '1306.77' },
    ],
    totals_by_supplier: [
      { ...aerotur, count: 7, amount: '9989.95', member_count: 2 },
      {
        supplier: 'LATAM',
        supplier_id: '33.937.681/0001-78',
        count: 1,
        amount: '1306.77',
        member_count: 1,
      },
    ],
    supplier_total: 2,
    coverage: [
      {
        chamber: 'senado',
        status: 'ok',
        total: 8,
        applied_scope: { year: 2025, expense_type: 'passagens aereas' },
      },
    ],
  });
  expect(travelPage.data).toHaveProperty('totals_by_member.length', 3);
  expect(travelPage.text).toContain('"11296.72"');
  expect(travelPage.text).toContain('"passagens aereas"');
  expect(travelPage.text).toContain('"BRUNO BONETTI"');
  expect(travelPage.text).not.toContain('"HAMILTON MOURÃO"');
  expect(travelPage.text).not.toContain(bora);

  // Paging boundaries on filtered all-senator results: past end and capped limit.
  const past = await run({ expense_type: 'passagens aereas', offset: 8 });
  expect(past.data).toMatchObject({
    items: [],
    totals_by_supplier: [],
    supplier_total: 2,
    total: 8,
    grand_total: '11296.72',
    next_offset: null,
    notice: 'The offset is past the last receipt. Use a smaller offset.',
  });
  const capped = await run({ expense_type: '\u0301 Passagens', limit: 200 });
  expect(capped.data).toMatchObject({
    total: 8,
    limit: 100,
    grand_total: '11296.72',
    supplier_total: 2,
    coverage: [{ applied_scope: { year: 2025, expense_type: '\u0301 Passagens' } }],
  });
  expect(capped.text).toContain('capped at 100');

  // Combines expense_type with month.
  const combined = await run({ month: 9, expense_type: 'passagens aereas' });
  expect(combined.data).toMatchObject({
    total: 2,
    grand_total: '1924.38',
    totals_by_member: [{ member_id: '5732', name: 'RODRIGO PACHECO', count: 2, amount: '1924.38' }],
    totals_by_supplier: [{ ...aerotur, count: 2, amount: '1924.38', member_count: 1 }],
    supplier_total: 1,
    coverage: [{ applied_scope: { year: 2025, month: 9, expense_type: 'passagens aereas' } }],
  });

  // Blank expense_type acts as omitted and retains type: null receipts.
  const blank = await run({ expense_type: '   ', limit: 1 });
  expect(blank.data).toMatchObject({
    total: 14,
    grand_total: '90273.76',
    supplier_total: 6,
    coverage: [{ applied_scope: { year: 2025 } }],
  });
  expect(blank.data).not.toHaveProperty('coverage.0.applied_scope.expense_type');

  // Zero matches emit the expense_types notice on both surfaces.
  const miss = await run({ expense_type: 'seguranca privada' });
  expect(miss.data).toMatchObject({
    items: [],
    total: 0,
    grand_total: '0.00',
    totals_by_type: [],
    totals_by_member: [],
    totals_by_supplier: [],
    supplier_total: 0,
    next_offset: null,
    coverage: [{ applied_scope: { year: 2025, expense_type: 'seguranca privada' } }],
    notice: expect.stringContaining('brparl_list_reference'),
  });
  expect(miss.data).toMatchObject({ notice: expect.stringContaining('expense_types') });
  expect(miss.text).toContain('brparl_list_reference');
  expect(miss.text).toContain('expense_types');
  expectOnlyTheYearFile();
});

it('matches trailing-space Senado labels and excludes null types in all-senator mode', async () => {
  const trailingSpaceType =
    'Aquisição de material de consumo para uso no escritório político, inclusive aquisição ou locação de software, despesas postais, aquisição de publicações, locação de móveis e de equipamentos. ';
  fetchMock.mockReset().mockImplementation(async (rawUrl) => {
    const url = new URL(rawUrl);
    if (
      url.hostname === 'adm.senado.gov.br' &&
      url.pathname === '/adm-dadosabertos/api/v1/senadores/despesas_ceaps/2032'
    ) {
      return Response.json([
        {
          id: 2268602,
          tipoDocumento: 'Nota Fiscal Eletrônica',
          ano: 2032,
          mes: 9,
          codSenador: 475,
          nomeSenador: 'CONFÚCIO MOURA',
          tipoDespesa: trailingSpaceType,
          cpfCnpj: '06.115.157/0001-49',
          fornecedor: 'INVISUAL TECNOLOGIA LTDA.',
          documento: '1251',
          data: '2032-10-01',
          detalhamento: 'Licenciamento solução de e-mail',
          valorReembolsado: 840,
        },
        {
          id: 2258757,
          tipoDocumento: 'Nota Fiscal Eletrônica',
          ano: 2032,
          mes: 6,
          codSenador: 5982,
          nomeSenador: 'ALESSANDRO VIEIRA',
          tipoDespesa: lodging,
          cpfCnpj: '13.179.247/0001-69',
          fornecedor: 'COMERCIAL MARIVAN LTDA',
          documento: '3875',
          data: '2032-06-04',
          detalhamento: null,
          valorReembolsado: 4000,
        },
        {
          id: 2248901,
          tipoDocumento: 'Recibo',
          ano: 2032,
          mes: 1,
          codSenador: 6341,
          nomeSenador: 'HAMILTON MOURÃO',
          tipoDespesa: null,
          cpfCnpj: '04.864.533/0001-72',
          fornecedor: 'CHIOVATO PARTICIPAÇÕES LTDA',
          documento: null,
          data: '2032-01-31',
          detalhamento: null,
          valorReembolsado: 3500,
        },
      ]);
    }
    throw new Error(`Unexpected upstream route: ${url.href}`);
  });
  const matched = await run({ year: 2032, expense_type: 'equipamentos.' });
  expect(matched.data).toMatchObject({
    total: 1,
    grand_total: '840.00',
    totals_by_type: [{ type: trailingSpaceType, count: 1, amount: '840.00' }],
    totals_by_member: [{ member_id: '475', name: 'CONFÚCIO MOURA', count: 1, amount: '840.00' }],
    supplier_total: 1,
    coverage: [{ applied_scope: { year: 2032, expense_type: 'equipamentos.' } }],
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('rejects combining-mark-only expense_type in all-senator mode before any request', async () => {
  const result = await runToolContract(searchExpensesTool, {
    chamber: 'senado',
    year: 2025,
    expense_type: '\u0301',
  });
  expect(result).toMatchObject({
    isError: true,
    structuredContent: {
      error: {
        code: JsonRpcErrorCode.ValidationError,
        data: { reason: 'expense_type_empty' },
      },
    },
  });
  expect(fetchMock).not.toHaveBeenCalled();
});
