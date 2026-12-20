/** Official Portuguese vote codes shared by vote tooling and reference lists. */
import { fold } from '../shared/parliament-wire.js';

export const votePositions = [
  'yes',
  'no',
  'abstain',
  'obstruction',
  'absent',
  'present_no_vote',
  'presiding',
  'other',
] as const;
export type VotePosition = (typeof votePositions)[number];

const common = [
  { code: 'Sim', position: 'yes' },
  { code: 'Não', position: 'no' },
  { code: 'Abstenção', position: 'abstain' },
  { code: 'Obstrução', position: 'obstruction' },
] as const;

export const voteGlossary = {
  camara: [...common, { code: 'Artigo 17', position: 'presiding' }],
  senado: [
    ...common,
    { code: 'S', position: 'yes' },
    { code: 'N', position: 'no' },
    { code: 'A', position: 'abstain' },
    { code: 'Presidente', position: 'presiding' },
    ...['NCom', 'AP', 'LS', 'LP', 'LAP', 'LA', 'LG', 'LC'].map((code) => ({
      code,
      position: 'absent' as const,
    })),
    ...['P-NRV', 'MIS', 'P-OD', 'REP', 'MERC'].map((code) => ({
      code,
      position: 'present_no_vote' as const,
    })),
    { code: 'Votou', position: 'other' },
    { code: 'NA', position: 'other' },
  ],
} as const;

/** Match official vote terms while preserving the caller's original raw code separately. */
export function classifyVotePosition(
  chamber: keyof typeof voteGlossary,
  code: string,
): VotePosition | undefined {
  const normalized = fold(code.trim());
  if (chamber === 'senado' && /^(?:PRESIDENTE\b|PRESIDENCIA\b)/.test(normalized))
    return 'presiding';
  if (chamber === 'camara' && /^ART(?:IGO|\.)?\s*17\b/.test(normalized)) return 'presiding';
  return voteGlossary[chamber].find((entry) => fold(entry.code) === normalized)?.position;
}
