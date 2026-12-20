/**
 * @fileoverview Project and cache the Senate's annual CEAPS file independently of its yearly totals.
 * @module services/expenses/ceaps
 */
import { type Context, z } from '@cyanheads/mcp-ts-core';
import { senadoAdminGet } from '../parliament-client.js';
import { compareCode, senadoAdminBase, upstreamShapeError } from '../shared/parliament-wire.js';
import { cachedProjection } from '../shared/projection-cache.js';
import {
  brl,
  companySupplierId,
  type ExpenseRow,
  foldExpenseType,
  maskCpfs,
  maskFormattedCpfs,
  matchesExpenseType,
  publicSupplierId,
} from './expense-row.js';
import { memberQuotaLedger, quotaLedger } from './quota-ledger.js';

const id = z.union([z.number().int().nonnegative(), z.string().regex(/^\d+$/)]).transform(String);
const sourceRow = z.object({
  id,
  codSenador: id,
  nomeSenador: z.string().nullish(),
  ano: z.number().int(),
  mes: z.number().int(),
  data: z.string().nullish(),
  tipoDespesa: z.string().nullable(),
  fornecedor: z.string().nullable(),
  cpfCnpj: z.string().nullish(),
  documento: z.union([z.string(), z.number()]).nullish(),
  tipoDocumento: z.string().nullish(),
  valorReembolsado: z.number(),
  detalhamento: z.string().nullish(),
});
const annualFile = z.array(sourceRow);

interface SenateReceipt {
  memberId: string;
  receiptId: string;
  row: ExpenseRow;
  supplierKey: string;
}

interface SenateYear {
  /** Published name per senator code, or null when the file gives several. */
  names: Map<string, string | null>;
  /** Newest document date first, with the receipt ID breaking ties. */
  receipts: SenateReceipt[];
}

interface ReceiptFilters {
  expenseType?: string | undefined;
  month: number | undefined;
  supplier: string | undefined;
}

const ceapsPath = (year: number) => `/api/v1/senadores/despesas_ceaps/${year}`;

/** Official URL of one year's CEAPS file, which lists every senator's receipts. */
export function ceapsFileUrl(year: number): string {
  return senadoAdminBase + ceapsPath(year);
}

/** Retains only projected receipts, sorted once. The year file contains every senator. */
export function senateYear(ctx: Context, year: number, signal: AbortSignal): Promise<SenateYear> {
  return cachedProjection(
    `ceaps:${year}`,
    signal,
    async (loadSignal) => {
      const response = await senadoAdminGet(ctx, ceapsPath(year), {}, { signal: loadSignal });
      const parsed = annualFile.safeParse(response.data);
      if (!parsed.success)
        throw upstreamShapeError('Senado returned an unrecognized annual CEAPS file.');
      const supplierKeys = new Map<string, number>();
      const names = new Map<string, string | null>();
      const receipts = parsed.data.map((s): SenateReceipt => {
        // Rows that disagree on a code's name leave it unknown rather than picking one.
        if (s.nomeSenador?.trim()) {
          const known = names.get(s.codSenador);
          names.set(
            s.codSenador,
            known === undefined || known === s.nomeSenador ? s.nomeSenador : null,
          );
        }
        // A masked identifier can refer to more than one supplier. Distinguish names
        // in that case and keep only a file-local group number after projection.
        // Grouping uses the published name; only the displayed name is masked.
        const key =
          s.cpfCnpj && !s.cpfCnpj.includes('*')
            ? s.cpfCnpj
            : JSON.stringify([s.cpfCnpj, s.fornecedor]);
        const group = supplierKeys.get(key) ?? supplierKeys.size;
        supplierKeys.set(key, group);
        return {
          supplierKey: String(group),
          memberId: s.codSenador,
          receiptId: s.id,
          row: {
            chamber: 'senado',
            receipt_id: s.id,
            year: s.ano,
            month: s.mes,
            date: s.data ?? undefined,
            type: s.tipoDespesa,
            supplier: s.fornecedor && maskCpfs(s.fornecedor),
            supplier_id: publicSupplierId(s.cpfCnpj),
            document_type: s.tipoDocumento ?? undefined,
            document_number:
              s.documento == null ? undefined : maskFormattedCpfs(String(s.documento)),
            amount: brl(s.valorReembolsado),
            details: s.detalhamento == null ? undefined : maskCpfs(s.detalhamento),
          },
        };
      });
      // Filtering keeps this order, so no request sorts its own subset.
      receipts.sort(
        (a, b) =>
          (b.row.date ?? '').localeCompare(a.row.date ?? '') ||
          compareCode(b.receiptId, a.receiptId),
      );
      return { data: { names, receipts }, headers: response.headers };
    },
    { ttlSeconds: 43200, ceaps: true },
  );
}

function matchingReceipts(
  receipts: readonly SenateReceipt[],
  memberId: string | undefined,
  { month, supplier, expenseType }: ReceiptFilters,
) {
  const foldedType = foldExpenseType(expenseType);
  return receipts.filter(
    (entry) =>
      (memberId === undefined || entry.memberId === memberId) &&
      (month === undefined || entry.row.month === month) &&
      (supplier === undefined || companySupplierId(entry.row.supplier_id) === supplier) &&
      (foldedType === undefined || matchesExpenseType(entry.row.type, foldedType)),
  );
}

/** One senator's matching receipts from the annual file, newest first, with complete totals. */
export async function senateLedger(
  ctx: Context,
  memberId: string,
  year: number,
  filters: ReceiptFilters,
  signal: AbortSignal,
) {
  const { receipts } = await senateYear(ctx, year, signal);
  return quotaLedger(matchingReceipts(receipts, memberId, filters));
}

/** Every senator's matching receipts from the annual file, newest first, with totals by senator. */
export async function senateWideLedger(
  ctx: Context,
  year: number,
  filters: ReceiptFilters,
  signal: AbortSignal,
) {
  const { receipts, names } = await senateYear(ctx, year, signal);
  return memberQuotaLedger(matchingReceipts(receipts, undefined, filters), names);
}

/** Return published names of classified expenses in a given Senate file. */
export async function senateExpenseTypes(
  ctx: Context,
  year: number,
  signal: AbortSignal,
): Promise<string[]> {
  const { receipts } = await senateYear(ctx, year, signal);
  return Array.from(
    new Set(receipts.flatMap(({ row }) => (row.type === null ? [] : [row.type]))),
  ).sort();
}

const senatorSummary = z.object({
  statusCode: z.literal(200),
  data: z.array(
    z.object({
      ano: z.number().int(),
      cotas: z.object({
        despesas: z.array(z.object({ recurso: z.string(), valor: z.number() })),
        totalValor: z.number(),
      }),
    }),
  ),
});

/** Official senator totals are a separate source and can differ from itemized receipts. */
export async function senateTotals(
  ctx: Context,
  memberId: string,
  year: number,
  signal: AbortSignal,
) {
  const response = await senadoAdminGet(
    ctx,
    `/api/v1/senadores/${memberId}/recursos-utilizados`,
    { ano: year },
    { signal },
  );
  const parsed = senatorSummary.safeParse(response.data);
  if (!parsed.success)
    throw upstreamShapeError('Senado returned an unrecognized yearly quota summary.');
  const [record, ...conflicting] = parsed.data.data.filter((item) => item.ano === year);
  if (!record) return;
  if (conflicting.length)
    throw upstreamShapeError('Senado returned conflicting yearly quota summaries.');
  const quota = record.cotas;
  return {
    total: brl(quota.totalValor),
    categories: quota.despesas.map((item) => ({ type: item.recurso, amount: brl(item.valor) })),
  };
}
