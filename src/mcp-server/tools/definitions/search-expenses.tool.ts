/**
 * @fileoverview Search one member's or every senator's parliamentary-quota receipts and aggregate the full query.
 * @module mcp-server/tools/definitions/search-expenses
 */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { camaraLedger } from '../../../services/expenses/camara-expenses.js';
import {
  ceapsFileUrl,
  senateLedger,
  senateTotals,
  senateWideLedger,
} from '../../../services/expenses/ceaps.js';
import { expenseRow, foldExpenseType } from '../../../services/expenses/expense-row.js';
import { isNotFound, isTransient, startOperation } from '../../../services/parliament-client.js';
import { referenceSource } from '../../../services/reference/reference-service.js';
import {
  brasiliaDay,
  camaraBase,
  senadoAdminBase,
} from '../../../services/shared/parliament-wire.js';
import { blankAsOmitted } from '../shared/input-format.js';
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
    'Read one Brazilian deputy’s CEAP or senator’s CEAPS quota receipts, with totals by category and supplier over the full filtered set. Narrow by year, month, supplier_id, or expense_type (case- and accent-insensitive category substring from brparl_list_reference with topic: "expense_types" or totals_by_type). In Senado, omit member_id to read every senator’s receipts for the year with totals by senator, and each receipt carries receipt_id. Amounts are BRL and descriptions are in Portuguese. Find the member ID with brparl_search_members.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: z.object({
    chamber: z.enum(['camara', 'senado']).describe('Chamber of the member.'),
    member_id: blankAsOmitted(
      z
        .string()
        .trim()
        .regex(/^0*[1-9]\d*$/),
    ).describe(
      'Positive parliamentary member ID from brparl_search_members. Required for Câmara. Omit in Senado to search every senator.',
    ),
    year: z
      .number()
      .int()
      .min(1000)
      .max(9999)
      .optional()
      .describe(
        'Four-digit quota accounting year. Câmara searches span legislatures since 2008 when year or month is given. Month alone matches that month across years. Omit both for the last six months. In Senado, omitting year defaults to the current year.',
      ),
    month: z
      .number()
      .int()
      .min(1)
      .max(12)
      .optional()
      .describe('Quota accounting month, 1 through 12.'),
    supplier_id: blankAsOmitted(z.string().trim().regex(supplierPattern)).describe(
      'Supplier CNPJ in either chamber, or CPF in Câmara, with or without punctuation.',
    ),
    expense_type: blankAsOmitted(z.string().trim()).describe(
      'Expense category label or substring from brparl_list_reference (topic: "expense_types") or totals_by_type, ignoring case and accents. Filters receipts and totals before paging; senado_yearly_totals stays unfiltered.',
    ),
    ...pageInputs,
  }),
  output: pageSchema(expenseRow)
    .omit({ notice: true })
    .extend({
      grand_total: amount.describe(
        'Sum of amount in BRL across all matching receipts before paging.',
      ),
      totals_by_type: totalsByType,
      computed_totals: z
        .object({
          basis: z.literal('gross_minus_disallowed').describe('Gross less disallowed per receipt.'),
          grand_total: amount,
          totals_by_type: totalsByType,
        })
        .optional()
        .describe(
          'Gross less disallowed across all matching Câmara receipts when a possible sign discrepancy is detected. This formula can differ from reimbursed spending.',
        ),
      totals_by_supplier: z
        .array(
          z
            .object({
              supplier: z.string().nullable().describe('Payee as published.'),
              supplier_id: z.string().optional().describe('Company CNPJ or masked CPF.'),
              count,
              amount,
              member_count: z
                .number()
                .int()
                .optional()
                .describe(
                  'Senators who paid this payee, present when the search spans all senators.',
                ),
            })
            .describe('One payee with its receipt count and total.'),
        )
        .describe(
          'Supplier totals for the complete query: all of them for one member, or the offset and limit page across all senators, ranked by member_count, amount, supplier and supplier_id.',
        ),
      supplier_total: z
        .number()
        .int()
        .nonnegative()
        .optional()
        .describe(
          'Number of supplier totals across all pages, present when the search spans all senators.',
        ),
      totals_by_member: z
        .array(
          z
            .object({
              member_id: z.string().describe('Senator code from the CEAPS file.'),
              name: z
                .string()
                .nullable()
                .describe('Published senator name, or null when the file gives none or several.'),
              count,
              amount,
            })
            .describe('One senator with their receipt count and total.'),
        )
        .optional()
        .describe(
          'Every matching senator ranked by amount, then member_id, present when the search spans all senators.',
        ),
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
          'Official full-year Senado quota summary for one senator when published, independent of receipt filters.',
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
      when: 'A CPF supplier filter was requested for Senado receipts.',
      recovery:
        'The Senado masks individual supplier identifiers. Remove the CPF filter, or use a company CNPJ.',
    },
    {
      reason: 'member_required',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A Câmara expense search omits member_id.',
      recovery: 'Find a deputy with brparl_search_members and pass their ID as member_id.',
    },
    {
      reason: 'member_not_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'The Câmara publishes no deputy with this member_id.',
      recovery: 'Find the deputy with brparl_search_members and retry with the returned ID.',
      thrownBy: 'service',
    },
    {
      reason: 'expense_type_empty',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The expense_type filter is empty once accents are removed.',
      recovery:
        'Pass an expense category label or substring (or call brparl_list_reference with topic=expense_types), or omit expense_type.',
    },
  ],
  async handler(input, ctx) {
    const expenseType = input.expense_type;
    // A folded expense_type with nothing left would substring-match every classified receipt.
    if (expenseType !== undefined && foldExpenseType(expenseType) === undefined)
      throw ctx.fail(
        'expense_type_empty',
        'The expense_type filter is empty once accents are removed.',
      );
    const signal = startOperation(ctx);
    const { limit, notice: clampNotice } = clampLimit(input.limit, 25, 100);
    const offset = input.offset;
    const member = input.member_id?.replace(/^0+/, '');
    const notices: string[] = clampNotice ? [clampNotice] : [];
    const sources: string[] = [];
    const scope: Record<string, string | number | boolean> = {};
    const supplier = input.supplier_id?.replace(/\D/g, '');
    let ledger: Awaited<ReturnType<typeof senateLedger>>;
    let wide: Awaited<ReturnType<typeof senateWideLedger>> | undefined;
    let published: Awaited<ReturnType<typeof senateTotals>>;
    let computedTotals: Awaited<ReturnType<typeof camaraLedger>>['computedTotals'];
    if (input.chamber === 'camara') {
      if (member === undefined)
        throw ctx.fail(
          'member_required',
          'Câmara expense searches require member_id from brparl_search_members.',
        );
      const result = await camaraLedger(
        ctx,
        member,
        input.year,
        input.month,
        supplier,
        signal,
        expenseType,
      );
      ledger = result.ledger;
      computedTotals = result.computedTotals;
      if (result.adjusted)
        notices.push(
          'Câmara amount and spending totals count sign-reversed reimbursements as spending. net_amount retains the API’s published sign.',
        );
      if (computedTotals)
        notices.push(
          'Câmara receipts show possible sign discrepancies. computed_totals sums gross less disallowed across all matching receipts and can differ from spending.',
        );
      sources.push(`${camaraBase}/deputados/${member}/despesas`);
      if (input.year === undefined && input.month === undefined) {
        scope.window = 'last six months';
      } else {
        sources.push(referenceSource('camara', 'legislatures'));
        if (input.year !== undefined) scope.year = input.year;
        if (input.month !== undefined) scope.month = input.month;
        if (input.year === undefined && input.month !== undefined) {
          notices.push(
            'Câmara month-only expense searches return that calendar month across multiple accounting years. Pass year to scope results to a single year.',
          );
        }
      }
    } else {
      if (supplier?.length === 11) throw ctx.fail('senado_filter_unsupported');
      const year = input.year ?? Number(brasiliaDay().slice(0, 4));
      scope.year = year;
      if (input.month !== undefined) scope.month = input.month;
      if (supplier !== undefined) scope.supplier_id = supplier;
      const filters = { month: input.month, supplier, expenseType };
      sources.push(ceapsFileUrl(year));
      if (member === undefined) {
        wide = await senateWideLedger(ctx, year, filters, signal);
        ledger = wide;
      } else {
        sources.push(
          `${senadoAdminBase}/api/v1/senadores/${member}/recursos-utilizados?ano=${year}`,
        );
        [ledger, published] = await Promise.all([
          senateLedger(ctx, member, year, filters, signal),
          senateTotals(ctx, member, year, signal).catch((error: unknown): undefined => {
            signal.throwIfAborted();
            if (!isNotFound(error) && !isTransient(error)) throw error;
            return;
          }),
        ]);
        if (!published) notices.push('The separate Senado yearly quota summary is unavailable.');
      }
    }
    if (expenseType !== undefined) scope.expense_type = expenseType;
    const total = ledger.items.length;
    if (!total) {
      if (expenseType !== undefined)
        notices.push(
          'No receipts matched the expense_type filter. Call brparl_list_reference with topic: "expense_types" to see published categories, or remove a filter to broaden the search.',
        );
      else if (input.chamber === 'senado' && (input.month !== undefined || supplier !== undefined))
        notices.push(
          'No receipts matched the Senado filters. Check the accounting month or company CNPJ, or remove a filter to broaden the search.',
        );
      else if (wide)
        notices.push('No Senado receipts were found for this year. Choose another year.');
      else
        notices.push(
          'No receipts were found. Confirm the member ID with brparl_search_members or choose another year.',
        );
    } else if (offset >= total)
      notices.push('The offset is past the last receipt. Use a smaller offset.');
    ctx.enrich({ attribution: sourceCredit(sources) });
    if (notices.length) ctx.enrich.notice(notices.join(' '));
    return {
      ...ledger,
      ...(computedTotals && { computed_totals: computedTotals }),
      items: ledger.items.slice(offset, offset + limit),
      // Each supplier total has at least one receipt, so next_offset also continues this list.
      ...(wide && {
        totals_by_member: wide.totals_by_member,
        totals_by_supplier: wide.totals_by_supplier.slice(offset, offset + limit),
        supplier_total: wide.totals_by_supplier.length,
      }),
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
