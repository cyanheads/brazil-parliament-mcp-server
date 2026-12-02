/** @fileoverview Vote detail contracts through official HTTP fetch fixtures. */
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect, it } from 'vitest';
import { getVoteTool } from '@/mcp-server/tools/definitions/get-vote.tool.js';
import {
  camara,
  route,
  senado,
  success,
  upstream,
  wireText,
} from '../members/contract-fixtures.js';

const session = `${senado}/votacao`;
const day = '2042-03-02';
const orientation = `${senado}/plenario/votacao/orientacaoBancada/20420302/20420302`;

function member(id: number, code: string, party = 'PX', state = 'SP') {
  return {
    codigoParlamentar: id,
    nomeParlamentar: `Senador ${id}`,
    siglaVotoParlamentar: code,
    siglaPartidoParlamentar: party,
    siglaUFParlamentar: state,
  };
}

const open = {
  codigoSessao: 31,
  codigoSessaoVotacao: 7,
  sequencialVotacao: 89,
  dataSessao: day,
  votacaoSecreta: 'N',
  totalVotosSim: 9,
  totalVotosNao: 2,
  totalVotosAbstencao: null,
  votos: [
    member(9, 'sIm'),
    member(10, 'Sim', 'PY'),
    member(11, 'Sim', 'PX', 'RJ'),
    member(12, 'Presidência em exercício'),
    member(13, 'NCom'),
    member(14, 'Código experimental'),
    member(15, 'Nao'),
  ],
};

it('joins orientation by date and sequence, and counts the complete open roll after member filtering', async () => {
  const source = `${session}?codigoSessao=31`;
  const leaderDate = `${day}T10:00:00`;
  const http = upstream(
    route(session, [{ ...open, codigoSessaoVotacao: 8 }, open], {
      query: { codigoSessao: '31' },
    }),
    route(orientation, {
      votacoes: [
        { dataInicioVotacao: `${day}T09:00:00`, sequencialVotacao: 7, qtdVotosSim: 90 },
        { dataInicioVotacao: '2042-03-01T09:00:00', sequencialVotacao: 89, qtdVotosSim: 91 },
        {
          dataInicioVotacao: `${day}T09:00:00`,
          sequencialVotacao: 89,
          qtdVotosSim: 8,
          qtdVotosNao: 3,
          qtdVotosAbstencao: null,
          qtdObstrucoes: 4,
          quorumInicial: 12,
          quorumFinal: 15,
          orientacoesLideranca: [
            { partido: 'PX', voto: 'Sim', dataHora: leaderDate },
            { partido: 'PY', voto: 'Liberação', dataHora: leaderDate },
          ],
          votos: [{ nomeParlamentar: 'Orientation-only decoy' }],
        },
      ],
    }),
  );
  const result = await runToolContract(getVoteTool, {
    chamber: 'senado',
    id: '0031/007',
    party: ' px ',
    state: 'sp',
    position: 'yes',
  });
  const rendered = success(
    result,
    {
      found: true,
      sources: [source, orientation],
      notice: expect.stringContaining('Unrecognized vote codes'),
      vote: {
        id: '31/7',
        members_listed: 'all_members',
        members: [
          {
            id: '9',
            name: 'Senador 9',
            party: 'PX',
            state: 'SP',
            position_code: 'sIm',
            position: 'yes',
          },
        ],
        member_total: 7,
        filtered_member_total: 1,
        counted_tallies: {
          yes: 3,
          no: 1,
          abstain: 0,
          obstruction: 0,
          absent: 1,
          presiding: 1,
          other: 1,
        },
        published_tallies: [
          { source, yes: 9, no: 2, abstain: null },
          {
            source: orientation,
            yes: 8,
            no: 3,
            abstain: null,
            obstruction: 4,
            quorum_initial: 12,
            quorum_final: 15,
          },
        ],
        orientations: [
          { group: 'PX', position_code: 'Sim', date: leaderDate },
          { group: 'PY', position_code: 'Liberação', date: leaderDate },
        ],
        section_coverage: [
          { section: 'members', status: 'ok' },
          { section: 'orientations', status: 'ok' },
        ],
      },
    },
    [
      source,
      orientation,
      'Senador 9',
      '"member_total" ` ` 7',
      '"presiding" ` ` 1',
      '"quorum_final" ` ` 15',
      'Liberação',
      leaderDate,
      'null',
      'Unrecognized vote codes',
    ],
  );
  expect(rendered).not.toContain('Senador 10');
  expect(rendered).not.toContain('Orientation-only decoy');
  expect(http.calls).toHaveLength(2);

  const other = await runToolContract(getVoteTool, {
    chamber: 'senado',
    id: '31/7',
    position: 'other',
  });
  success(
    other,
    {
      vote: { members: [{ id: '14', position_code: 'Código experimental', position: 'other' }] },
    },
    ['Código experimental'],
  );
});

