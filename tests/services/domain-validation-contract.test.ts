/** Tool contract coverage for domain validation reasons and caller recovery. */
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect, it } from 'vitest';
import { getBillTool } from '@/mcp-server/tools/definitions/get-bill.tool.js';
import { getMemberTool } from '@/mcp-server/tools/definitions/get-member.tool.js';
import { getVoteTool } from '@/mcp-server/tools/definitions/get-vote.tool.js';
import { searchBillsTool } from '@/mcp-server/tools/definitions/search-bills.tool.js';
import { searchSpeechesTool } from '@/mcp-server/tools/definitions/search-speeches.tool.js';
import { searchVotesTool } from '@/mcp-server/tools/definitions/search-votes.tool.js';
import { upstream, wireText } from '../members/contract-fixtures.js';

it.each([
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
    hint: 'Use plenary or look up a Câmara committee ID with brparl_list_reference.',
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
        'Pass identifier alone, such as PL 2338/2023, or pass chamber and a positive decimal id together to brparl_get_bill.',
    },
  });
  expect(wireText(result)).not.toContain('selector_conflict');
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
