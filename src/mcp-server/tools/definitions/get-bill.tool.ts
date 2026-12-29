/**
 * @fileoverview Read bill stages, recorded disposition, and procedural histories.
 * @module mcp-server/tools/definitions/get-bill.tool
 */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { stageSchema } from '../../../services/bills/bill-stage.js';
import { getBill } from '../../../services/bills/get-bill.js';
import { optionalDecimalInput } from '../shared/input-format.js';
import { formatResult, listInputs } from '../shared/page.js';
import { attribution, sourceCredit } from '../shared/source-credit.js';

const chamber = z.enum(['camara', 'senado']);

/** Resolve the bill and trace published chamber procedures. */
export const getBillTool = tool('brparl_get_bill', {
  title: 'Get Brazilian Bill',
  description:
    'Read recorded steps, authors, the Câmara appreciation regime, and Senado deliberation and disposition for a Brazilian bill across identifiable chamber stages. Pass identifier alone or a chamber and ID from brparl_search_bills. Set include_related to false to omit relationship lists while paging through history, or set include_rapporteurs to true to include Senado rapporteur assignments. For recorded roll calls, call brparl_search_votes with the bill identifier.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: z.strictObject({
    chamber: chamber.optional().describe('Chamber for a chamber-specific bill ID.'),
    id: optionalDecimalInput.describe(
      'Positive decimal ID from brparl_search_bills. Pass chamber too.',
    ),
    identifier: z
      .string()
      .optional()
      .describe(
        'Bill citation such as PL 2338/2023 or PL2338/2023, or an exact Câmara selector from bill search such as camara:2645231. MP is an alias for MPV. Use a space after a type containing digits.',
      ),
    include_related: z
      .boolean()
      .default(true)
      .describe('Include related and attached bill lists for each stage.'),
    related_type: z
      .string()
      .optional()
      .describe(
        'Filter related bills by exact document abbreviation, ignoring case and surrounding spaces (e.g. EMP, SBT-A or RQS). Adds published Câmara numbers, summaries and presentation dates. Requires include_related.',
      ),
    ...listInputs('authors, related bills and attachments on each stage'),
    include_rapporteurs: z
      .boolean()
      .default(false)
      .describe(
        'Include published Senado rapporteur assignments (committee and plenary designations) for each Senado stage.',
      ),
    history_offset: z
      .int()
      .nonnegative()
      .default(0)
      .describe('Zero-based history offset to apply to each stage.'),
    history_limit: z
      .int()
      .positive()
      .optional()
      .describe('Maximum history steps per stage. Defaults to 10 and caps at 100.'),
  }),
  output: z.object({
    found: z.boolean().describe('Whether at least one stage was identified.'),
    stages: z
      .array(stageSchema)
      .describe('Identified bill stages with their independent history pages.'),
    initiating_chamber: chamber.optional().describe('Initiating chamber, when published.'),
    subsequent_disposition: z
      .object({
        situation: z.string().optional().describe('Published Senado situation.'),
        date: z.string().optional().describe('Date of the recorded situation.'),
        deliberation: stageSchema.shape.deliberation,
        generated_norm: stageSchema.shape.generated_norm,
        source_url: z.string().describe('Senado process source for the disposition.'),
      })
      .optional()
      .describe('Published Senado outcome after a linked Câmara remittance.'),
    coverage: z
      .array(
        z
          .object({
            chamber: chamber.describe('Chamber searched for the bill.'),
            status: z
              .enum(['ok', 'unavailable', 'not_found_under_known_numbers'])
              .describe('Whether the chamber matched, was unavailable, or confirmed a miss.'),
            identifiers_tried: z
              .array(z.string())
              .describe('Distinct IDs or bill numbers checked.'),
            explanation: z
              .string()
              .optional()
              .describe('Explanation of a confirmed miss under the known numbers.'),
          })
          .describe('Identity lookup result for one chamber.'),
      )
      .describe('Identity coverage and attempted numbers by chamber.'),
    sources: z.array(z.string()).describe('Official sources credited for this result.'),
    guidance: z.string().describe('Suggested follow-up call.'),
  }),
  enrichment: {
    attribution,
    notice: z
      .string()
      .optional()
      .describe(
        'Capped limits, next list_offset by stage and list, and available types when no related document matches.',
      ),
    has_more: z
      .boolean()
      .nullable()
      .describe(
        'True if any stage has more history or list rows, false when exhausted, or null when history or a requested list is unavailable and no continuation is known.',
      ),
  },
  errors: [
    {
      reason: 'related_type_conflict',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A related_type filter is set with include_related false.',
      recovery: 'Remove related_type or set include_related to true.',
      thrownBy: 'service',
    },
    {
      reason: 'identifier_format',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The bill citation cannot be parsed.',
      recovery: 'Use a bill citation in TYPE NUMBER/YEAR form, such as PL 2338/2023.',
      thrownBy: 'service',
    },
    {
      reason: 'selector_conflict',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Bill selectors conflict or the chamber and ID pair is incomplete.',
      recovery: 'Send only the bill identifier or both chamber and ID.',
      thrownBy: 'service',
    },
    {
      reason: 'ambiguous_bill',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Two or more candidate records have equal evidence for a chamber stage.',
      recovery:
        'Call brparl_search_bills and pass a chamber and ID to brparl_get_bill to select the record.',
      thrownBy: 'service',
    },
  ],
  async handler(input, ctx) {
    const { notice, has_more, ...bill } = await getBill(ctx, input);
    if (notice) ctx.enrich.notice(notice);
    ctx.enrich({ has_more });
    ctx.enrich({ attribution: sourceCredit(bill.sources) });
    return bill;
  },
  format: (result) => [{ type: 'text', text: formatResult(result) }],
});