it('counts credited Senado presence separately from absence and ballots', async () => {
  const codes = ['P-NRV', 'MIS', 'P-OD', 'REP', 'MERC'];
  upstream(
    route(session, [
      {
        ...open,
        codigoSessao: 32,
        sequencialVotacao: undefined,
        votos: [
          ...codes.map((code, index) => member(index + 1, code)),
          member(6, 'NCom'),
          member(7, 'LS'),
          member(8, 'Obstrução'),
        ],
      },
    ]),
  );
  const query = { chamber: 'senado', id: '32/7' } as const;
  const tallies = { present_no_vote: 5, absent: 2, obstruction: 1 };
  success(
    await runToolContract(getVoteTool, { ...query, position: 'absent' }),
    {
      vote: {
        counted_tallies: tallies,
        member_total: 8,
        filtered_member_total: 2,
        members: [{ position_code: 'NCom' }, { position_code: 'LS' }],
      },
    },
    ['NCom', 'LS', 'present_no_vote'],
  );
  success(
    await runToolContract(getVoteTool, { ...query, position: 'present_no_vote' }),
    {
      vote: {
        counted_tallies: tallies,
        member_total: 8,
        filtered_member_total: 5,
        members: codes.map((position_code) => ({ position_code, position: 'present_no_vote' })),
      },
    },
    codes,
  );
});

it('keeps secret attendance and published totals while excluding ballot codes and orientations', async () => {
  const http = upstream(
    route(
      session,
      [
        {
          ...open,
          votacaoSecreta: 'S',
          votos: [
            member(19, 'Votou'),
            member(20, 'MIS'),
            member(21, 'Presidente'),
            member(22, 'Sim'),
            member(23, 'Private choice'),
          ],
        },
      ],
      { query: { codigoSessao: '31' } },
    ),
  );
  const result = await runToolContract(getVoteTool, { chamber: 'senado', id: '31/7' });
  const rendered = success(
    result,
    {
      sources: [`${session}?codigoSessao=31`],
      vote: {
        secret: true,
        member_total: 3,
        filtered_member_total: 3,
        members: [
          { id: '19', position_code: 'Votou', position: 'other' },
          { id: '20', position_code: 'MIS', position: 'present_no_vote' },
          { id: '21', position_code: 'Presidente', position: 'presiding' },
        ],
        published_tallies: [{ yes: 9, no: 2, abstain: null }],
        section_coverage: [
          { section: 'members', status: 'ok' },
          { section: 'orientations', status: 'not_published' },
        ],
      },
    },
    ['Votou', 'MIS', 'Presidente', 'not_published', 'Secret rolls can publish attendance'],
  );
  expect(result.structuredContent).not.toHaveProperty('vote.counted_tallies');
  expect(JSON.stringify(result.structuredContent)).not.toContain('"orientations":');
  for (const excluded of [
    'Private choice',
    'Senador 22',
    'counted_tallies',
    '"Sim"',
    'orientacaoBancada',
  ])
    expect(rendered).not.toContain(excluded);
  expect(http.calls).toHaveLength(1);
});

it.each([
  { label: 'missing', secrecy: undefined },
  { label: 'unrecognized', secrecy: 'unexpected' },
])('limits disclosure when the Senado secrecy flag is $label', async ({ secrecy }) => {
  const source = `${session}?codigoSessao=31`;
  const http = upstream(
    route(session, [
      {
        ...open,
        votacaoSecreta: secrecy,
        votos: [member(24, 'Votou'), member(25, 'Sim'), member(26, 'Unclassified ballot')],
      },
    ]),
  );
  const result = await runToolContract(getVoteTool, { chamber: 'senado', id: '31/7' });
  const rendered = wireText(result);
  expect.soft(result.structuredContent).toMatchObject({
    found: true,
    sources: [source],
    notice: expect.stringContaining('Senado did not confirm whether this vote was open'),
    vote: {
      member_total: 1,
      members: [{ id: '24', position_code: 'Votou', position: 'other' }],
      published_tallies: [{ source, yes: 9, no: 2, abstain: null }],
    },
  });
  expect.soft(result.structuredContent).not.toHaveProperty('vote.secret');
  expect.soft(result.structuredContent).not.toHaveProperty('vote.counted_tallies');
  expect.soft(JSON.stringify(result.structuredContent)).not.toContain('Senador 25');
  expect.soft(rendered).toContain('Senado did not confirm whether this vote was open');
  expect.soft(rendered).toContain('Votou');
  expect.soft(rendered).toContain('"yes" ` ` 9');
  expect.soft(rendered).not.toContain('Senador 25');
  expect.soft(rendered).not.toContain('Unclassified ballot');
  expect.soft(rendered).not.toContain('counted_tallies');
  expect(http.calls).toHaveLength(1);
});

