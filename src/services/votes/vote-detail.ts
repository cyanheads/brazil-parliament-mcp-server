/** @fileoverview Full roll counts, vote details, and leadership orientations. */
import { type Context, z } from '@cyanheads/mcp-ts-core';
import { validationError } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import { type Chamber, clampLimit, coverageSchema } from '../../mcp-server/tools/shared/page.js';
import { upstreamId, upstreamText } from '../bills/bill-record.js';
import {
  camaraGet,
  isNotFound,
  isTransient,
  senadoGet,
  startOperation,
} from '../parliament-client.js';
import { type VotePosition, votePositions } from '../reference/vote-positions.js';
import {
  fold,
  normalizePartyFilter,
  normalizeStateFilter,
  upstreamShapeError,
} from '../shared/parliament-wire.js';
import { cachedProjection } from '../shared/projection-cache.js';
import {
  camaraVoteBill,
  camaraVoteCollection,
  camaraVoteRow,
  memberPosition,
  memberSchema,
  senateCommitteeVotes,
  senateMeetingDetail,
  senateVotes,
  type VoteMember,
  voteDecode,
} from './vote-records.js';
import {
  publishedTallySchema,
  voteBillSchema,
  voteIdentity,
  voteRowSchema,
  voteSources,
} from './vote-row.js';

const count = z.int().nonnegative();
export const defaultVoteMemberLimit = 25;
export const maxVoteMemberLimit = 513;
const orientationSchema = z.object({
  group: z.string().describe('Published party or bloc abbreviation or name.'),
  group_id: z.string().optional().describe('Published party or bloc identifier.'),
  position_code: z.string().describe('Published orientation, including an empty Câmara code.'),
  date: z.string().optional().describe('Published orientation date and time.'),
});
const tallyCount = z.record(z.enum(votePositions), count);
const sections = z.object({
  section: z.enum(['members', 'orientations']).describe('Supplementary vote section.'),
  status: z.enum(['ok', 'not_published', 'unavailable']).describe('Availability of the section.'),
});
const detailSchema = voteRowSchema.extend({
  affected_bills: z
    .array(voteBillSchema.describe('Official reference to one affected bill.'))
    .optional()
    .describe('Bills explicitly affected by the vote.'),
  members_listed: z
    .enum(['voters_only', 'all_members'])
    .describe('Chamber convention for the underlying roll.'),
  members: z
    .array(memberSchema.describe('One member and their published position or attendance.'))
    .optional()
    .describe('Requested page of published member rows matching the supplied filters.'),
  member_total: count
    .optional()
    .describe('Number of available member rows on the full public roll.'),
  filtered_member_total: count.optional().describe('Number of member rows after applying filters.'),
  counted_tallies: tallyCount
    .optional()
    .describe('Counts computed from the full published open roll, independent of filters.'),
  published_tallies: z
    .array(publishedTallySchema.describe('Tally and quorum from one official source.'))
    .optional()
    .describe('Aggregate counts credited to each official endpoint.'),
  orientations: z
    .array(orientationSchema.describe('One party or bloc orientation.'))
    .optional()
    .describe('Party or bloc positions published by leadership.'),
  section_coverage: z
    .array(sections.describe('Availability of one detail section.'))
    .describe('Publication and availability by section.'),
});

export const voteResultSchema = z.strictObject({
  found: z.boolean().describe('Whether the exact vote was found.'),
  sources: z.array(z.string()).describe('Official sources for the lookup and detail sections.'),
  coverage: z
    .array(coverageSchema.describe('Exact lookup coverage for the requested chamber.'))
    .describe('Lookup coverage for the selected chamber.'),
  vote: detailSchema.optional().describe('Vote and its available roll details.'),
  next_offset: count
    .nullable()
    .optional()
    .describe(
      'Next offset with the same member filters, or null when exhausted. Present only for a published member section.',
    ),
  guidance: z.string().optional().describe('How to find the correct ID when the vote is absent.'),
});
type VoteResult = z.infer<typeof voteResultSchema>;
type Detail = z.infer<typeof detailSchema>;

