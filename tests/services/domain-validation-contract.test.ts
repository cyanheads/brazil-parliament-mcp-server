/** Tool contract coverage for domain validation reasons and caller recovery. */
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect, it } from 'vitest';
import { getBillTool } from '@/mcp-server/tools/definitions/get-bill.tool.js';
import { getMemberTool } from '@/mcp-server/tools/definitions/get-member.tool.js';
import { getVoteTool } from '@/mcp-server/tools/definitions/get-vote.tool.js';
import { listReferenceTool } from '@/mcp-server/tools/definitions/list-reference.tool.js';
import { searchBillsTool } from '@/mcp-server/tools/definitions/search-bills.tool.js';
import { searchSpeechesTool } from '@/mcp-server/tools/definitions/search-speeches.tool.js';
import { searchVotesTool } from '@/mcp-server/tools/definitions/search-votes.tool.js';
import { upstream, wireText } from '../members/contract-fixtures.js';

it.each([
  {
    reason: 'identifier_format',
    call: () => runToolContract(searchVotesTool, { bill: 'PL 2338' }),
    message: 'Pass a bill identifier such as PL 2338/2023 to brparl_search_votes.',
    hint: 'Use a bill citation in TYPE NUMBER/YEAR form, such as PL 2338/2023.',
  },
  {
    reason: 'date_pair_required',
    call: () => runToolContract(searchBillsTool, { start_date: '2025-01-01' }),
    message: 'Pass start_date and end_date together in brparl_search_bills.',
    hint: 'Provide both start_date and end_date.',
  },
  {
    reason: 'date_invalid',
    call: () =>
      runToolContract(searchBillsTool, { start_date: '2025-01-02', end_date: '2025-01-01' }),
    message: 'Start date must be on or before end date in brparl_search_bills.',
    hint: 'Use real YYYY-MM-DD dates with start_date on or before end_date.',
  },
  {
    reason: 'date_invalid',
    call: () =>
      runToolContract(searchBillsTool, { start_date: '2025-13-45', end_date: '2026-01-01' }),
    message:
      'Use real YYYY-MM-DD calendar days for start_date and end_date in brparl_search_bills.',
    hint: 'Use real YYYY-MM-DD dates with start_date on or before end_date.',
  },
  {
    reason: 'date_pair_required',
    call: () => runToolContract(searchVotesTool, { start_date: '2025-01-01' }),
    message: 'Pass start_date and end_date together to brparl_search_votes.',
    hint: 'Provide both start_date and end_date.',
  },
  {
    reason: 'date_invalid',
    call: () =>
      runToolContract(searchVotesTool, { start_date: '2025-01-02', end_date: '2025-01-01' }),
    message: 'Use start_date on or before end_date in brparl_search_votes.',
    hint: 'Use real YYYY-MM-DD dates with start_date on or before end_date.',
  },
  {
    reason: 'date_invalid',
    call: () =>
      runToolContract(searchVotesTool, { start_date: '2025-13-45', end_date: '2026-01-01' }),
    message:
      'Pass real YYYY-MM-DD calendar days for start_date and end_date in brparl_search_votes.',
    hint: 'Use real YYYY-MM-DD dates with start_date on or before end_date.',
  },
  {
    reason: 'date_pair_required',
    call: () =>
      runToolContract(searchSpeechesTool, { chamber: 'senado', start_date: '2025-01-01' }),
    message: 'Provide both start_date and end_date for the speech window.',
    hint: 'Provide both start_date and end_date.',
  },
  {
    reason: 'date_invalid',
    call: () =>
      runToolContract(searchSpeechesTool, {
        chamber: 'senado',
        start_date: '2025-01-02',
        end_date: '2025-01-01',
      }),
    message: 'Select an ordered Senado plenary window of at most one month.',
    hint: 'Use real YYYY-MM-DD dates with start_date on or before end_date.',
  },
  {
    reason: 'date_window_exceeded',
    call: () =>
      runToolContract(searchVotesTool, {
        chamber: 'senado',
        start_date: '2024-01-01',
        end_date: '2025-01-02',
      }),
    message:
      'Use a range of at most one calendar year in brparl_search_votes for a date-only Senado search.',
    hint: 'Shorten the date-only Senado window to one calendar year or less.',
  },
  {
    reason: 'filter_unsupported_for_chamber',
    call: () => runToolContract(searchVotesTool, { chamber: 'senado', body: '180' }),
    message:
      'Select Câmara for a numeric body or Senado for senator_id, and remove the incompatible filter in brparl_search_votes.',
    hint: 'Use Câmara with a numeric body or Senado with senator_id, and remove the incompatible filter.',
  },
  {
    reason: 'filter_unsupported_for_chamber',
    call: () => runToolContract(searchVotesTool, { chamber: 'camara', senator_id: '5012' }),
    message:
      'Select Câmara for a numeric body or Senado for senator_id, and remove the incompatible filter in brparl_search_votes.',
    hint: 'Use Câmara with a numeric body or Senado with senator_id, and remove the incompatible filter.',
  },
  {
    reason: 'filter_unsupported_for_chamber',
    call: () =>
      runToolContract(searchVotesTool, { chamber: 'both', body: '180', senator_id: '5012' }),
    message:
      'Select Câmara for a numeric body or Senado for senator_id, and remove the incompatible filter in brparl_search_votes.',
    hint: 'Use Câmara with a numeric body or Senado with senator_id, and remove the incompatible filter.',
  },
  {
    reason: 'date_pair_required',
    call: () => runToolContract(searchSpeechesTool, { chamber: 'senado' }),
    message: 'Senado plenary searches require start_date and end_date within one month.',
    hint: 'Provide both start_date and end_date.',
  },
  {
    reason: 'date_window_exceeded',
    call: () =>
      runToolContract(searchSpeechesTool, {
        chamber: 'senado',
        start_date: '2024-01-01',
        end_date: '2024-02-02',
      }),
    message: 'Select an ordered Senado plenary window of at most one month.',
    hint: 'Shorten the window to one month for Senado plenary speeches or one year for member speeches.',
  },
  {
    reason: 'date_window_exceeded',
    call: () =>
      runToolContract(searchSpeechesTool, {
        chamber: 'senado',
        member_id: '5012',
        start_date: '2024-01-01',
        end_date: '2025-01-02',
      }),
    message: 'Select an ordered speech window of at most one year.',
    hint: 'Shorten the window to one month for Senado plenary speeches or one year for member speeches.',
  },
  {
    reason: 'date_window_exceeded',
    call: () =>
      runToolContract(searchSpeechesTool, {
        chamber: 'camara',
        member_id: '21',
        start_date: '2024-01-01',
        end_date: '2025-01-02',
      }),
    message: 'Select an ordered speech window of at most one year.',
    hint: 'Shorten the window to one month for Senado plenary speeches or one year for member speeches.',
  },
  {
    reason: 'section_unsupported_for_chamber',
    call: () =>
      runToolContract(getMemberTool, { chamber: 'camara', id: '21', sections: ['leaves'] }),
    message: 'Remove sections unsupported by the selected chamber and retry brparl_get_member.',
    data: { sections: ['leaves'] },
    hint: 'Remove these sections and retry: leaves.',
  },
  {
    reason: 'selector_conflict',
    call: () =>
      runToolContract(getBillTool, { chamber: 'camara', id: '21', identifier: 'PL 2338/2023' }),
    message:
      'Pass identifier alone, such as PL 2338/2023, or pass chamber and a positive decimal id together to brparl_get_bill.',
    hint: 'Send only the bill identifier or both chamber and ID.',
  },
  {
    reason: 'selector_conflict',
    call: () => runToolContract(getBillTool, { chamber: 'camara' }),
    message:
      'Pass identifier alone, such as PL 2338/2023, or pass chamber and a positive decimal id together to brparl_get_bill.',
    hint: 'Send only the bill identifier or both chamber and ID.',
  },
  {
    reason: 'vote_id_format',
    call: () => runToolContract(getVoteTool, { chamber: 'camara', id: '10/2' }),
    message:
      'Pass a Câmara item-sequence ID or a Senado session/session-vote ID matching chamber to brparl_get_vote.',
    hint: 'Use the chamber and vote ID returned by brparl_search_votes.',
  },
  {
    reason: 'body_format',
    call: () => runToolContract(searchVotesTool, { chamber: 'camara', body: 'invalid' }),
    message: 'Pass body=plenary or a Câmara body ID to brparl_search_votes.',
    hint: 'Use plenary, or find a Câmara committee ID with brparl_list_reference using topic=committees and a query such as CCJC.',
  },
  {
    reason: 'query_empty',
    call: () => runToolContract(listReferenceTool, { topic: 'committees', query: '\u0301' }),
    message: 'Pass a query with letters or digits to brparl_list_reference, or omit query.',
    hint: 'Pass letters or digits in query, or omit query to list the whole vocabulary.',
  },
  {
    reason: 'query_empty',
    call: () =>
      runToolContract(listReferenceTool, {
        chamber: 'camara',
        topic: 'bill_types',
        query: ' \u0301\u0327 ',
      }),
    message: 'Pass a query with letters or digits to brparl_list_reference, or omit query.',
    hint: 'Pass letters or digits in query, or omit query to list the whole vocabulary.',
  },
  {
    reason: 'query_empty',
    call: () =>
      runToolContract(listReferenceTool, { topic: 'committees', query: '\u0301 \u0327\t\u0303' }),
    message: 'Pass a query with letters or digits to brparl_list_reference, or omit query.',
    hint: 'Pass letters or digits in query, or omit query to list the whole vocabulary.',
  },
  {
    reason: 'member_required',
    call: () => runToolContract(searchSpeechesTool, { chamber: 'camara' }),
    message: 'Câmara speech searches require member_id from brparl_search_members.',
    hint: 'Find a deputy with brparl_search_members and pass their ID as member_id.',
  },
  {
    reason: 'date_window_exceeded',
    call: () =>
      runToolContract(searchBillsTool, {
        chamber: 'camara',
        start_date: '2025-01-01',
        end_date: '2025-08-01',
      }),
    message:
      'The presentation date range exceeds the chamber limit. Call brparl_search_bills with year and no date bounds, one identifier year per query.',
    hint: 'Shorten the presentation window or use one identifier year without date bounds.',
  },
  {
    reason: 'filter_unsupported_for_chamber',
    call: () => runToolContract(searchBillsTool, { chamber: 'camara', in_progress: true }),
    message: 'Use chamber=senado or remove in_progress in brparl_search_bills.',
    hint: 'Remove the incompatible filter or select a chamber that supports it.',
  },
  {
    reason: 'filter_unsupported_for_chamber',
    call: () => runToolContract(searchBillsTool, { chamber: 'camara', number: '2163-41' }),
    message:
      'Use chamber=senado or remove the reissue sequence from number in brparl_search_bills.',
    hint: 'Remove the incompatible filter or select a chamber that supports it.',
  },
  {
    reason: 'filter_unsupported_for_chamber',
    call: () => runToolContract(searchBillsTool, { chamber: 'camara', norm_number: '14133' }),
    message: 'Use chamber=senado or remove the norm filters in brparl_search_bills.',
    hint: 'Remove the incompatible filter or select a chamber that supports it.',
  },
  {
    reason: 'filter_unsupported_for_chamber',
    call: () => runToolContract(searchBillsTool, { chamber: 'senado', author_state: 'SP' }),
    message: 'Use chamber=camara or remove author_state in brparl_search_bills.',
    hint: 'Remove the incompatible filter or select a chamber that supports it.',
  },
  {
    reason: 'filter_unsupported_for_chamber',
    call: () =>
      runToolContract(searchBillsTool, { chamber: 'both', author_state: 'SP', in_progress: true }),
    message:
      'Remove author_state or the Senado-only filters so at least one chamber can apply all filters in brparl_search_bills.',
    hint: 'Remove the incompatible filter or select a chamber that supports it.',
  },
  {
    reason: 'filter_unsupported_for_chamber',
    call: () => runToolContract(searchBillsTool, { chamber: 'both', author_id: '21' }),
    message: 'Select Câmara or Senado explicitly for author_id or subject in brparl_search_bills.',
    hint: 'Remove the incompatible filter or select a chamber that supports it.',
  },
])(
  'returns the declared reason and recovery for $reason',
  async ({ call, reason, message, hint, data }) => {
    const http = upstream();
    const result = await call();
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: { code: -32007, message, data: { ...data, reason, recovery: { hint } } },
    });
    expect(wireText(result)).toContain(message);
    expect(wireText(result)).toContain(reason);
    expect(wireText(result)).toContain(hint);
    expect(http.calls).toHaveLength(0);
  },
);

