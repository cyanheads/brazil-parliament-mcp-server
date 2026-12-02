#!/usr/bin/env node
/**
 * @fileoverview MCP entry point for Brazil's congressional open-data services.
 * @module index
 */
import { fileURLToPath } from 'node:url';
import { createApp } from '@cyanheads/mcp-ts-core';
import { sanitization } from '@cyanheads/mcp-ts-core/utils';
import { getBillTool } from './mcp-server/tools/definitions/get-bill.tool.js';
import { getMemberTool } from './mcp-server/tools/definitions/get-member.tool.js';
import { getVoteTool } from './mcp-server/tools/definitions/get-vote.tool.js';
import { listReferenceTool } from './mcp-server/tools/definitions/list-reference.tool.js';
import { searchBillsTool } from './mcp-server/tools/definitions/search-bills.tool.js';
import { searchExpensesTool } from './mcp-server/tools/definitions/search-expenses.tool.js';
import { searchMembersTool } from './mcp-server/tools/definitions/search-members.tool.js';
import { searchSpeechesTool } from './mcp-server/tools/definitions/search-speeches.tool.js';
import { searchVotesTool } from './mcp-server/tools/definitions/search-votes.tool.js';

await createApp({
  name: 'brazil-parliament-mcp-server',
  title: 'brazil-parliament-mcp-server',
  instructions:
    'Search Brazil’s Câmara dos Deputados and Senado Federal using Portuguese keywords. Pass a bill identifier or chamber and ID from brparl_search_bills to brparl_get_bill for its history. Bills can change numbers between chambers. A symbolic decision may appear only in that history. Pass a chamber and ID from brparl_search_votes to brparl_get_vote for the published roll. Use brparl_search_members to find IDs for profiles, speeches and quota expenses. Recent Senate speeches may publish late. Check coverage and next_offset before treating a page as complete. Use brparl_list_reference for chamber codes and identifiers.',
  usageReporting: { endpoint: 'https://telemetry.cyanheads.com/v1/reports' },
  skills: fileURLToPath(new URL('../skills/', import.meta.url)),
  sessionMode: 'stateless',
  setup() {
    sanitization.setSensitiveFields(['supplier_id', 'cpf', 'cnpjCpfFornecedor', 'cpfCnpj']);
  },
  tools: [
    getBillTool,
    getMemberTool,
    getVoteTool,
    listReferenceTool,
    searchBillsTool,
    searchExpensesTool,
    searchMembersTool,
    searchSpeechesTool,
    searchVotesTool,
  ],
});
