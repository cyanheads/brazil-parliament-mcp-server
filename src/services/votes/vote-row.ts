/** @fileoverview Public vote identities, attributions, and aggregate counts. */
import { z } from '@cyanheads/mcp-ts-core';
import type { Chamber } from '../../mcp-server/tools/shared/page.js';
import { positiveId } from '../bills/bill-record.js';

export const voteBillSchema = z.object({
  id: z.string().optional().describe('Chamber-specific proposition or process ID.'),
  identifier: z.string().optional().describe('Published reference to the legislative item.'),
  source_url: z.string().optional().describe('Official item record.'),
});

const tally = z.int().nonnegative().nullable().optional();
export const publishedTallySchema = z.object({
  source: z.string().describe('Official endpoint publishing the aggregate.'),
  yes: tally.describe('Published yes count.'),
  no: tally.describe('Published no count.'),
  abstain: tally.describe('Published abstention count.'),
  obstruction: tally.describe('Published obstruction count.'),
  quorum_initial: tally.describe('Published initial quorum.'),
  quorum_final: tally.describe('Published final quorum.'),
});

export const voteRowSchema = z.object({
  chamber: z.enum(['camara', 'senado']).describe('Chamber publishing the vote.'),
  id: z.string().describe('Vote identifier accepted by brparl_get_vote.'),
  date: z.string().describe('Published date of the vote or session.'),
  body: z
    .object({
      id: z.string().optional().describe('Published body identifier.'),
      sigla: z.string().optional().describe('Published body abbreviation.'),
      name: z.string().optional().describe('Published body name.'),
    })
    .optional()
    .describe('Body in which the vote took place.'),
  description: z
    .string()
    .optional()
    .describe('Original vote description or published legislative note.'),
  result: z
    .union([
      z.literal(0),
      z.literal(1),
      z.string().describe('Senado result code.'),
      z.null().describe('Câmara published no approval value.'),
    ])
    .optional()
    .describe('Published result or approval flag.'),
  secret: z.boolean().optional().describe('Whether Senado reports a secret vote.'),
  item_voted: voteBillSchema.optional().describe('Legislative item that was voted on.'),
  associated_bill: voteBillSchema
    .optional()
    .describe('Bill associated with the vote, which can differ from the item voted on.'),
  upstream_totals: publishedTallySchema
    .optional()
    .describe('Totals published with the vote record.'),
  source_url: z.string().describe('Official vote or session record.'),
});

export type VoteRow = z.infer<typeof voteRowSchema>;

/** Normalize compound identifiers without numeric coercion. */
export function voteIdentity(chamber: Chamber, input: string) {
  const separator = chamber === 'camara' ? '-' : '/';
  const [left, right, ...extra] = input.trim().split(separator);
  const first = positiveId(left);
  const second = positiveId(right);
  if (first && second && !extra.length) return { first, second, id: first + separator + second };
  return;
}

export const voteSources = {
  camara: 'https://dadosabertos.camara.leg.br/api/v2/votacoes',
  senado: 'https://legis.senado.leg.br/dadosabertos/votacao',
  orientations: 'https://legis.senado.leg.br/dadosabertos/plenario/votacao/orientacaoBancada',
};
