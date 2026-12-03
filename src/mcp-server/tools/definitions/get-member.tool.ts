/** brparl_get_member definition and public input contract. */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import {
  getMember,
  memberResultSchema,
  memberSections,
} from '../../../services/members/member-detail.js';
import { startOperation } from '../../../services/parliament-client.js';
import { formatResult } from '../shared/page.js';
import { attribution, sourceCredit } from '../shared/source-credit.js';

/** Resolve one parliamentary ID and read its selected supplementary records. */
export const getMemberTool = tool('brparl_get_member', {
  title: 'Get Brazilian Member',
  description:
    'Read a Brazilian deputy or senator by chamber and member ID, including former senators. Request optional history, committees, affiliations, leaves, professions, occupations, or external mandates as applicable. Find member IDs with brparl_search_members.',
  annotations: {
    readOnlyHint: true,
    idempotentHint: true,
    openWorldHint: true,
  },
  input: z.strictObject({
    chamber: z.enum(['camara', 'senado']).describe('Chamber that issued the member ID'),
    id: z
      .string()
      .trim()
      .regex(/^0*[1-9]\d*$/)
      .transform((value) => value.replace(/^0+/, ''))
      .describe('Positive decimal member identifier'),
    sections: z
      .array(z.enum(memberSections))
      .refine((items) => new Set(items).size === items.length, 'Sections must be unique.')
      .default([])
      .describe(
        'Extra records to read. Committees and party history apply to both chambers. Câmara committee history is through the current Brasília date, and its party history contains dated observations when available. Leaves apply to Senado. History, professions, occupations, and external mandates apply to Câmara.',
      ),
  }),
  output: memberResultSchema,
  enrichment: {
    attribution,
    notice: z
      .string()
      .optional()
      .describe('Unavailable supplementary section names when the core profile is available'),
  },
  errors: [
    {
      reason: 'section_unsupported_for_chamber',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The requested member section is unavailable for the selected chamber.',
      recovery: 'Remove the unsupported sections or select a chamber that publishes them.',
      thrownBy: 'service',
    },
  ],
  async handler({ chamber, id, sections }, ctx) {
    const result = await getMember(ctx, startOperation(ctx), chamber, id, sections);
    const unavailable = result.member?.section_coverage
      .filter((entry) => entry.status === 'unavailable')
      .map((entry) => entry.section);
    if (unavailable?.length)
      ctx.enrich.notice(`Some supplementary sources were unavailable (${unavailable.join(', ')}).`);
    ctx.enrich({ attribution: sourceCredit(result.sources) });
    return result;
  },
  format: (result) => [{ type: 'text', text: formatResult(result) }],
});
