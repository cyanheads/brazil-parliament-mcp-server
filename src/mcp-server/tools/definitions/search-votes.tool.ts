/** @fileoverview Find votes by date, bill, parliamentary body or senator. */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { searchVotes } from '../../../services/votes/search-votes.js';
import { voteRowSchema } from '../../../services/votes/vote-row.js';
import { optionalDayInput, optionalDecimalInput } from '../shared/input-format.js';
import { formatResult, pageInputs, pageSchema } from '../shared/page.js';
import { attribution, sourceCredit } from '../shared/source-credit.js';

/** Search official Câmara and Senado vote records. */
export const searchVotesTool = tool('brparl_search_votes', {
  title: 'Search Brazilian Votes',
  description:
    'Find votes by date range, bill identifier, parliamentary body (plenary, committees for all Senado committee votes on a bill, Câmara numeric body ID, or Senado committee abbreviation such as CCJ), or participating senator. Câmara date searches use the vote date and order each date segment by latest registration, with missing times last. Symbolic approvals may appear only in bill history. Pass the returned chamber and ID to brparl_get_vote for the paged member roll and leadership orientations. Pass next_offset as offset with the same filters to continue the roll.',
  annotations: {
    readOnlyHint: true,
    idempotentHint: true,
    openWorldHint: true,
  },
  input: z.strictObject({
    chamber: z
      .enum(['camara', 'senado', 'both'])
      .default('both')
      .describe('Search Câmara, Senado, or both. Combined results list Câmara first.'),
    start_date: optionalDayInput.describe(
      'Inclusive YYYY-MM-DD start. Pass end_date as well. Unscoped Câmara and Senado searches default to 30 days and 12 months, respectively.',
    ),
    end_date: optionalDayInput.describe(
      'Inclusive YYYY-MM-DD end. A date-only Senado window is at most one calendar year.',
    ),
    bill: z
      .string()
      .optional()
      .describe(
        'Bill citation such as PL 2338/2023 or PL2338/2023, or a camara: selector from bill search. MP means MPV. Use a space after a type containing digits. Includes associated procedure votes.',
      ),
    body: z
      .string()
      .optional()
      .describe(
        'Use plenary for either chamber, committees to list all Senado committee votes on a bill (requires bill), a positive Câmara numeric code, or a Senado committee abbreviation (details.sigla such as CCJ; requires bill or start_date and end_date). Find a Câmara numeric code or Senado details.sigla with brparl_list_reference using topic=committees and a query such as CCJC or CCJ.',
      ),
    senator_id: optionalDecimalInput.describe(
      'Positive Senado member ID from brparl_search_members. Matches published participation.',
    ),
    ...pageInputs,
  }),
  output: pageSchema(voteRowSchema).omit({ notice: true }).strict(),
  enrichment: {
    attribution,
    notice: z
      .string()
      .optional()
      .describe('Empty-result guidance, page limit changes, or partial coverage caveats.'),
  },
  errors: [
    {
      reason: 'identifier_format',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The bill citation cannot be parsed.',
      recovery: 'Use a bill citation in TYPE NUMBER/YEAR form, such as PL 2338/2023.',
      thrownBy: 'service',
    },
    {
      reason: 'date_invalid',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A date is invalid or start_date is after end_date.',
      recovery: 'Use real YYYY-MM-DD dates with start_date on or before end_date.',
      thrownBy: 'service',
    },
    {
      reason: 'date_pair_required',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A required start_date or end_date is missing.',
      recovery: 'Provide both start_date and end_date.',
      thrownBy: 'service',
    },
    {
      reason: 'date_window_exceeded',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A date-only search that includes Senado exceeds one calendar year.',
      recovery: 'Shorten the date-only Senado window to one calendar year or less.',
      thrownBy: 'service',
    },
    {
      reason: 'filter_unsupported_for_chamber',
      code: JsonRpcErrorCode.ValidationError,
      when: 'No selected chamber supports all requested filters. Numeric body and camara: bill selectors require Câmara, and senator_id, body=committees, and Senado committee abbreviations require Senado.',
      recovery:
        'Use Câmara with a numeric body or Senado with senator_id, and remove the incompatible filter.',
      thrownBy: 'service',
    },
    {
      reason: 'body_format',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The body is not plenary, committees (for Senado bill searches), a positive decimal Câmara numeric code, or a valid Senado committee abbreviation.',
      recovery:
        'Use plenary, committees (for Senado bill searches), a Câmara numeric code (from brparl_list_reference with topic=committees and a query such as CCJC), or a Senado details.sigla (such as CCJ) with chamber=senado.',
      thrownBy: 'service',
    },
    {
      reason: 'scope_required',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A Senado committee vote search omits its required scope (bill for body=committees, or bill or a date range for a specific committee abbreviation).',
      recovery:
        'Provide bill (such as PLP 68/2024) or both start_date and end_date (at most one calendar year) alongside a Senado committee abbreviation.',
      thrownBy: 'service',
    },
    {
      reason: 'ambiguous_bill',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Multiple applicable bill records match the identifier.',
      recovery:
        'Call brparl_search_bills and pass a chamber and ID to brparl_get_bill to select the record.',
      thrownBy: 'service',
    },
  ],
  async handler(input, ctx) {
    const { notice, ...page } = await searchVotes(ctx, input);
    if (notice) ctx.enrich.notice(notice);
    ctx.enrich({ attribution: sourceCredit(page.sources) });
    return page;
  },
  format: (result) => [{ type: 'text', text: formatResult(result) }],
});
