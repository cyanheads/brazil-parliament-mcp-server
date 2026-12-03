/**
 * @fileoverview Search a member's parliamentary-quota receipts and aggregate the full query.
 * @module mcp-server/tools/definitions/search-expenses
 */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { camaraLedger } from '../../../services/expenses/camara-expenses.js';
import { ceapsFileUrl, senateLedger, senateTotals } from '../../../services/expenses/ceaps.js';
import { expenseRow } from '../../../services/expenses/expense-row.js';
import { isNotFound, isTransient, startOperation } from '../../../services/parliament-client.js';
import {
  brasiliaDay,
  camaraBase,
  senadoAdminBase,
} from '../../../services/shared/parliament-wire.js';
import { clampLimit, formatResult, pageInputs, pageSchema } from '../shared/page.js';
import { attribution, sourceCredit } from '../shared/source-credit.js';

const amount = z.string().describe('Amount in BRL with two decimal places.');
const count = z.number().int().describe('Number of receipts in this group.');
const totalsByType = z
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
  .describe('All expense-category totals for the complete query.');
const supplierPattern =
  /^(?:\d{11}|\d{14}|\d{3}\.\d{3}\.\d{3}-\d{2}|\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2})$/;

export const searchExpensesTool = tool('brparl_search_expenses', {
  title: 'Search Brazilian Quota Expenses',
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
      .describe('Quota accounting month, 1 through 12.'),
    supplier_id: z
      .preprocess(
        (v) => (typeof v === 'string' && !v.trim() ? undefined : v),
        z.string().trim().regex(supplierPattern).optional(),
      )
      .describe('Supplier CNPJ in either chamber, or CPF in Câmara, with or without punctuation.'),
    ...pageInputs,
  }),
  output: pageSchema(expenseRow)
    .omit({ notice: true })
    .extend({
      grand_total: amount,
      totals_by_type: totalsByType,
      computed_totals: z
        .object({
          basis: z.literal('gross_minus_disallowed').describe('Gross less disallowed per receipt.'),
          grand_total: amount,
          totals_by_type: totalsByType,
        })
        .optional()
        .describe(
          'Formula-based Câmara totals for the complete query when a possible sign discrepancy is detected.',
        ),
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
        .describe(
          'Official full-year Senado quota summary when published, independent of receipt filters.',
        ),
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
      when: 'A CPF supplier filter was requested for a senator.',
      recovery:
        'The Senado masks individual supplier identifiers. Remove the CPF filter, or use a company CNPJ.',
    },
  ],
  async handler(input, ctx) {
    const signal = startOperation(ctx);
    const { limit, notice: clampNotice } = clampLimit(input.limit, 25, 100);
    const offset = input.offset;
    const member = input.member_id.replace(/^0+/, '');
    const notices: string[] = clampNotice ? [clampNotice] : [];
    const sources: string[] = [];
    const scope: Record<string, string | number | boolean> = {};
    const supplier = input.supplier_id?.replace(/\D/g, '');
    let ledger: Awaited<ReturnType<typeof senateLedger>>;
    let published: Awaited<ReturnType<typeof senateTotals>>;
    let computedTotals: Awaited<ReturnType<typeof camaraLedger>>['computedTotals'];
    if (input.chamber === 'camara') {
      const result = await camaraLedger(ctx, member, input.year, input.month, supplier, signal);
      ledger = result.ledger;
      computedTotals = result.computedTotals;
      if (computedTotals)
        notices.push(
          'Câmara receipts show possible sign discrepancies. Signed totals use the API’s reported amounts. Computed totals sum gross less disallowed across all matching receipts.',
        );
      sources.push(`${camaraBase}/deputados/${member}/despesas`);
      if (input.year === undefined) scope.window = 'last six months';
      else scope.year = input.year;
      if (input.month !== undefined) scope.month = input.month;
    } else {
      if (supplier?.length === 11) throw ctx.fail('senado_filter_unsupported');
      const year = input.year ?? Number(brasiliaDay().slice(0, 4));
      scope.year = year;
      if (input.month !== undefined) scope.month = input.month;
      if (supplier !== undefined) scope.supplier_id = supplier;
      sources.push(
        ceapsFileUrl(year),
        `${senadoAdminBase}/api/v1/senadores/${member}/recursos-utilizados?ano=${year}`,
      );
      [ledger, published] = await Promise.all([
        senateLedger(ctx, member, year, { month: input.month, supplier }, signal),
        senateTotals(ctx, member, year, signal).catch((error: unknown): undefined => {
          signal.throwIfAborted();
          if (!isNotFound(error) && !isTransient(error)) throw error;
          return;
        }),
      ]);
      if (!published) notices.push('The separate Senado yearly quota summary is unavailable.');
    }
    const total = ledger.items.length;
    if (!total)
      notices.push(
        input.chamber === 'senado' && (input.month !== undefined || supplier !== undefined)
          ? 'No receipts matched the Senado filters. Check the accounting month or company CNPJ, or remove a filter to broaden the search.'
          : 'No receipts were found. Confirm the member ID with brparl_search_members or choose another year.',
      );
    else if (offset >= total)
      notices.push('The offset is past the last receipt. Use a smaller offset.');
    ctx.enrich({ attribution: sourceCredit(sources) });
    if (notices.length) ctx.enrich.notice(notices.join(' '));
    return {
      ...ledger,
      ...(computedTotals && { computed_totals: computedTotals }),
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
