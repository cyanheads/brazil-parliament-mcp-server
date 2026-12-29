/**
 * @fileoverview Read all Câmara reimbursement pages and retain only redacted public receipts.
 * @module services/expenses/camara-expenses
 */
import { type Context, z } from '@cyanheads/mcp-ts-core';
import { notFound } from '@cyanheads/mcp-ts-core/errors';
import { isNotFound } from '../parliament-client.js';
import { currentLegislature } from '../reference/reference-service.js';
import { camaraPages } from '../shared/camara-pages.js';
import { brasiliaDay, fold, upstreamShapeError } from '../shared/parliament-wire.js';
import { cachedProjection } from '../shared/projection-cache.js';
import {
  brlCents,
  type ExpenseRow,
  foldExpenseType,
  maskCpfs,
  maskFormattedCpfs,
  matchesExpenseType,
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

type CamaraExpenseRow = ExpenseRow & {
  disallowed_amount: string;
  gross_amount: string;
  net_amount: string;
};

interface CamaraReceipt {
  row: CamaraExpenseRow;
  /** Projection-local opaque group index; never holds raw CPFs. */
  supplierKey: string;
}

// Older CEAP telephone bills carry sub-cent amounts. Round decimal ties away from zero.
const cents = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  useGrouping: false,
  signDisplay: 'negative',
});

/** Ticket credits keep their sign. Postal and telephone charges can also have negative gross. */
function spendingAmount(s: z.infer<typeof receipt>, net: string): string {
  if (!net.startsWith('-')) return net;
  const type = s.tipoDespesa && fold(s.tipoDespesa).trim();
  if (type?.startsWith('PASSAGEM AEREA') && type !== 'PASSAGEM AEREA - REEMBOLSO') return net;
  return s.valorDocumento > s.valorGlosa || type === 'SERVICOS POSTAIS' || type === 'TELEFONIA'
    ? net.slice(1)
    : net;
}

function decodeReceipt(data: unknown, supplierKeys: Map<string, number>): CamaraReceipt {
  const parsed = receipt.safeParse(data);
  if (!parsed.success)
    throw upstreamShapeError('The Câmara returned an unrecognized CEAP receipt.');
  const s = parsed.data;
  const net = cents.format(s.valorLiquido);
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
    amount: spendingAmount(s, net),
    gross_amount: cents.format(s.valorDocumento),
    disallowed_amount: cents.format(s.valorGlosa),
    net_amount: net,
  } satisfies CamaraExpenseRow;
  // Raw CPFs only key an opaque projection-local group number; neither raw CPFs nor BigInts enter the cache.
  const key = s.cnpjCpfFornecedor || JSON.stringify(['supplier', s.nomeFornecedor]);
  const group = supplierKeys.get(key) ?? supplierKeys.size;
  supplierKeys.set(key, group);
  return { row, supplierKey: String(group) };
}

/** CEAP starts in the 53rd legislature. Bound the generated range by elapsed calendar years. */
async function ceapLegislatures(ctx: Context, signal: AbortSignal) {
  const day = brasiliaDay();
  const current = await currentLegislature(ctx, signal, 'camara', day);
  const first = 53;
  if (current < first || current - first > Number(day.slice(0, 4)) - 2007)
    throw upstreamShapeError('The Câmara returned an invalid current CEAP legislature.');
  return Array.from({ length: current - first + 1 }, (_, i) => first + i).join(',');
}

/** Retains only redacted, JSON-serializable receipts in the shared cache. */
export async function camaraReceipts(
  ctx: Context,
  memberId: string,
  year: number | undefined,
  month: number | undefined,
  supplier: string | undefined,
  signal: AbortSignal,
): Promise<readonly CamaraReceipt[]> {
  // Even an explicit term alone replaces the default six-month window.
  const idLegislatura =
    year === undefined && month === undefined ? undefined : await ceapLegislatures(ctx, signal);
  // A CPF filter is an individual's identifier: neither this cache nor the HTTP cache keeps it.
  const bypass = supplier?.length === 11;
  return cachedProjection(
    JSON.stringify(['ceap', memberId, year, month, supplier, idLegislatura]),
    signal,
    async (loadSignal) => {
      const supplierKeys = new Map<string, number>();
      const { items, headers } = await camaraPages(
        ctx,
        `/deputados/${memberId}/despesas`,
        {
          ano: year,
          mes: month,
          idLegislatura,
          cnpjCpfFornecedor: supplier,
          ordenarPor: 'dataDocumento',
          ordem: 'DESC',
        },
        (data) => decodeReceipt(data, supplierKeys),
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
      return { data: items, headers };
    },
    { bypass },
  );
}

/** Filter cached redacted Câmara receipts locally and compute complete totals. */
export async function camaraLedger(
  ctx: Context,
  memberId: string,
  year: number | undefined,
  month: number | undefined,
  supplier: string | undefined,
  signal: AbortSignal,
  expenseType?: string,
) {
  const receipts = await camaraReceipts(ctx, memberId, year, month, supplier, signal);
  const foldedType = foldExpenseType(expenseType);
  const filtered =
    foldedType === undefined
      ? receipts
      : receipts.filter(({ row }) => matchesExpenseType(row.type, foldedType));
  const computed = filtered.map((entry) => ({
    row: entry.row,
    computedCents: brlCents(entry.row.gross_amount) - brlCents(entry.row.disallowed_amount),
  }));
  // A sign reversal is a warning signal. The published net can also represent a credit.
  const possibleSignDiscrepancy = computed.some(
    ({ row, computedCents }) =>
      row.net_amount !== '0.00' && brlCents(row.net_amount) === -computedCents,
  );
  return {
    ledger: quotaLedger(filtered),
    adjusted: filtered.some(({ row }) => row.amount !== row.net_amount),
    computedTotals: possibleSignDiscrepancy ? computedQuotaTotals(computed) : undefined,
  };
}