it.each([
  { name: 'conflicting matches', status: 200, coverage: 'not_published' },
  { name: 'unavailable endpoint', status: 403, coverage: 'unavailable' },
])('preserves the vote without orientations for $name', async ({ status, coverage }) => {
  const hit = { sequencialVotacao: 89, dataInicioVotacao: `${day}T09:00:00` };
  upstream(route(session, [open]), route(orientation, { votacoes: [hit, hit] }, { status }));
  const result = await runToolContract(getVoteTool, { chamber: 'senado', id: '31/7' });
  success(
    result,
    {
      found: true,
      vote: {
        member_total: 7,
        published_tallies: [{ source: `${session}?codigoSessao=31` }],
        section_coverage: [
          { section: 'members', status: 'ok' },
          { section: 'orientations', status: coverage },
        ],
      },
    },
    [coverage, orientation],
  );
  expect(JSON.stringify(result.structuredContent)).not.toContain('"orientations":');
  if (status === 403)
    expect(wireText(result)).toContain('Vote detail sources unavailable for orientations.');
});

it.each([
  { rows: [], notice: 'does not record individual votes on symbolic votes', total: 0 },
  {
    rows: [{ tipoVoto: 'Art. 17', deputado_: { id: 12, nome: 'Deputada 12' } }],
    notice: 'members who asked to register their position',
    total: 1,
  },
])(
  'preserves symbolic Câmara vote data with $total recorded members',
  async ({ rows, notice, total }) => {
    const url = `${camara}/votacoes/321-8`;
    const description = 'Aprovação  por acordo\nsem contagem nominal';
    upstream(
      route(url, {
        dados: {
          id: '321-8',
          data: day,
          descricao: description,
          aprovacao: null,
          proposicoesAfetadas: [{ id: 351, siglaTipo: 'PL', numero: 19, ano: 2042 }],
        },
      }),
      route(`${url}/votos`, { dados: rows }),
      route(`${url}/orientacoes`, {
        dados: [{ siglaPartidoBloco: 'PX', codPartidoBloco: 5, orientacaoVoto: '' }],
      }),
    );
    const result = await runToolContract(getVoteTool, { chamber: 'camara', id: '321-8' });
    success(
      result,
      {
        sources: [url, `${url}/votos`, `${url}/orientacoes`],
        notice: expect.stringContaining(notice),
        vote: {
          description,
          result: null,
          members_listed: 'voters_only',
          member_total: total,
          orientations: [{ group: 'PX', group_id: '5', position_code: '' }],
          counted_tallies: { yes: 0, presiding: total },
          affected_bills: [{ id: '351', identifier: 'PL 19/2042' }],
        },
      },
      [
        notice,
        'Aprovação  por acordo\\nsem contagem nominal',
        'PL 19/2042',
        '"position_code" ` ` ""',
        url,
      ],
    );
    expect(result.structuredContent).not.toHaveProperty('vote.secret');
  },
);

it('distinguishes a confirmed session miss from an invalid chamber ID', async () => {
  const http = upstream(route(session, [open], { query: { codigoSessao: '31' } }));
  success(
    await runToolContract(getVoteTool, { chamber: 'senado', id: '31/999' }),
    {
      found: false,
      coverage: [{ chamber: 'senado', status: 'ok', total: 0 }],
      guidance: expect.stringContaining('brparl_search_votes'),
    },
    ['brparl_search_votes', 'codigoSessao=31'],
  );
  const invalid = await runToolContract(getVoteTool, { chamber: 'camara', id: '31/7' });
  expect(invalid).toMatchObject({
    isError: true,
    structuredContent: { error: { message: expect.stringContaining('item-sequence') } },
  });
  expect(wireText(invalid)).toContain('item-sequence');
  expect(http.calls).toHaveLength(1);
});
