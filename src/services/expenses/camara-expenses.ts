/**
 * @fileoverview Read all Câmara reimbursement pages and retain only the public ledger.
 * @module services/expenses/camara-expenses
 */
import { type Context, z } from '@cyanheads/mcp-ts-core';
import { notFound } from '@cyanheads/mcp-ts-core/errors';
import { isNotFound } from '../parliament-client.js';
import { camaraPages } from '../shared/camara-pages.js';
import { upstreamShapeError } from '../shared/parliament-wire.js';
import { cachedProjection } from '../shared/projection-cache.js';
import {
  brl,
  brlCents,
  type ExpenseRow,
  maskCpfs,
  maskFormattedCpfs,
  publicSupplierId,
  receiptUrl,
} from './expense-row.js';
import { computedQuotaTotals, quotaLedger } from './quota-ledger.js';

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
    throw upstreamShapeError('The Câmara returned an unrecognized CEAP receipt.');
  const s = parsed.data;
  const net = brl(s.valorLiquido);
  const row = {
    chamber: 'camara',
    year: s.ano,
    month: s.mes,
    date: s.dataDocumento ?? undefined,
    type: s.tipoDespesa,
    supplier: s.nomeFornecedor && maskCpfs(s.nomeFornecedor),
    supplier_id: publicSupplierId(s.cnpjCpfFornecedor),
    document_type: s.tipoDocumento ?? undefined,
    document_number: s.numDocumento == null ? undefined : maskFormattedCpfs(String(s.numDocumento)),
    document_url: receiptUrl(s.urlDocumento),
    amount: net,
    gross_amount: brl(s.valorDocumento),
    disallowed_amount: brl(s.valorGlosa),
    net_amount: net,
  } satisfies ExpenseRow;
  return {
    row,
    supplierKey: s.cnpjCpfFornecedor || JSON.stringify(['supplier', s.nomeFornecedor]),
    computedCents: brlCents(row.gross_amount) - brlCents(row.disallowed_amount),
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
  // A CPF filter is an individual's identifier: neither this cache nor the HTTP cache keeps it.
  const bypass = supplier?.length === 11;
  return cachedProjection(
    JSON.stringify(['ceap', memberId, year, month, supplier]),
    signal,
    async (loadSignal) => {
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
        { signal: loadSignal, bypass },
      ).catch((error: unknown) => {
        throw isNotFound(error)
          ? notFound(
              `The Câmara has no deputy with ID ${memberId}.`,
              { reason: 'member_not_found' },
              { cause: error },
            )
          : error;
      });
      // A sign reversal is a warning signal. The published net can also represent a credit.
      const possibleSignDiscrepancy = items.some(
        ({ row, computedCents }) =>
          row.net_amount !== '0.00' && brlCents(row.net_amount) === -computedCents,
      );
      return {
        data: {
          ledger: quotaLedger(items),
          computedTotals: possibleSignDiscrepancy ? computedQuotaTotals(items) : undefined,
        },
        headers,
      };
    },
    { bypass },
  );
}