const camaraMemberWire = z.object({
  tipoVoto: z.string(),
  deputado_: z.object({
    id: upstreamId,
    nome: z.string(),
    siglaPartido: upstreamText,
    siglaUf: upstreamText,
  }),
});
const camaraOrientationWire = z.object({
  siglaPartidoBloco: z.string(),
  codPartidoBloco: upstreamId,
  orientacaoVoto: z.string(),
});
const senateOrientationDay = z.object({ votacoes: z.array(z.unknown()).nullable() });
const senateOrientationKeys = z.object({
  dataInicioVotacao: upstreamText,
  sequencialVotacao: upstreamId,
});
const senateOrientationEntry = z.object({
  qtdVotosSim: count.nullish(),
  qtdVotosNao: count.nullish(),
  qtdVotosAbstencao: count.nullish(),
  qtdObstrucoes: count.nullish(),
  quorumInicial: count.nullish(),
  quorumFinal: count.nullish(),
  orientacoesLideranca: z
    .array(
      z.object({
        partido: z.string(),
        voto: z.string().nullable(),
        dataHora: upstreamText,
      }),
    )
    .nullish(),
});
const isoDay = /^\d{4}-\d{2}-\d{2}$/;
const missing = 'Call brparl_search_votes with the chamber, date, or bill to find the vote ID.';

interface MemberFilters {
  party?: string | undefined;
  position?: VotePosition | undefined;
  state?: string | undefined;
}

interface MemberPage extends MemberFilters {
  limit: number;
  offset: number;
}

function publishedRoll(
  members: { row: VoteMember; known: boolean }[],
  input: MemberPage,
  includeTally: boolean,
) {
  const tally: Record<VotePosition, number> = {
    yes: 0,
    no: 0,
    abstain: 0,
    obstruction: 0,
    absent: 0,
    present_no_vote: 0,
    presiding: 0,
    other: 0,
  };
  const party = fold(input.party?.trim() ?? '');
  const state = fold(input.state?.trim() ?? '');
  const kept: VoteMember[] = [];
  let hasUnknown = false;
  for (const { row, known } of members) {
    tally[row.position]++;
    hasUnknown ||= !known;
    if (party && (!row.party || fold(row.party) !== party)) continue;
    if (state && (!row.state || fold(row.state) !== state)) continue;
    if (input.position && row.position !== input.position) continue;
    kept.push(row);
  }
  const end = input.offset + input.limit;
  return {
    roll: {
      members: kept.slice(input.offset, end),
      member_total: members.length,
      filtered_member_total: kept.length,
      ...(includeTally && { counted_tallies: tally }),
    },
    nextOffset: end < kept.length ? end : null,
    hasUnknown,
  };
}

function found(
  chamber: Chamber,
  vote: Detail | undefined,
  sources: string[],
  nextOffset?: number | null,
): VoteResult {
  return {
    found: vote !== undefined,
    sources,
    coverage: [{ chamber, status: 'ok', total: vote ? 1 : 0 }],
    ...(vote ? { vote } : { guidance: missing }),
    ...(nextOffset !== undefined && { next_offset: nextOffset }),
  };
}

/**
 * Indexes one day's Senado orientation entries by start date and vote sequence. Each entry
 * decodes alone, so a malformed entry fails only its own vote; an entry whose keys can't be
 * read may belong to any vote, so it is only flagged.
 */
function senateOrientationEntries(data: unknown) {
  const { votacoes } = voteDecode(senateOrientationDay, data, 'Senado /orientacaoBancada');
  const entries: {
    day: string;
    sequence: string;
    entry?: z.infer<typeof senateOrientationEntry>;
  }[] = [];
  let unreadable = false;
  for (const value of votacoes ?? []) {
    const keys = senateOrientationKeys.safeParse(value).data;
    const day = keys?.dataInicioVotacao?.split('T')[0];
    const sequence = keys?.sequencialVotacao;
    if (!sequence || !day || !isoDay.test(day)) {
      unreadable = true;
      continue;
    }
    const entry = senateOrientationEntry.safeParse(value);
    entries.push({ day, sequence, ...(entry.success && { entry: entry.data }) });
  }
  return { entries, unreadable };
}

