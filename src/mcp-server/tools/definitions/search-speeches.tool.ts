/**
 * @fileoverview Find and read Câmara and Senado speeches in a scoped date window.
 * @module mcp-server/tools/definitions/search-speeches
 */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { fold } from '../../../services/shared/parliament-wire.js';
import { searchSpeeches } from '../../../services/speeches/search-speeches.js';
import { speechRow } from '../../../services/speeches/speech-list.js';
import { blankAsOmitted } from '../shared/input-format.js';
import { formatResult, pageInputs, pageSchema } from '../shared/page.js';
import { attribution, sourceCredit } from '../shared/source-credit.js';

export const searchSpeechesTool = tool('brparl_search_speeches', {
  title: 'Search Brazilian Speeches',
  description:
    'Read Portuguese speeches by a deputy or senator, or read all Senado plenary speeches within one month. Search the specified window with contains. Request include_text for complete verbatim transcripts.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: z.object({
    chamber: z.enum(['camara', 'senado']).describe('Chamber publishing the speeches.'),
    member_id: blankAsOmitted(
      z
        .string()
        .trim()
        .regex(/^0*[1-9]\d*$/)
        .transform((v) => v.replace(/^0+/, '')),
    ).describe('Member ID from brparl_search_members. Required for Câmara.'),
    start_date: blankAsOmitted(z.iso.date()).describe(
      'Inclusive YYYY-MM-DD start. Member windows may span one year and default to the past seven days in Câmara or 30 days in Senado. Senate-wide plenary searches require both dates within one month.',
    ),
    end_date: blankAsOmitted(z.iso.date()).describe(
      'Inclusive YYYY-MM-DD end. Provide both dates for an explicit window.',
    ),
    contains: blankAsOmitted(z.string().trim()).describe(
      'Literal Portuguese text to find in the selected speech window, ignoring case and accents. Excerpts show the first match when the transcript contains it.',
    ),
    include_text: z
      .boolean()
      .default(false)
      .describe('Include the complete available transcript for each selected speech.'),
    ...pageInputs,
    limit: z
      .int()
      .positive()
      .optional()
      .describe('Speeches per page. Defaults to 10 and caps at 50.'),
  }),
  output: pageSchema(speechRow).omit({ notice: true }),
  enrichment: {
    attribution,
    notice: z
      .string()
      .optional()
      .describe('Publication lag, incomplete transcript coverage or paging guidance.'),
  },
  errors: [
    {
      reason: 'date_pair_required',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A required start_date or end_date is missing.',
      recovery: 'Provide both start_date and end_date.',
      thrownBy: 'service',
    },
    {
      reason: 'date_invalid',
      code: JsonRpcErrorCode.ValidationError,
      when: 'start_date is after end_date.',
      recovery: 'Use real YYYY-MM-DD dates with start_date on or before end_date.',
      thrownBy: 'service',
    },
    {
      reason: 'date_window_exceeded',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The speech window exceeds one month for Senado plenary speeches or one year for member speeches.',
      recovery:
        'Shorten the window to one month for Senado plenary speeches or one year for member speeches.',
      thrownBy: 'service',
    },
    {
      reason: 'member_required',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A Câmara speech search omits member_id.',
      recovery: 'Find a deputy with brparl_search_members and pass their ID as member_id.',
      thrownBy: 'service',
    },
    {
      reason: 'member_not_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'The chamber publishes no member with this member_id.',
      recovery:
        'Find the member with brparl_search_members and retry with the returned chamber and ID.',
      thrownBy: 'service',
    },
    {
      reason: 'contains_empty',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The contains text is empty once accents are removed.',
      recovery:
        'Pass letters or words to find in the speeches, or omit contains to list every speech in the window.',
    },
  ],
  async handler(input, ctx) {
    // A folded contains with nothing left would substring-match every speech.
    if (input.contains !== undefined && !fold(input.contains).trim())
      throw ctx.fail('contains_empty', 'The contains text is empty once accents are removed.');
    const { notice, ...page } = await searchSpeeches(ctx, input);
    if (notice) ctx.enrich.notice(notice);
    ctx.enrich({ attribution: sourceCredit(page.sources) });
    return page;
  },
  format: (result) => [{ type: 'text', text: formatResult(result) }],
});
