/** brparl_list_reference definition and public input contract. */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { startOperation } from '../../../services/parliament-client.js';
import {
  filterReferenceRows,
  getReferenceRows,
  referenceRowSchema,
  referenceSource,
  referenceTopics,
} from '../../../services/reference/reference-service.js';
import { fold } from '../../../services/shared/parliament-wire.js';
import {
  chamberSelections,
  rosterPage,
  selectedChambers,
} from '../../../services/shared/roster-page.js';
import { blankAsOmitted } from '../shared/input-format.js';
import { clampLimit, formatResult, pageInputs, pageSchema } from '../shared/page.js';
import { attribution, sourceCredit } from '../shared/source-credit.js';

/** Browse the official codes and published labels accepted by other Parliament tools. */
export const listReferenceTool = tool('brparl_list_reference', {
  title: 'List Brazilian Parliament Reference',
  description:
    'List official Câmara and Senado reference terms for chambers, bill types, situations, subjects, parties, committees, legislatures, vote codes, expense categories, or states. Pass query to find a term by code, name, description, or abbreviation, ignoring case and accents. Use the published codes and abbreviations when filtering other brparl tools.',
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
    query: blankAsOmitted(z.string().trim()).describe(
      'Text to find within each code, label, description, or abbreviation, ignoring case and accents, such as CCJC. Filters before paging.',
    ),
    ...pageInputs,
  }),
  output: pageSchema(referenceRowSchema)
    .omit({ notice: true })
    .extend({ topic: z.enum(referenceTopics).describe('Requested reference vocabulary') })
    .strict(),
  enrichment: {
    attribution,
    notice: z.string().optional().describe('Availability, page limit, or no-match caveat'),
  },
  errors: [
    {
      reason: 'query_empty',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The query has no letters, digits, or other searchable characters once accents are ignored.',
      recovery: 'Pass letters or digits in query, or omit query to list the whole vocabulary.',
    },
  ],
  async handler({ chamber, topic, query, offset, limit }, ctx) {
    const folded = query === undefined ? undefined : fold(query);
    // A folded query with only whitespace left would substring-match nearly every row.
    if (folded !== undefined && !folded.trim())
      throw ctx.fail(
        'query_empty',
        'Pass a query with letters or digits to brparl_list_reference, or omit query.',
      );
    const signal = startOperation(ctx);
    const capped = clampLimit(limit, 25, 100);
    const { notice: pageNotice, ...page } = await rosterPage(
      ctx,
      selectedChambers(chamber),
      offset,
      capped.limit,
      (house) => referenceSource(house, topic),
      async (house) => {
        const rows = await getReferenceRows(ctx, signal, house, topic);
        return folded === undefined ? rows : filterReferenceRows(rows, folded);
      },
      { topic, ...(query !== undefined && { query }) },
    );
    const noMatch =
      folded !== undefined &&
      page.coverage.every(({ total }) => !total) &&
      'No reference terms match query. Try a shorter query or omit it.';
    const notice = [capped.notice, pageNotice, noMatch].filter(Boolean).join(' ');
    if (notice) ctx.enrich.notice(notice);
    ctx.enrich({ attribution: sourceCredit(page.sources) });
    return { ...page, topic };
  },
  format: (result) => [{ type: 'text', text: formatResult(result) }],
});