async function section<T>(
  ctx: Context,
  signal: AbortSignal,
  load: () => Promise<T>,
): Promise<T | undefined> {
  try {
    return await load();
  } catch (error) {
    ctx.signal.throwIfAborted();
    if (
      !isTransient(error) &&
      !isNotFound(error) &&
      !(signal.aborted && signal.reason?.name === 'TimeoutError')
    )
      throw error;
    return undefined;
  }
}

async function camaraDetail(
  ctx: Context,
  signal: AbortSignal,
  id: string,
  filters: MemberPage,
  notices: string[],
) {
  const path = `/votacoes/${id}`;
  const source = `${voteSources.camara}/${id}`;
  const detail = await cachedProjection(`votes:camara:detail:${id}`, signal, async (signal) => {
    const { data, headers } = await camaraGet(ctx, path, undefined, { signal });
    const envelope = voteDecode(z.object({ dados: z.unknown() }), data, 'Câmara /votacoes');
    const row = camaraVoteRow(envelope.dados);
    if (row.id !== id) throw upstreamShapeError('Câmara /votacoes returned a different vote ID.');
    const { proposicoesAfetadas } = voteDecode(
      z.object({
        proposicoesAfetadas: z.array(z.unknown()).nullish(),
      }),
      envelope.dados,
      'Câmara /votacoes',
    );
    return { data: { row, affected: proposicoesAfetadas?.map(camaraVoteBill) }, headers };
  }).catch((error: unknown) => {
    if (!isNotFound(error)) throw error;
    return;
  });
  if (!detail) return found('camara', undefined, [source]);

  function collection<T>(name: string, project: (row: unknown) => T) {
    const endpoint = `${path}/${name}`;
    return section(ctx, signal, () =>
      cachedProjection(`votes:camara:${endpoint}`, signal, async (signal) => {
        const { data, headers } = await camaraGet(ctx, endpoint, undefined, { signal });
        return { data: camaraVoteCollection(data, project, `Câmara ${endpoint}`), headers };
      }),
    );
  }
  const [members, orientations] = await Promise.all([
    collection('votos', (value) => {
      const { deputado_: member, tipoVoto } = voteDecode(
        camaraMemberWire,
        value,
        'Câmara /votacoes/{id}/votos',
      );
      if (!member.id)
        throw upstreamShapeError('Câmara /votacoes/{id}/votos returned an invalid deputy ID.');
      const { known, ...position } = memberPosition('camara', tipoVoto, false);
      const row: VoteMember = {
        id: member.id,
        name: member.nome,
        party: member.siglaPartido,
        state: member.siglaUf,
        ...position,
      };
      return { row, known };
    }),
    collection('orientacoes', (value) => {
      const row = voteDecode(camaraOrientationWire, value, 'Câmara /votacoes/{id}/orientacoes');
      return {
        group: row.siglaPartidoBloco,
        group_id: row.codPartidoBloco,
        position_code: row.orientacaoVoto,
      };
    }),
  ]);
  const roll = members && publishedRoll(members, filters, true);
  if (members?.length === 0)
    notices.push('Câmara does not record individual votes on symbolic votes.');
  if (members?.length && !/\bSim\s*:\s*\d+/iu.test(detail.row.description ?? '')) {
    notices.push('Some symbolic votes show members who asked to register their position.');
  }
  if (roll?.hasUnknown) notices.push('Unrecognized vote codes are listed under other.');
  return found(
    'camara',
    {
      ...detail.row,
      affected_bills: detail.affected,
      members_listed: 'voters_only',
      ...roll?.roll,
      orientations,
      section_coverage: [
        { section: 'members', status: members ? 'ok' : 'unavailable' },
        { section: 'orientations', status: orientations ? 'ok' : 'unavailable' },
      ],
    },
    [source, `${source}/votos`, `${source}/orientacoes`],
    roll?.nextOffset,
  );
}

