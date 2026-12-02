/**
 * @fileoverview Read all Câmara reimbursement pages and retain only the public ledger.
 * @module services/expenses/camara-expenses
 */
import { type Context, z } from '@cyanheads/mcp-ts-core';
import { serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import { camaraPages } from '../shared/camara-pages.js';
import { cachedProjection } from '../shared/projection-cache.js';
import { brl, type ExpenseRow, publicSupplierId, receiptUrl } from './expense-row.js';
import { quotaLedger } from './quota-ledger.js';

const documentNumber = z.union([z.string(), z.number()]).nullish();
const receipt = z.object({
  ano: z.number().int(),
  mes: z.number().int(),
  tipoDespesa: z.string().nullable(),
  dataDocumento: z.string().nullish(),
  tipoDocumento: z.string().nullish(),
  numDocumento: documentNumber,
  urlDocumento: z.string().nullish(),
  nomeFornecedor: z.string().nullable(),
  cnpjCpfFornecedor: z.string().nullish(),
  valorDocumento: z.number(),
  valorLiquido: z.number(),
  valorGlosa: z.number(),
});

function decodeReceipt(data: unknown) {
  const parsed = receipt.safeParse(data);
  if (!parsed.success)
    throw serviceUnavailable('The Câmara returned an unrecognized CEAP receipt.');
  const s = parsed.data;
  const row: ExpenseRow = {
    chamber: 'camara',
    year: s.ano,
    month: s.mes,
    date: s.dataDocumento ?? undefined,
    type: s.tipoDespesa,
    supplier: s.nomeFornecedor,
    supplier_id: publicSupplierId(s.cnpjCpfFornecedor),
    document_type: s.tipoDocumento ?? undefined,
    document_number: s.numDocumento == null ? undefined : String(s.numDocumento),
    document_url: receiptUrl(s.urlDocumento),
    amount: brl(s.valorLiquido),
    gross_amount: brl(s.valorDocumento),
    disallowed_amount: brl(s.valorGlosa),
    net_amount: brl(s.valorLiquido),
  };
  return {
    row,
    supplierKey: s.cnpjCpfFornecedor || JSON.stringify(['supplier', s.nomeFornecedor]),
  };
}

/** Only the completed, redacted projection can enter the shared cache. */
export function camaraLedger(
  ctx: Context,
  memberId: string,
  year: number | undefined,
  month: number | undefined,
  supplier: string | undefined,
  signal: AbortSignal,
) {
  const load = async (loadSignal: AbortSignal) => {
    const { items, headers } = await camaraPages(
      ctx,
      `/deputados/${memberId}/despesas`,
      {
        ano: year,
        mes: month,
        cnpjCpfFornecedor: supplier,
        ordenarPor: 'dataDocumento',
        ordem: 'DESC',
      },
      decodeReceipt,
      { signal: loadSignal, bypass: supplier?.length === 11 },
    );
    return { data: quotaLedger(items), headers };
  };
  if (supplier?.length === 11) return load(signal).then((result) => result.data);
  return cachedProjection(JSON.stringify(['ceap', memberId, year, month, supplier]), signal, load);
}
