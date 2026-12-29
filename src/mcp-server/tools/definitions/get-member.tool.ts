/** brparl_get_member definition and public input contract. */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import {
  getMember,
  memberResultSchema,
  memberSections,
} from '../../../services/members/member-detail.js';
import { startOperation } from '../../../services/parliament-client.js';
import { formatResult, listInputs, listPage } from '../shared/page.js';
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
    ...listInputs('requested committee memberships'),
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
    has_more: z
      .boolean()
      .nullable()
      .optional()
      .describe(
        'Whether more committee memberships remain, or null if unavailable. Returned for a found member when committees and list_limit or list_offset are requested.',
      ),
    notice: z
      .string()
      .optional()
      .describe(
        'Unavailable supplementary sections, committee total, applied cap and next list_offset when more memberships remain.',
      ),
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
  async handler(input, ctx) {
    const { chamber, id, sections } = input;
    const result = await getMember(ctx, startOperation(ctx), chamber, id, sections);
    const notices: string[] = [];
    const unavailable = result.member?.section_coverage
      .filter((entry) => entry.status === 'unavailable')
      .map((entry) => entry.section);
    if (unavailable?.length)
      notices.push(`Some supplementary sources were unavailable (${unavailable.join(', ')}).`);
    const records = result.member?.sections;
    if (records && sections.includes('committees')) {
      const { start, end, notice } = listPage(input);
      if (notice) notices.push(notice);
      const hasMore = records.committees ? records.committees.length > end : null;
      if (input.list_limit !== undefined || input.list_offset !== undefined) {
        ctx.enrich({ has_more: hasMore });
      }
      if (records.committees) {
        notices.push(`committees: ${records.committees.length} total.`);
        if (hasMore) notices.push(`Continue with list_offset=${end}.`);
        records.committees = records.committees.slice(start, end);
      }
    }
    if (notices.length) ctx.enrich.notice(notices.join(' '));
    ctx.enrich({ attribution: sourceCredit(result.sources) });
    return result;
  },
  format: (result) => [{ type: 'text', text: formatResult(result) }],
});
