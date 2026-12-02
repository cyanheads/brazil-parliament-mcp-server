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
    'Find votes by date range, bill identifier, Câmara body, or participating senator. Symbolic approvals may appear only in bill history. Pass the returned chamber and ID to brparl_get_vote for the full published roll and leadership orientations.',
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
        'Bill citation such as PL nº 2.338/2023 or a camara: selector from bill search. Includes associated procedure votes.',
      ),
    body: z
      .string()
      .optional()
      .describe(
        'Use plenary for either chamber or a positive Câmara body ID from brparl_list_reference with topic=committees.',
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
      reason: 'body_format',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The body is neither plenary nor a positive decimal Câmara body ID.',
      recovery: 'Use plenary or look up a Câmara committee ID with brparl_list_reference.',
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