async function senateDetail(
  ctx: Context,
  signal: AbortSignal,
  session: string,
  id: string,
  filters: MemberPage,
  notices: string[],
) {
  const source = `${voteSources.senado}?codigoSessao=${session}`;
  const candidates = (await senateVotes(ctx, { codigoSessao: session }, signal)).filter(
    ({ row }) => row.id === id,
  );
  if (candidates.length > 1)
    throw upstreamShapeError('Senado /votacao returned duplicate IDs for the requested vote.');
  const candidate = candidates[0];
  if (!candidate) return found('senado', undefined, [source]);
  const { row, members, sequence } = candidate;
  const roll = members && publishedRoll(members, filters, row.secret === false);
  if (roll?.hasUnknown) notices.push('Unrecognized vote codes are listed under other.');
  const tally = row.upstream_totals ? [row.upstream_totals] : [];
  const sources = [source];
  let orientationStatus: z.infer<typeof sections>['status'] = 'not_published';
  let orientations: z.infer<typeof orientationSchema>[] | undefined;
  if (row.secret === false && sequence) {
    const day = row.date.replaceAll('-', '');
    const path = `/plenario/votacao/orientacaoBancada/${day}/${day}`;
    const endpoint = `${voteSources.orientations}/${day}/${day}`;
    sources.push(endpoint);
    const published = await section(ctx, signal, () =>
      cachedProjection(`votes:senado:orientations:${day}`, signal, async (signal) => {
        const { data, headers } = await senadoGet(ctx, path, undefined, { signal });
        return { data: senateOrientationEntries(data), headers };
      }),
    );
    const matches = published?.entries.filter(
      (record) => record.sequence === sequence && record.day === row.date,
    );
    const match = matches?.length === 1 ? matches[0] : undefined;
    if (match?.entry) {
      const { entry } = match;
      const leaders = entry.orientacoesLideranca;
      orientationStatus = 'ok';
      orientations = leaders?.flatMap(({ partido, voto, dataHora }) =>
        voto === null ? [] : [{ group: partido, position_code: voto, date: dataHora }],
      );
      const silent = new Set(
        leaders?.flatMap(({ partido, voto }) => (voto === null ? [partido] : [])),
      );
      // The notice renders as live Markdown, so the published party names are escaped.
      if (silent.size)
        notices.push(
          `Orientations omit ${[...silent].map(escapeMarkdownInline).join(', ')}, published by Senado without a position.`,
        );
      tally.push({
        source: endpoint,
        yes: entry.qtdVotosSim,
        no: entry.qtdVotosNao,
        abstain: entry.qtdVotosAbstencao,
        obstruction: entry.qtdObstrucoes,
        quorum_initial: entry.quorumInicial,
        quorum_final: entry.quorumFinal,
      });
    } else if (!matches || match || (matches.length === 0 && published?.unreadable)) {
      // The day failed, its one match is malformed, or an entry with unreadable keys may be this vote.
      orientationStatus = 'unavailable';
    }
  }
  if (row.secret === undefined)
    notices.push(
      'Senado did not confirm whether this vote was open. Individual choices are withheld.',
    );
  if (row.secret === true)
    notices.push(
      'Secret rolls can publish attendance and aggregate totals without individual choices.',
    );
  return found(
    'senado',
    {
      ...row,
      body: { sigla: 'PLEN', name: 'Plenário do Senado Federal' },
      members_listed: 'all_members',
      ...roll?.roll,
      published_tallies: tally.length ? tally : undefined,
      orientations,
      section_coverage: [
        { section: 'members', status: members ? 'ok' : 'not_published' },
        { section: 'orientations', status: orientationStatus },
      ],
    },
    sources,
    roll?.nextOffset,
  );
}

