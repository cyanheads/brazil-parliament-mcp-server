/** brparl_list_reference definition and public input contract. */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { startOperation } from '../../../services/parliament-client.js';
import {
  getReferenceRows,
  referenceRowSchema,
  referenceSource,
  referenceTopics,
} from '../../../services/reference/reference-service.js';
import {
  chamberSelections,
  rosterPage,
  selectedChambers,
} from '../../../services/shared/roster-page.js';
import { clampLimit, formatResult, pageInputs, pageSchema } from '../shared/page.js';
import { attribution, sourceCredit } from '../shared/source-credit.js';

/** Browse the official codes and published labels accepted by other Parliament tools. */
export const listReferenceTool = tool('brparl_list_reference', {
  title: 'List Brazilian Parliament Reference',
  description:
    'List official Câmara and Senado reference terms for chambers, bill types, situations, subjects, parties, committees, legislatures, vote codes, expense categories, or states. Use the published codes and abbreviations when filtering other brparl tools.',
  annotations: {
    readOnlyHint: true,
    idempotentHint: true,
    openWorldHint: true,
  },
  input: z.strictObject({
    topic: z.enum(referenceTopics).describe('Reference vocabulary to return'),
    chamber: z
      .enum(chamberSelections)
      .default('both')
      .describe('Chamber whose vocabulary to return. Both lists Câmara before Senado.'),
    ...pageInputs,
  }),
  output: pageSchema(referenceRowSchema)
    .omit({ notice: true })
    .extend({ topic: z.enum(referenceTopics).describe('Requested reference vocabulary') })
    .strict(),
  enrichment: {
    attribution,
    notice: z.string().optional().describe('Availability or page limit caveat'),
  },
  async handler({ chamber, topic, offset, limit }, ctx) {
    const signal = startOperation(ctx);
    const capped = clampLimit(limit, 25, 100);
    const { notice: pageNotice, ...page } = await rosterPage(
      ctx,
      selectedChambers(chamber),
      offset,
      capped.limit,
      (house) => referenceSource(house, topic),
      (house) => getReferenceRows(ctx, signal, house, topic),
      { topic },
    );
    const notice = [capped.notice, pageNotice].filter(Boolean).join(' ');
    if (notice) ctx.enrich.notice(notice);
    ctx.enrich({ attribution: sourceCredit(page.sources) });
    return { ...page, topic };
  },
  format: (result) => [{ type: 'text', text: formatResult(result) }],
});
