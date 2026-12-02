/**
 * @fileoverview Search a member's parliamentary-quota receipts and aggregate the full query.
 * @module mcp-server/tools/definitions/search-expenses
 */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { camaraLedger } from '../../../services/expenses/camara-expenses.js';
import { senateTotals, senateYear } from '../../../services/expenses/ceaps.js';
import { expenseRow } from '../../../services/expenses/expense-row.js';
import { quotaLedger } from '../../../services/expenses/quota-ledger.js';
import { isNotFound, isTransient, startOperation } from '../../../services/parliament-client.js';
import { clampLimit, formatResult, pageInputs, pageSchema } from '../shared/page.js';
import { attribution, sourceCredit } from '../shared/source-credit.js';

const amount = z.string().describe('Amount in BRL with two decimal places.');
const count = z.number().int().describe('Number of receipts in this group.');
const supplierPattern =
  /^(?:\d{11}|\d{14}|\d{3}\.\d{3}\.\d{3}-\d{2}|\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2})$/;

export const searchExpensesTool = tool('brparl_search_expenses', {
  description:
    'Read one Brazilian deputy’s CEAP or senator’s CEAPS quota receipts, with totals by category and supplier over the full filtered set. Amounts are BRL and descriptions are in Portuguese. Find the member ID with brparl_search_members.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: z.object({
    chamber: z.enum(['camara', 'senado']).describe('Chamber of the member.'),
    member_id: z
      .string()
      .trim()
      .regex(/^0*[1-9]\d*$/)
      .describe('Positive parliamentary member ID from brparl_search_members.'),
    year: z
      .number()
      .int()
      .min(1000)
      .max(9999)
      .optional()
      .describe(
        'Four-digit quota accounting year. Defaults to the last six months in Câmara or the current year in Senado.',
      ),
    month: z
      .number()
      .int()
      .min(1)
      .max(12)
      .optional()
      .describe('Câmara accounting month, 1 through 12.'),
    supplier_id: z
      .preprocess(
        (v) => (typeof v === 'string' && !v.trim() ? undefined : v),
        z.string().trim().regex(supplierPattern).optional(),
      )
      .describe('Câmara supplier CPF or CNPJ, with or without punctuation.'),
    ...pageInputs,
  }),
  output: pageSchema(expenseRow)
    .omit({ notice: true })
    .extend({
      grand_total: amount,
      totals_by_type: z
        .array(
          z
            .object({
              type: z
                .string()
                .nullable()
                .describe('Published expense class or null for unclassified receipts.'),
              count,
              amount,
            })
            .describe('One spending category.'),
        )
        .describe('All expense-category totals for the complete query.'),
      totals_by_supplier: z
        .array(
          z
            .object({
              supplier: z.string().nullable().describe('Payee as published.'),
              supplier_id: z.string().optional().describe('Company CNPJ or masked CPF.'),
              count,
              amount,
            })
            .describe('One payee with its receipt count and total.'),
        )
        .describe('All supplier totals for the complete query.'),
      senado_yearly_totals: z
        .object({
          total: amount,
          categories: z
            .array(
              z
                .object({ type: z.string().describe('Official quota category.'), amount })
                .describe('Published annual category total.'),
            )
            .describe('Yearly Senate quota categories.'),
        })
        .optional()
        .describe('Separate official yearly Senado quota summary when published.'),
    }),
  enrichment: {
    attribution,
    notice: z
      .string()
      .optional()
      .describe('Empty-page guidance, source availability and page-size notices.'),
  },
  errors: [
    {
      reason: 'senado_filter_unsupported',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A month or supplier filter was requested for a senator.',
      recovery: 'Select camara or remove the month and supplier filters.',
    },
  ],
  async handler(input, ctx) {
    const signal = startOperation(ctx);
    const { limit, notice: clampNotice } = clampLimit(input.limit, 25, 100);
    const offset = input.offset ?? 0;
    const member = input.member_id.replace(/^0+/, '');
    const notices: string[] = clampNotice ? [clampNotice] : [];
    const sources: string[] = [];
    const scope: Record<string, string | number | boolean> = {};
    let ledger: ReturnType<typeof quotaLedger>;
    let published: Awaited<ReturnType<typeof senateTotals>>;
    if (input.chamber === 'camara') {
      const supplier = input.supplier_id?.replace(/\D/g, '');
      ledger = await camaraLedger(ctx, member, input.year, input.month, supplier, signal);
      sources.push(`https://dadosabertos.camara.leg.br/api/v2/deputados/${member}/despesas`);
      if (input.year === undefined) scope.window = 'last six months';
      else scope.year = input.year;
      if (input.month !== undefined) scope.month = input.month;
    } else {
      if (input.month !== undefined || input.supplier_id !== undefined)
        throw ctx.fail('senado_filter_unsupported');
      const year =
        input.year ??
        Number(
          new Intl.DateTimeFormat('en', { timeZone: 'America/Sao_Paulo', year: 'numeric' }).format(
            new Date(),
          ),
        );
      scope.year = year;
      sources.push(
        `https://adm.senado.gov.br/adm-dadosabertos/api/v1/senadores/despesas_ceaps/${year}`,
        `https://adm.senado.gov.br/adm-dadosabertos/api/v1/senadores/${member}/recursos-utilizados?ano=${year}`,
      );
      const [annual, summary] = await Promise.all([
        senateYear(ctx, year, signal),
        senateTotals(ctx, member, year, signal).catch((error: unknown): undefined => {
          signal.throwIfAborted();
          if (!isNotFound(error) && !isTransient(error)) throw error;
          return;
        }),
      ]);
      published = summary;
      if (!published) notices.push('The separate Senado yearly quota summary is unavailable.');
      const receipts = annual
        .filter((entry) => entry.memberId === member)
        .sort(
          (a, b) =>
            (b.row.date ?? '').localeCompare(a.row.date ?? '') ||
            b.receiptId.length - a.receiptId.length ||
            b.receiptId.localeCompare(a.receiptId),
        );
      ledger = quotaLedger(
        receipts.map((entry) => ({ row: entry.row, supplierKey: entry.supplierKey })),
      );
    }
    const total = ledger.items.length;
    if (!total)
      notices.push(
        'No receipts were found. Confirm the member ID with brparl_search_members or choose another year.',
      );
    else if (offset >= total)
      notices.push('The offset is past the last receipt. Use a smaller offset.');
    ctx.enrich({ attribution: sourceCredit(sources) });
    if (notices.length) ctx.enrich.notice(notices.join(' '));
    return {
      ...ledger,
      items: ledger.items.slice(offset, offset + limit),
      offset,
      limit,
      total,
      next_offset: offset + limit < total ? offset + limit : null,
      coverage: [{ chamber: input.chamber, status: 'ok' as const, total, applied_scope: scope }],
      sources,
      senado_yearly_totals: published,
    };
  },
  format: (result) => [{ type: 'text', text: formatResult(result) }],
});
