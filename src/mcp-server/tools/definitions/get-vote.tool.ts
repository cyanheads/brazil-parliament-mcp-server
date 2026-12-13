/** @fileoverview Read one exact published legislative vote and its roll. */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { votePositions } from '../../../services/reference/vote-positions.js';
import {
  defaultVoteMemberLimit,
  getVote,
  maxVoteMemberLimit,
  voteResultSchema,
} from '../../../services/votes/vote-detail.js';
import { formatResult, pageInputs } from '../shared/page.js';
import { attribution, sourceCredit } from '../shared/source-credit.js';

/** Read a vote's published members, totals, affected bills, and leadership positions. */
export const getVoteTool = tool('brparl_get_vote', {
  title: 'Get Brazilian Vote',
  description:
    'Read one vote by its chamber-specific ID. Filter members by party, state, or position and follow next_offset with the same filters to page the published rows. Tallies cover the full published roll. Secret votes can show attendance and aggregate totals.',
  annotations: {
    readOnlyHint: true,
    idempotentHint: true,
    openWorldHint: true,
  },
  input: z.strictObject({
    chamber: z.enum(['camara', 'senado']).describe('Chamber that issued the vote ID.'),
    id: z
      .string()
      .regex(/^\s*[0-9]+\s*[-/]\s*[0-9]+\s*$/)
      .describe(
        'Câmara item-sequence ID, Senado plenary session/session-vote ID, or Senado committee meeting-vote ID from brparl_search_votes.',
      ),
    party: z.string().optional().describe('Party abbreviation recorded at the vote.'),
    state: z.string().optional().describe('State abbreviation recorded at the vote.'),
    position: z
      .enum(votePositions)
      .optional()
      .describe('Normalized member vote or attendance classification.'),
    offset: pageInputs.offset.describe('Zero-based offset within the filtered member rows.'),
    limit: pageInputs.limit.describe(
      `Member rows per page. Defaults to ${defaultVoteMemberLimit} and caps at ${maxVoteMemberLimit}.`,
    ),
  }),
  output: voteResultSchema,
  enrichment: {
    attribution,
    notice: z
      .string()
      .optional()
      .describe(
        'Page limits, publication limitations, unavailable sections, or unrecognized vote codes.',
      ),
  },
  errors: [
    {
      reason: 'vote_id_format',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The vote ID format does not match the selected chamber.',
      recovery: 'Use the chamber and vote ID returned by brparl_search_votes.',
      thrownBy: 'service',
    },
    {
      reason: 'party_empty',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The party filter is empty once accents are removed.',
      recovery:
        'Pass a party abbreviation (or call brparl_list_reference with topic=parties), or omit party.',
      thrownBy: 'service',
    },
    {
      reason: 'state_empty',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The state filter is empty once accents are removed.',
      recovery: 'Pass a two-letter Brazilian UF abbreviation such as SP or DF, or omit state.',
      thrownBy: 'service',
    },
    {
      reason: 'state_format',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The state filter is not a two-letter Brazilian UF abbreviation.',
      recovery:
        'Pass a two-letter Brazilian UF abbreviation such as SP or DF, or call brparl_list_reference with topic=states.',
      thrownBy: 'service',
    },
  ],
  async handler(input, ctx) {
    const { notice, result } = await getVote(ctx, input);
    if (notice) ctx.enrich.notice(notice);
    ctx.enrich({ attribution: sourceCredit(result.sources) });
    return result;
  },
  format: (result) => [{ type: 'text', text: formatResult(result) }],
});