it('keeps a lone malformed citation separate from a selector conflict', async () => {
  const http = upstream();
  const result = await runToolContract(getBillTool, { identifier: 'invalid' });
  expect(result.structuredContent).toEqual({
    error: {
      code: -32007,
      message:
        'Pass a bill identifier in TYPE NUMBER/YEAR form, such as PL 2338/2023, to brparl_get_bill.',
      data: {
        reason: 'identifier_format',
        recovery: { hint: 'Use a bill citation in TYPE NUMBER/YEAR form, such as PL 2338/2023.' },
      },
    },
  });
  expect(wireText(result)).toContain('identifier_format');
  expect(wireText(result)).toContain('TYPE NUMBER/YEAR');
  expect(http.calls).toHaveLength(0);
});

it('keeps malformed vote ID syntax on the framework schema error path', async () => {
  const http = upstream();
  const result = await runToolContract(getVoteTool, { chamber: 'camara', id: 'invalid' });
  expect(result.structuredContent).toMatchObject({
    error: { code: -32602, data: { reason: 'invalid_arguments' } },
  });
  expect(wireText(result)).toContain('invalid_arguments');
  expect(http.calls).toHaveLength(0);
});

it('keeps malformed date spelling and non-calendar speech dates on the schema error path', async () => {
  const http = upstream();
  const malformed = { start_date: '2025-1-1', end_date: '2025-02-01' };
  for (const result of [
    await runToolContract(searchBillsTool, malformed),
    await runToolContract(searchVotesTool, malformed),
    await runToolContract(searchSpeechesTool, { chamber: 'senado', ...malformed }),
    await runToolContract(searchSpeechesTool, {
      chamber: 'senado',
      start_date: '2025-13-45',
      end_date: '2026-01-01',
    }),
  ]) {
    expect(result.structuredContent).toMatchObject({
      error: { code: -32602, data: { reason: 'invalid_arguments' } },
    });
    expect(wireText(result)).toContain('invalid_arguments');
  }
  expect(http.calls).toHaveLength(0);
});
