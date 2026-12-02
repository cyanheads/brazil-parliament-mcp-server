/**
 * @fileoverview Search legislative bills published by Câmara and Senado.
 * @module mcp-server/tools/definitions/search-bills.tool
 */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { billRowSchema } from '../../../services/bills/bill-record.js';
import { searchBills } from '../../../services/bills/search-bills.js';
import { formatResult, pageInputs, pageSchema } from '../shared/page.js';
import { attribution, sourceCredit } from '../shared/source-credit.js';

/** Search for bills by canonical number, author, subject, or presentation date. */
export const searchBillsTool = tool('brparl_search_bills', {
  title: 'Search Brazilian Bills',
  description:
    'Find bills in Câmara dos Deputados and Senado Federal by type, number, identifier year, Portuguese keywords, author, or presentation dates. Use author_state for Câmara and in_progress for Senado. Set year to search older records. Call brparl_get_bill with an identifier or chamber and ID for status and history.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: z.strictObject({
    chamber: z
      .enum(['camara', 'senado', 'both'])
      .default('both')
      .describe('Select Câmara, Senado, or both chambers.'),
    type: z.string().optional().describe('Bill type abbreviation such as PL, PEC, or PLP.'),
    number: z
      .string()
      .optional()
      .describe(
        'Positive decimal bill number as a string, with an optional Senado reissue sequence such as 2163-41.',
      ),
    year: z
      .int()
      .min(1000)
      .max(9999)
      .optional()
      .describe('Four-digit year in the bill identifier.'),
    keywords: z.string().optional().describe('Portuguese keywords describing the bill.'),
    author: z.string().optional().describe('Bill author name.'),
    author_state: z.string().optional().describe('Câmara author state abbreviation, such as SP.'),
    in_progress: z
      .boolean()
      .optional()
      .describe('Filter Senado processes by whether they remain in progress.'),
    start_date: z
      .string()
      .optional()
      .describe('Inclusive presentation start day in YYYY-MM-DD. Pass end_date too.'),
    end_date: z
      .string()
      .optional()
      .describe('Inclusive presentation end day in YYYY-MM-DD. Pass start_date too.'),
    ...pageInputs,
  }),
  output: pageSchema(billRowSchema).omit({ notice: true }),
  enrichment: {
    attribution,
    notice: z
      .string()
      .optional()
      .describe('Applied limit, partial availability, or follow-up guidance.'),
  },
  async handler(input, ctx) {
    const { notice, ...page } = await searchBills(ctx, input);
    if (notice) ctx.enrich.notice(notice);
    ctx.enrich({ attribution: sourceCredit(page.sources) });
    return page;
  },
  format: (result) => [{ type: 'text', text: formatResult(result) }],
});
