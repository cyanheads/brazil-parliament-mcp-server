/** brparl_search_members definition and public input contract. */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import {
  memberRowSchema,
  memberScope,
  searchMemberRows,
} from '../../../services/members/member-search.js';
import { startOperation } from '../../../services/parliament-client.js';
import { camaraBase, fold, senadoBase } from '../../../services/shared/parliament-wire.js';
import {
  chamberSelections,
  rosterPage,
  selectedChambers,
} from '../../../services/shared/roster-page.js';
import { clampLimit, formatResult, pageInputs, pageSchema } from '../shared/page.js';
import { attribution, sourceCredit } from '../shared/source-credit.js';

const optionalFilter = z
  .string()
  .trim()
  .optional()
  .transform((value) => value || undefined);

/** Search the current or historic Câmara and Senado rosters. */
export const searchMembersTool = tool('brparl_search_members', {
  title: 'Search Brazilian Members',
  description:
    'Find Brazilian deputies and senators by Portuguese parliamentary name, party, state, sex, or legislature. Request in_office for members currently in exercise. Use a returned chamber and ID with brparl_get_member.',
  annotations: {
    readOnlyHint: true,
    idempotentHint: true,
    openWorldHint: true,
  },
  input: z.strictObject({
    chamber: z
      .enum(chamberSelections)
      .default('both')
      .describe('Chamber to search. Both lists Câmara before Senado.'),
    name: optionalFilter.describe('Substring of the Portuguese parliamentary name'),
    party: optionalFilter
      .transform((value) => value?.toUpperCase())
      .describe(
        'Party abbreviation. Câmara legislature rosters list matching affiliations in parties.',
      ),
    state: optionalFilter
      .transform((value) => value?.toUpperCase())
      .describe('Brazilian state or Federal District abbreviation, such as SP or DF.'),
    sex: z.enum(['M', 'F']).optional().describe('Published sex code'),
    legislature: z
      .int()
      .positive()
      .optional()
      .describe('Legislature number. Defaults to the current Brasília-date legislature.'),
    in_office: z
      .boolean()
      .default(false)
      .describe('Limit results to members currently in exercise'),
    ...pageInputs,
  }),
  output: pageSchema(memberRowSchema).omit({ notice: true }).strict(),
  enrichment: {
    attribution,
    notice: z
      .string()
      .optional()
      .describe(
        'Guidance for empty, partial, or clamped results and caveats about historical party affiliations',
      ),
  },
  errors: [
    {
      reason: 'legislature_not_current',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The requested legislature is historical and in_office is true.',
      recovery:
        'Omit legislature, use the current legislature, or set in_office to false for the historical roster.',
      thrownBy: 'service',
    },
    {
      reason: 'name_empty',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The name filter is empty once accents are removed.',
      recovery: 'Pass letters from the parliamentary name, or omit name to list every member.',
    },
  ],
  async handler(input, ctx) {
    // A folded name with nothing left would substring-match every member.
    if (input.name !== undefined && !fold(input.name).trim())
      throw ctx.fail('name_empty', 'The name filter is empty once accents are removed.');
    const signal = startOperation(ctx);
    const chambers = selectedChambers(input.chamber);
    const { legislature, day } = await memberScope(input, chambers, ctx, signal);
    const capped = clampLimit(input.limit, 25, 100);
    const { notice: pageNotice, ...page } = await rosterPage(
      ctx,
      chambers,
      input.offset,
      capped.limit,
      (chamber) =>
        chamber === 'camara'
          ? `${camaraBase}/deputados`
          : `${senadoBase}/senador/lista/${input.in_office ? 'atual' : `legislatura/${legislature}`}`,
      (chamber) =>
        searchMemberRows(ctx, signal, chamber, input, legislature, day, input.offset, capped.limit),
      {
        legislature,
        in_office: input.in_office,
        ...(input.in_office && { date: day }),
        ...(input.name && { name: input.name }),
        ...(input.party && { party: input.party }),
        ...(input.state && { state: input.state }),
        ...(input.sex && { sex: input.sex }),
      },
    );
    const notices = [capped.notice, pageNotice];
    if (page.total === 0)
      notices.push(
        'Try fewer filters or call brparl_list_reference for parties, states, or legislatures.',
      );
    if (
      !input.in_office &&
      page.coverage.some(
        (row) => row.chamber === 'senado' && row.status === 'ok' && row.total !== 0,
      )
    ) {
      notices.push(
        'Senado historic rosters use the party in the member identification block, which can reflect a later affiliation.',
      );
    }
    const notice = notices.filter(Boolean).join(' ');
    if (notice) ctx.enrich.notice(notice);
    ctx.enrich({ attribution: sourceCredit(page.sources) });
    return page;
  },
  format: (result) => [{ type: 'text', text: formatResult(result) }],
});
