/** @fileoverview Validated Câmara and Senado vote projections. */
import { type Context, z } from '@cyanheads/mcp-ts-core';
import { serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import type { Chamber } from '../../mcp-server/tools/shared/page.js';
import { billSources, positiveId, upstreamId, upstreamText } from '../bills/bill-record.js';
import { type ParliamentQuery, senadoGet } from '../parliament-client.js';
import {
  classifyVotePosition,
  type VotePosition,
  votePositions,
} from '../reference/vote-positions.js';
import { fold } from '../shared/parliament-wire.js';
import { cachedProjection } from '../shared/projection-cache.js';
import { type VoteRow, type voteBillSchema, voteIdentity, voteSources } from './vote-row.js';

const text = z
  .string()
  .nullish()
  .transform((value) => value ?? undefined);
const count = z.int().nonnegative().nullable().optional();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const memberSchema = z.object({
  id: z.string().describe('Chamber member ID.'),
  name: z.string().describe('Published member name.'),
  party: z.string().optional().describe('Published party at the vote.'),
  state: z.string().optional().describe('Published state abbreviation.'),
  position_code: z.string().describe('Published Portuguese vote or attendance code.'),
  position_description: z
    .string()
    .optional()
    .describe('Portuguese description published on an open Senado roll.'),
  position: z.enum(votePositions).describe('Normalized vote position.'),
});
export type VoteMember = z.infer<typeof memberSchema>;

/** Parse the vote route's envelope or row without reflecting upstream payloads. */
export function voteDecode<T>(schema: z.ZodType<T>, data: unknown, route: string): T {
  const result = schema.safeParse(data);
  if (!result.success) throw serviceUnavailable(`Unexpected vote response from ${route}.`);
  return result.data;
}

/** Decode the complete collections returned by unpaged Câmara vote routes. */
export function camaraVoteCollection<T>(
  data: unknown,
  project: (row: unknown) => T,
  route: string,
) {
  const envelope = voteDecode(
    z.object({
      dados: z.array(z.unknown()),
      links: z.array(z.object({ rel: z.string() })).optional(),
    }),
    data,
    route,
  );
  if (envelope.links?.some(({ rel }) => rel === 'next')) {
    throw serviceUnavailable(`Unexpected continuation on unpaged route ${route}.`);
  }
  return envelope.dados.map(project);
}

const proposition = z.object({
  id: upstreamId,
  siglaTipo: upstreamText,
  numero: upstreamId,
  ano: z.union([z.string(), z.number()]).nullish(),
});
const camaraWire = z.object({
  id: z.string(),
  data: date,
  idOrgao: upstreamId,
  siglaOrgao: upstreamText,
  uriOrgao: upstreamText,
  descricao: text,
  aprovacao: z.union([z.literal(0), z.literal(1), z.null()]).optional(),
  proposicaoObjeto: z.union([upstreamText, proposition]),
  uriProposicaoObjeto: upstreamText,
});

function lastId(url?: string) {
  return positiveId(url?.match(/\/(\d+)$/)?.[1]);
}

/** Project a bill reference from Câmara's structured proposition object. */
export function camaraVoteBill(value: unknown): z.infer<typeof voteBillSchema> {
  const raw = voteDecode(proposition, value, 'Câmara /votacoes');
  const year = String(raw.ano);
  return {
    id: raw.id,
    identifier:
      raw.siglaTipo && raw.numero && /^[1-9]\d{3}$/.test(year)
        ? `${raw.siglaTipo} ${raw.numero}/${year}`
        : undefined,
    source_url: raw.id ? `${billSources.camara}/${raw.id}` : undefined,
  };
}

/** Normalize a Câmara vote without extrapolating from the description. */
export function camaraVoteRow(data: unknown): VoteRow {
  const raw = voteDecode(camaraWire, data, 'Câmara /votacoes');
  const identity = voteIdentity('camara', raw.id);
  if (!identity) throw serviceUnavailable('Câmara /votacoes returned an invalid vote ID.');
  const bodyId = raw.idOrgao ?? lastId(raw.uriOrgao);
  const object = raw.proposicaoObjeto;
  const structured = typeof object === 'object' ? camaraVoteBill(object) : undefined;
  const itemId = structured?.id ?? lastId(raw.uriProposicaoObjeto) ?? identity.first;
  return {
    chamber: 'camara',
    id: identity.id,
    date: raw.data,
    body: bodyId || raw.siglaOrgao ? { id: bodyId, sigla: raw.siglaOrgao } : undefined,
    description: raw.descricao,
    result: raw.aprovacao,
    item_voted: {
      id: itemId,
      identifier: typeof object === 'string' ? object : structured?.identifier,
      source_url: `${billSources.camara}/${itemId}`,
    },
    source_url: `${voteSources.camara}/${identity.id}`,
  };
}

const senateMember = z.object({
  codigoParlamentar: upstreamId,
  nomeParlamentar: upstreamText,
  siglaPartidoParlamentar: upstreamText,
  siglaUFParlamentar: upstreamText,
  siglaVotoParlamentar: text,
  descricaoVotoParlamentar: upstreamText,
});
const senateWire = z.object({
  codigoSessao: upstreamId,
  codigoSessaoVotacao: upstreamId,
  sequencialVotacao: upstreamId,
  dataSessao: date,
  descricaoVotacao: upstreamText,
  resultadoVotacao: text,
  votacaoSecreta: z.unknown().optional(),
  idProcesso: upstreamId,
  codigoMateria: upstreamId,
  identificacao: upstreamText,
  informeLegislativo: z.object({ texto: text }).nullish(),
  totalVotosSim: count,
  totalVotosNao: count,
  totalVotosAbstencao: count,
  votos: z.array(senateMember).nullish(),
});

interface SenateVote {
  legacy: string | undefined;
  members: { row: VoteMember; known: boolean }[] | undefined;
  row: VoteRow;
  sequence: string | undefined;
  session: string;
  vote: string;
}

function isVotedMarker(code: string): boolean {
  return fold(code.trim()) === 'VOTOU';
}

/** Determine whether a Senado member recorded a choice or the source marks them as having voted. */
export function recordedSenateVote(row: VoteMember): boolean {
  return (
    row.position === 'yes' ||
    row.position === 'no' ||
    row.position === 'abstain' ||
    row.position === 'obstruction' ||
    isVotedMarker(row.position_code)
  );
}

/** Keep known attendance codes when individual choices cannot be disclosed. */
export function memberPosition(
  chamber: Chamber,
  code: string,
  attendanceOnly: false,
): Pick<VoteMember, 'position_code' | 'position'> & { known: boolean };
export function memberPosition(
  chamber: Chamber,
  code: string,
  attendanceOnly: boolean,
): { position_code: string; position: VotePosition; known: boolean } | undefined;
export function memberPosition(chamber: Chamber, code: string, attendanceOnly: boolean) {
  const position = classifyVotePosition(chamber, code);
  if (
    attendanceOnly &&
    position !== 'absent' &&
    position !== 'present_no_vote' &&
    position !== 'presiding' &&
    !isVotedMarker(code)
  )
    return;
  return {
    position_code: code,
    position: position ?? 'other',
    known: position !== undefined,
  } as const;
}

function senateVote(raw: z.infer<typeof senateWire>): SenateVote {
  const { codigoSessao: session, codigoSessaoVotacao: vote } = raw;
  if (!session || !vote) throw serviceUnavailable('Senado /votacao returned an invalid vote ID.');
  const source = `${voteSources.senado}?codigoSessao=${session}`;
  const secrecy =
    typeof raw.votacaoSecreta === 'string' ? raw.votacaoSecreta.trim().toUpperCase() : undefined;
  const secret = secrecy === 'S' ? true : secrecy === 'N' ? false : undefined;
  const publishedTally = {
    source,
    yes: raw.totalVotosSim,
    no: raw.totalVotosNao,
    abstain: raw.totalVotosAbstencao,
  };
  const members = raw.votos?.flatMap((member) => {
    const { codigoParlamentar: id, nomeParlamentar: name, siglaVotoParlamentar: code } = member;
    if (code === undefined) return [];
    const position = memberPosition('senado', code, secret !== false);
    if (!position) return [];
    if (!id || !name)
      throw serviceUnavailable('Senado /votacao returned an incomplete member identity.');
    const { known, ...classified } = position;
    return [
      {
        row: {
          id,
          name,
          party: member.siglaPartidoParlamentar,
          state: member.siglaUFParlamentar,
          ...classified,
          ...(secret === false &&
            member.descricaoVotoParlamentar !== undefined && {
              position_description: member.descricaoVotoParlamentar,
            }),
        },
        known,
      },
    ];
  });
  return {
    session,
    vote,
    sequence: raw.sequencialVotacao,
    legacy: raw.codigoMateria,
    members,
    row: {
      chamber: 'senado',
      id: `${session}/${vote}`,
      date: raw.dataSessao,
      description: raw.descricaoVotacao ?? raw.informeLegislativo?.texto,
      result: raw.resultadoVotacao,
      ...(secret !== undefined && { secret }),
      source_url: source,
      associated_bill:
        raw.idProcesso || raw.identificacao || raw.codigoMateria
          ? {
              id: raw.idProcesso ?? raw.codigoMateria,
              identifier: raw.identificacao,
              source_url: raw.idProcesso ? `${billSources.senado}/${raw.idProcesso}` : undefined,
            }
          : undefined,
      upstream_totals: [publishedTally.yes, publishedTally.no, publishedTally.abstain].some(
        (value) => value !== undefined,
      )
        ? publishedTally
        : undefined,
    },
  };
}

/** Read and cache one complete validated Senate vote scope. */
export function senateVotes(ctx: Context, query: ParliamentQuery, signal: AbortSignal) {
  return cachedProjection(`votes:senado:${JSON.stringify(query)}`, signal, async (signal) => {
    const { data, headers } = await senadoGet(ctx, '/votacao', query, { signal });
    return {
      data: voteDecode(z.array(senateWire), data, 'Senado /votacao').map(senateVote),
      headers,
    };
  });
}