async function senateCommitteeDetail(
  ctx: Context,
  signal: AbortSignal,
  meetingId: string,
  id: string,
  filters: MemberPage,
  notices: string[],
) {
  const meetingSource = `${voteSources.senadoMeeting}/${meetingId}`;
  const meeting = await senateMeetingDetail(ctx, meetingId, signal);
  if (!meeting) return found('senado', undefined, [meetingSource]);

  const day = meeting.date.replaceAll('-', '');
  const sources = [meetingSource];
  let matched: Awaited<ReturnType<typeof senateCommitteeVotes>>[number] | undefined;
  for (const sigla of meeting.siglas) {
    const path = `/votacaoComissao/comissao/${encodeURIComponent(sigla)}`;
    sources.push(`${voteSources.senadoCommittee}/comissao/${encodeURIComponent(sigla)}`);
    const rows = await senateCommitteeVotes(ctx, path, { dataInicio: day, dataFim: day }, signal);
    const candidates = rows.filter(({ row }) => row.id === id);
    if (candidates.length > 1) {
      throw upstreamShapeError(
        'Senado /votacaoComissao returned duplicate IDs for the requested vote.',
      );
    }
    if (candidates[0]) {
      matched = candidates[0];
      break;
    }
  }
  if (!matched) return found('senado', undefined, sources);

  const { row, members } = matched;
  const roll = members && publishedRoll(members, filters, true);
  if (roll?.hasUnknown) notices.push('Unrecognized vote codes are listed under other.');
  if (filters.state && members?.length && members.every(({ row: entry }) => !entry.state)) {
    notices.push(
      'Senado committee vote records do not publish senator state abbreviations, so the state filter matched no rows.',
    );
  }
  return found(
    'senado',
    {
      ...row,
      members_listed: 'voters_only',
      ...roll?.roll,
      published_tallies: row.upstream_totals ? [row.upstream_totals] : undefined,
      section_coverage: [
        { section: 'members', status: members ? 'ok' : 'not_published' },
        { section: 'orientations', status: 'not_published' },
      ],
    },
    sources,
    roll?.nextOffset,
  );
}

/** Retrieves one exact vote and filters and pages members after counting the public roll. */
export async function getVote(
  ctx: Context,
  input: MemberFilters & {
    chamber: Chamber;
    id: string;
    limit?: number | undefined;
    offset?: number | undefined;
  },
) {
  const identity = voteIdentity(input.chamber, input.id);
  if (!identity) {
    throw validationError(
      'Pass a Câmara item-sequence ID, a Senado session/session-vote ID, or a Senado committee meeting-vote ID matching chamber to brparl_get_vote.',
      { reason: 'vote_id_format' },
    );
  }
  const party = normalizePartyFilter(input.party, 'brparl_get_vote');
  const state = normalizeStateFilter(input.state, 'brparl_get_vote');
  const signal = startOperation(ctx);
  const { limit, notice } = clampLimit(input.limit, defaultVoteMemberLimit, maxVoteMemberLimit);
  const page = { ...input, party, state, limit, offset: input.offset ?? 0 };
  const notices = notice ? [notice] : [];
  const result =
    identity.kind === 'camara'
      ? await camaraDetail(ctx, signal, identity.id, page, notices)
      : identity.kind === 'committee'
        ? await senateCommitteeDetail(ctx, signal, identity.first, identity.id, page, notices)
        : await senateDetail(ctx, signal, identity.first, identity.id, page, notices);
  const unavailable = result.vote?.section_coverage
    .filter(({ status }) => status === 'unavailable')
    .map(({ section }) => section);
  if (unavailable?.length)
    notices.push(`Vote detail sources unavailable for ${unavailable.join(', ')}.`);
  return { result, notice: notices.join(' ') };
}
