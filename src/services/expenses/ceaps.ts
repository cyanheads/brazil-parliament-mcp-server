/**
 * @fileoverview Project and cache the Senate's annual CEAPS file independently of its yearly totals.
 * @module services/expenses/ceaps
 */
import { type Context, z } from '@cyanheads/mcp-ts-core';
import { serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import { senadoAdminGet } from '../parliament-client.js';
import { cachedProjection } from '../shared/projection-cache.js';
import { brl, type ExpenseRow, publicSupplierId } from './expense-row.js';

const id = z.union([z.number().int().nonnegative(), z.string().regex(/^\d+$/)]).transform(String);
const sourceRow = z.object({
  id,
  codSenador: id,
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

/** Retains only projected receipts. The year file contains every senator. */
export function senateYear(
  ctx: Context,
  year: number,
  signal: AbortSignal,
): Promise<SenateReceipt[]> {
  return cachedProjection(
    `ceaps:${year}`,
    signal,
    async (loadSignal) => {
      const response = await senadoAdminGet(
        ctx,
        `/api/v1/senadores/despesas_ceaps/${year}`,
        {},
        { signal: loadSignal },
      );
      const parsed = annualFile.safeParse(response.data);
      if (!parsed.success)
        throw serviceUnavailable('The Senate returned an unrecognized annual CEAPS file.');
      const supplierKeys = new Map<string, number>();
      const data = parsed.data.map((s): SenateReceipt => {
        // A masked identifier can refer to more than one supplier. Distinguish names
        // in that case and keep only a file-local group number after projection.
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
            year: s.ano,
            month: s.mes,
            date: s.data ?? undefined,
            type: s.tipoDespesa,
            supplier: s.fornecedor,
            supplier_id: publicSupplierId(s.cpfCnpj),
            document_type: s.tipoDocumento ?? undefined,
            document_number: s.documento == null ? undefined : String(s.documento),
            amount: brl(s.valorReembolsado),
            details: s.detalhamento ?? undefined,
          },
        };
      });
      return { data, headers: response.headers };
    },
    { ttlSeconds: 43200, ceaps: true },
  );
}

/** Return published names of classified expenses in a given Senate file. */
export async function senateExpenseTypes(
  ctx: Context,
  year: number,
  signal: AbortSignal,
): Promise<string[]> {
  const rows = await senateYear(ctx, year, signal);
  return Array.from(
    new Set(rows.flatMap(({ row }) => (row.type === null ? [] : [row.type]))),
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
    throw serviceUnavailable('The Senate returned an unrecognized yearly quota summary.');
  const records = parsed.data.data.filter((item) => item.ano === year);
  if (!records.length) return;
  if (records.length !== 1 || !records[0])
    throw serviceUnavailable('The Senate returned conflicting yearly quota summaries.');
  const quota = records[0].cotas;
  return {
    total: brl(quota.totalValor),
    categories: quota.despesas.map((item) => ({ type: item.recurso, amount: brl(item.valor) })),
  };
}
