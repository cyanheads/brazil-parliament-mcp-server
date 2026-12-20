/** @fileoverview Vote detail contracts through official HTTP fetch fixtures. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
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
import capturedDay from './fixtures/senado-orientacao-bancada-20241212.json' with { type: 'json' };
import capturedMeeting from './fixtures/senado-reuniao-13252.json' with { type: 'json' };
import capturedVotes from './fixtures/senado-votacao-442701.json' with { type: 'json' };
import capturedCommitteeVotes from './fixtures/senado-votacao-comissao-plp-68-2024.json' with {
  type: 'json',
};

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

it('pages the filtered Câmara roll while retaining full totals and orientations', async () => {
  const url = `${camara}/votacoes/444-81`;
  upstream(
    route(url, { dados: { id: '444-81', data: day, descricao: 'Sim: 515' } }),
    route(`${url}/votos`, {
      dados: Array.from({ length: 515 }, (_, index) => ({
        tipoVoto: 'Sim',
        deputado_: {
          id: index + 1,
          nome: `Deputada ${index + 1}`,
          siglaPartido: index % 2 ? 'PY' : 'PX',
          siglaUf: 'SP',
        },
      })),
    }),
    route(`${url}/orientacoes`, {
      dados: [{ siglaPartidoBloco: 'PX', orientacaoVoto: 'Sim' }],
    }),
  );
  const input = { chamber: 'camara', id: '444-81' } as const;
  const vote = {
    member_total: 515,
    counted_tallies: { yes: 515 },
    orientations: [{ group: 'PX', position_code: 'Sim' }],
  };
  for (const [filters, first, stride, size, total, next] of [
    [{}, 1, 1, 25, 515, 25],
    [{ party: 'PX', state: 'sp', position: 'yes', limit: 2, offset: 2 }, 5, 2, 2, 258, 4],
    [{ party: 'PX', state: 'sp', position: 'yes', limit: 2, offset: 4 }, 9, 2, 2, 258, 6],
    [{ party: 'PX', limit: 2, offset: 258 }, 0, 0, 0, 258, null],
    [{ position: 'no' }, 0, 0, 0, 0, null],
    [{ limit: 514 }, 1, 1, 513, 515, 513],
    [{ limit: 513, offset: 513 }, 514, 1, 2, 515, null],
  ] as const) {
    const result = await runToolContract(getVoteTool, { ...input, ...filters });
    const rendered = success(
      result,
      {
        ...('limit' in filters &&
          filters.limit === 514 && {
            notice: expect.stringContaining('capped at 513'),
          }),
        next_offset: next,
        vote: {
          ...vote,
          filtered_member_total: total,
          members: Array.from({ length: size }, (_, index) => ({
            id: String(first + index * stride),
          })),
        },
      },
      [`"filtered_member_total" \` \` ${total}`, `"next_offset" \` \` ${next}`, '"orientations"'],
    );
    if (size === 0) expect(rendered).toContain('"members" ` ` []');
    else {
      expect(rendered).toContain(`"Deputada ${first}"`);
      expect(rendered).toContain(`"Deputada ${first + (size - 1) * stride}"`);
    }
    if ('limit' in filters && filters.limit === 514) expect(rendered).toContain('capped at 513');
  }
});

it.each([{ limit: 0 }, { limit: 1.5 }, { offset: -1 }, { offset: 0.5 }])(
  'rejects invalid member paging before any fetch: %j',
  async (paging) => {
    const http = upstream();
    const result = await runToolContract(getVoteTool, {
      chamber: 'camara',
      id: '444-81',
      ...paging,
    });
    expect(result).toMatchObject({
      isError: true,
      structuredContent: { error: { data: { reason: 'invalid_arguments' } } },
    });
    const field = 'limit' in paging ? 'limit' : 'offset';
    expect(JSON.stringify(result.structuredContent)).toContain(field);
    expect(wireText(result)).toContain(field);
    expect(http.calls).toHaveLength(0);
  },
);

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

it('recognizes published NA and leave codes and preserves open-roll descriptions', async () => {
  const codes = [
    ['NA', 'Dispositivo não citado', 'other'],
    ['LAP', 'Licença paternidade ou ao adotante', 'absent'],
    ['LA', null, 'absent'],
    ['LG', undefined, 'absent'],
    ['LC', undefined, 'absent'],
  ] as const;
  upstream(
    route(session, [
      {
        ...open,
        sequencialVotacao: undefined,
        votos: codes.map(([code, label], index) => ({
          ...member(index + 1, code),
          descricaoVotoParlamentar: label,
        })),
      },
    ]),
  );
  const result = await runToolContract(getVoteTool, { chamber: 'senado', id: '31/7' });
  const rendered = success(
    result,
    {
      vote: {
        member_total: 5,
        filtered_member_total: 5,
        counted_tallies: { absent: 4, other: 1 },
        members: codes.map(([position_code, label, position]) => ({
          position_code,
          position,
          ...(label && { position_description: label }),
        })),
      },
    },
    ['Dispositivo não citado', 'Licença paternidade ou ao adotante', '"LC"'],
  );
  expect(result.structuredContent).not.toHaveProperty('vote.members.2.position_description');
  expect(rendered).not.toContain('Unrecognized vote codes');
});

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
            { ...member(19, 'Votou'), descricaoVotoParlamentar: 'Private Votou label' },
            member(20, 'MIS'),
            member(21, 'Presidente'),
            member(22, 'Sim'),
            member(23, 'Private choice'),
            member(24, 'S'),
            member(25, 'N'),
            member(26, 'A'),
            { ...member(27, 'NA'), descricaoVotoParlamentar: 'Private NA label' },
            { ...member(28, 'LAP'), descricaoVotoParlamentar: 'Private leave label' },
          ],
        },
      ],
      { query: { codigoSessao: '31' } },
    ),
  );
  const result = await runToolContract(getVoteTool, {
    chamber: 'senado',
    id: '31/7',
    limit: 2,
    offset: 2,
  });
  const rendered = success(
    result,
    {
      sources: [`${session}?codigoSessao=31`],
      next_offset: null,
      vote: {
        secret: true,
        member_total: 4,
        filtered_member_total: 4,
        members: [
          { id: '21', position_code: 'Presidente', position: 'presiding' },
          { id: '28', position_code: 'LAP', position: 'absent' },
        ],
        published_tallies: [{ yes: 9, no: 2, abstain: null }],
        section_coverage: [
          { section: 'members', status: 'ok' },
          { section: 'orientations', status: 'not_published' },
        ],
      },
    },
    [
      'LAP',
      'Presidente',
      '"next_offset" ` ` null',
      'not_published',
      'Secret rolls can publish attendance',
    ],
  );
  expect(result.structuredContent).not.toHaveProperty('vote.counted_tallies');
  expect(JSON.stringify(result.structuredContent)).not.toContain('"orientations":');
  for (const excluded of [
    'Private choice',
    'Private Votou label',
    'Private leave label',
    'Private NA label',
    '"NA"',
    'Senador 22',
    'Senador 24',
    'Senador 25',
    'Senador 26',
    'counted_tallies',
    '"Sim"',
    'orientacaoBancada',
  ]) {
    expect(JSON.stringify(result.structuredContent)).not.toContain(excluded);
    expect(rendered).not.toContain(excluded);
  }
  expect(http.calls).toHaveLength(1);
});

it.each(['camara', 'senado'] as const)(
  'omits member pagination fields when the %s roll has no members section',
  async (chamber) => {
    const url = `${camara}/votacoes/321-9`;
    if (chamber === 'camara') {
      upstream(
        route(url, { dados: { id: '321-9', data: day } }),
        route(`${url}/votos`, {}, { status: 404 }),
        route(`${url}/orientacoes`, { dados: [] }),
      );
    } else {
      upstream(route(session, [{ ...open, votos: null, sequencialVotacao: undefined }]));
    }
    const status = chamber === 'camara' ? 'unavailable' : 'not_published';
    const result = await runToolContract(getVoteTool, {
      chamber,
      id: chamber === 'camara' ? '321-9' : '31/7',
      offset: 42,
    });
    const rendered = success(
      result,
      {
        vote: {
          section_coverage: [
            { section: 'members', status },
            { section: 'orientations', status: chamber === 'camara' ? 'ok' : 'not_published' },
          ],
        },
      },
      [status],
    );
    for (const key of ['members', 'member_total', 'filtered_member_total', 'counted_tallies']) {
      expect(result.structuredContent).not.toHaveProperty(`vote.${key}`);
      expect(rendered).not.toContain(`- \` "${key}" \``);
    }
    expect(result.structuredContent).not.toHaveProperty('next_offset');
    expect(rendered).not.toContain('"next_offset"');
  },
);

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
        votos: [
          { ...member(24, ' vOtou '), descricaoVotoParlamentar: 'Suppressed label' },
          member(25, 'Sim'),
          member(26, 'Unclassified ballot'),
          { ...member(29, ' nA '), descricaoVotoParlamentar: 'Suppressed NA label' },
        ],
      },
    ]),
  );
  const result = await runToolContract(getVoteTool, { chamber: 'senado', id: '31/7' });
  const rendered = wireText(result);
  expect.soft(result.structuredContent).toMatchObject({
    found: true,
    sources: [source],
    notice: expect.stringContaining('Senado did not confirm whether this vote was open'),
    next_offset: null,
    vote: {
      member_total: 1,
      members: [{ id: '24', position_code: ' vOtou ', position: 'other' }],
      published_tallies: [{ source, yes: 9, no: 2, abstain: null }],
    },
  });
  expect.soft(result.structuredContent).not.toHaveProperty('vote.secret');
  expect.soft(result.structuredContent).not.toHaveProperty('vote.counted_tallies');
  expect.soft(JSON.stringify(result.structuredContent)).not.toContain('Senador 25');
  expect.soft(rendered).toContain('Senado did not confirm whether this vote was open');
  expect.soft(rendered).toContain(' vOtou ');
  expect.soft(rendered).toContain('"yes" ` ` 9');
  expect.soft(rendered).not.toContain('Senador 25');
  expect.soft(rendered).not.toContain('Unclassified ballot');
  expect.soft(rendered).not.toContain('counted_tallies');
  for (const excluded of [
    ' nA ',
    'Suppressed label',
    'Suppressed NA label',
    'position_description',
  ]) {
    expect.soft(JSON.stringify(result.structuredContent)).not.toContain(excluded);
    expect.soft(rendered).not.toContain(excluded);
  }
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

const capturedSession = `${session}?codigoSessao=442701`;
const capturedOrientation = `${senado}/plenario/votacao/orientacaoBancada/20241212/20241212`;
const unavailableNotice = 'Vote detail sources unavailable for orientations.';
const ok = { section: 'orientations', status: 'ok' } as const;

it.each([
  { vote: 6898, rows: 12, yes: 40, no: 28, abstain: 0 },
  { vote: 6899, rows: 13, yes: 49, no: 19, abstain: 0 },
  { vote: 6900, rows: 13, yes: 33, no: 32, abstain: 1 },
  { vote: 6901, rows: 12, yes: 29, no: 33, abstain: 1 },
  { vote: 6902, rows: 13, yes: 37, no: 24, abstain: 0 },
])(
  'joins captured Senado orientations to 442701/$vote beside a day-mate row without a position',
  async ({ vote, rows, yes, no, abstain }) => {
    upstream(
      route(session, capturedVotes, { query: { codigoSessao: '442701' } }),
      route(capturedOrientation, capturedDay),
    );
    const sequence = capturedVotes.find(
      (row) => row.codigoSessaoVotacao === vote,
    )?.sequencialVotacao;
    const orientations = (
      capturedDay.votacoes.find((entry) => entry.sequencialVotacao === sequence)
        ?.orientacoesLideranca ?? []
    ).flatMap(({ partido, voto, dataHora }) =>
      voto === null ? [] : [{ group: partido, position_code: voto, date: dataHora }],
    );
    expect(orientations).toHaveLength(rows);
    const result = await runToolContract(getVoteTool, {
      chamber: 'senado',
      id: `442701/${vote}`,
      limit: 2,
    });
    const rendered = success(
      result,
      {
        found: true,
        sources: [capturedSession, capturedOrientation],
        vote: {
          id: `442701/${vote}`,
          orientations,
          published_tallies: [
            { source: capturedSession, yes: null, no: null, abstain: null },
            {
              source: capturedOrientation,
              yes,
              no,
              abstain,
              obstruction: 0,
              quorum_initial: 72,
              quorum_final: 72,
            },
          ],
          section_coverage: [{ section: 'members', status: 'ok' }, ok],
        },
      },
      [capturedOrientation, '"quorum_initial" ` ` 72', `"yes" \` \` ${yes}`],
    );
    expect(rendered.match(/` "group" `/g)).toHaveLength(rows);
    expect(rendered).not.toContain(unavailableNotice);
    const omission = 'Orientations omit NOVO, published by Senado without a position.';
    if (vote === 6900) {
      expect(
        (result.structuredContent as { vote: { orientations: { group: string }[] } }).vote
          .orientations,
      ).toMatchObject(
        [
          'PSD',
          'Governo',
          'PP',
          'PDT',
          'Podemos',
          'Oposição',
          'PSB',
          'Republica',
          'PT',
          'UNIÃO',
          'PL',
          'Minoria',
          'MDB',
        ].map((group) => ({ group })),
      );
      expect(result.structuredContent).toMatchObject({ notice: expect.stringContaining(omission) });
      expect(rendered).toContain(omission);
      expect(rendered).not.toContain('` "group" ` ` "NOVO" `');
    } else {
      expect(JSON.stringify(result.structuredContent)).not.toContain('Orientations omit');
      expect(rendered).not.toContain('Orientations omit');
    }
  },
);

const target = { dataInicioVotacao: `${day}T09:00:00`, sequencialVotacao: 89 };
const leaderDate = `${day}T10:00:00`;
const leader = { partido: 'PX', voto: 'Sim', dataHora: leaderDate };
const matched = {
  ...target,
  qtdVotosSim: 8,
  qtdVotosNao: 3,
  quorumInicial: 12,
  quorumFinal: 15,
  orientacoesLideranca: [leader],
};
const sibling = { ...target, sequencialVotacao: 90 };
const unreadable: [string, unknown][] = [
  ['a null entry', null],
  ['a string entry', 'votação'],
  ['an array entry', []],
  ['a null sequence', { ...target, sequencialVotacao: null }],
  ['a non-numeric sequence', { ...target, sequencialVotacao: 'x89' }],
  ['an object sequence', { ...target, sequencialVotacao: { codigo: 89 } }],
  ['a missing start date', { sequencialVotacao: 89 }],
  ['a non-ISO start date', { ...target, dataInicioVotacao: '02/03/2042 09:00' }],
  ['a numeric start date', { ...target, dataInicioVotacao: 20420302 }],
];
const malformed: [string, Record<string, unknown>][] = [
  ['a string count', { qtdVotosSim: '8' }],
  ['a negative count', { qtdVotosNao: -1 }],
  ['non-array leadership rows', { orientacoesLideranca: 'PX: Sim' }],
  ['a null party', { orientacoesLideranca: [{ ...leader, partido: null }] }],
  ['a numeric position', { orientacoesLideranca: [{ ...leader, voto: 7 }] }],
  [
    'a row without a position key',
    { orientacoesLideranca: [{ partido: 'PX', dataHora: leaderDate }] },
  ],
];

it.each<{ name: string; body: unknown; status: 'ok' | 'unavailable' | 'not_published' }>([
  ...malformed.map(([label, fields]) => ({
    name: `a malformed sibling with ${label}`,
    body: { votacoes: [{ ...sibling, ...fields }, matched] },
    status: 'ok' as const,
  })),
  {
    name: 'a malformed same-sequence entry from another day',
    body: {
      votacoes: [{ ...target, dataInicioVotacao: '2042-03-01T09:00:00', quorumFinal: -1 }, matched],
    },
    status: 'ok',
  },
  ...unreadable.map(([label, entry]) => ({
    name: `an unreadable sibling with ${label} beside the match`,
    body: { votacoes: [matched, entry] },
    status: 'ok' as const,
  })),
  ...malformed.map(([label, fields]) => ({
    name: `a matched entry with ${label}`,
    body: { votacoes: [sibling, { ...matched, ...fields }] },
    status: 'unavailable' as const,
  })),
  ...unreadable.map(([label, entry]) => ({
    name: `no readable match beside ${label}`,
    body: { votacoes: [sibling, entry] },
    status: 'unavailable' as const,
  })),
  { name: 'an array body', body: [matched], status: 'unavailable' },
  { name: 'a string votacoes field', body: { votacoes: 'votação' }, status: 'unavailable' },
  { name: 'a missing votacoes field', body: {}, status: 'unavailable' },
  { name: 'a null votacoes field', body: { votacoes: null }, status: 'not_published' },
  { name: 'an empty day', body: { votacoes: [] }, status: 'not_published' },
  { name: 'only another sequence', body: { votacoes: [sibling] }, status: 'not_published' },
  {
    name: 'only the same sequence on another day',
    body: { votacoes: [{ ...matched, dataInicioVotacao: '2042-03-01T09:00:00' }] },
    status: 'not_published',
  },
  {
    name: 'only a malformed entry for another sequence',
    body: { votacoes: [{ ...sibling, quorumFinal: -1 }] },
    status: 'not_published',
  },
])('decodes the Senado orientation day per entry: $name', async ({ body, status }) => {
  upstream(route(session, [open]), route(orientation, body));
  const result = await runToolContract(getVoteTool, { chamber: 'senado', id: '31/7' });
  const sessionTally = { source: `${session}?codigoSessao=31` };
  const coverage = [
    { section: 'members', status: 'ok' },
    { section: 'orientations', status },
  ];
  if (status === 'ok') {
    const rendered = success(
      result,
      {
        vote: {
          orientations: [{ group: 'PX', position_code: 'Sim', date: leaderDate }],
          published_tallies: [
            sessionTally,
            { source: orientation, yes: 8, no: 3, quorum_initial: 12, quorum_final: 15 },
          ],
          section_coverage: coverage,
        },
      },
      ['` "group" ` ` "PX" `', leaderDate, '"quorum_final" ` ` 15'],
    );
    expect(rendered.match(/` "group" `/g)).toHaveLength(1);
    expect(rendered).not.toContain(unavailableNotice);
    return;
  }
  const rendered = success(
    result,
    { vote: { published_tallies: [sessionTally], section_coverage: coverage } },
    [`"status" \` \` "${status}"`],
  );
  expect(JSON.stringify(result.structuredContent)).not.toContain('"orientations":');
  expect(rendered).not.toContain('- ` "orientations" `');
  if (status === 'unavailable') expect(rendered).toContain(unavailableNotice);
  else expect(rendered).not.toContain(unavailableNotice);
});

it('keeps an open vote matched to an entry without leadership rows', async () => {
  upstream(
    route(session, [open]),
    route(orientation, { votacoes: [{ ...matched, orientacoesLideranca: null }] }),
  );
  const result = await runToolContract(getVoteTool, { chamber: 'senado', id: '31/7' });
  const rendered = success(
    result,
    {
      vote: {
        published_tallies: [{}, { source: orientation, yes: 8, quorum_final: 15 }],
        section_coverage: [{ section: 'members', status: 'ok' }, ok],
      },
    },
    ['"quorum_final" ` ` 15'],
  );
  expect(JSON.stringify(result.structuredContent)).not.toContain('"orientations":');
  expect(rendered).not.toContain('- ` "orientations" `');
  expect(rendered).not.toContain(unavailableNotice);
});

it.each([
  {
    name: 'some rows',
    rows: [
      leader,
      { ...leader, partido: 'PY', voto: null },
      { ...leader, partido: 'PZ', voto: null },
      { ...leader, partido: 'PY', voto: null },
    ],
    orientations: [{ group: 'PX', position_code: 'Sim', date: leaderDate }],
  },
  {
    name: 'every row',
    rows: [
      { ...leader, partido: 'PY', voto: null },
      { ...leader, partido: 'PZ', voto: null },
    ],
    orientations: [],
  },
])(
  'omits Senado leadership rows without a position when $name lack one',
  async ({ rows, orientations }) => {
    upstream(
      route(session, [open]),
      route(orientation, { votacoes: [{ ...matched, orientacoesLideranca: rows }] }),
    );
    const result = await runToolContract(getVoteTool, { chamber: 'senado', id: '31/7' });
    const omission = 'Orientations omit PY, PZ, published by Senado without a position.';
    const rendered = success(
      result,
      {
        notice: expect.stringContaining(omission),
        vote: {
          orientations,
          published_tallies: [{}, { source: orientation, yes: 8, no: 3, quorum_final: 15 }],
          section_coverage: [{ section: 'members', status: 'ok' }, ok],
        },
      },
      [omission, '"quorum_final" ` ` 15'],
    );
    expect(rendered.match(/` "group" `/g) ?? []).toHaveLength(orientations.length);
    if (orientations.length === 0) expect(rendered).toContain('` "orientations" ` ` [] `');
    for (const party of ['PY', 'PZ'])
      expect(rendered).not.toContain(`\` "group" \` \` "${party}" \``);
    expect(rendered).not.toContain(unavailableNotice);
  },
);

it('escapes a Senado party name in the omission notice so content[] reads back as published', async () => {
  upstream(
    route(session, [open]),
    route(orientation, {
      votacoes: [
        {
          ...matched,
          orientacoesLideranca: [leader, { ...leader, partido: '*Bloco* <b>', voto: null }],
        },
      ],
    }),
  );
  const result = await runToolContract(getVoteTool, { chamber: 'senado', id: '31/7' });
  success(result, { vote: { orientations: [{ group: 'PX' }], section_coverage: [{}, ok] } }, [
    '> Unrecognized vote codes are listed under other. Orientations omit \\*Bloco\\* \\<b>,',
  ]);
  expect(wireText(result)).not.toContain('omit *Bloco*');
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
        next_offset: null,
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
        '"next_offset" ` ` null',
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
    structuredContent: {
      error: {
        message: expect.stringContaining('item-sequence'),
        data: { reason: 'vote_id_format' },
      },
    },
  });
  expect(wireText(invalid)).toContain('item-sequence');
  expect(wireText(invalid)).toContain('brparl_search_votes');
  expect(http.calls).toHaveLength(1);
});

it('reads captured Senado committee vote rolls (array, singleton, abstentions, and state notice)', async () => {
  const meetingUrl = `${senado}/comissao/reuniao/13252`;
  const votesUrl = `${senado}/votacaoComissao/comissao/CCJ`;
  const cacheable = { headers: { 'cache-control': 'max-age=300' } };
  const http = upstream(
    { ...route(meetingUrl, capturedMeeting), respond: Response.json(capturedMeeting, cacheable) },
    {
      ...route(votesUrl, capturedCommitteeVotes, {
        query: { dataInicio: '20241211', dataFim: '20241211' },
      }),
      respond: Response.json(capturedCommitteeVotes, cacheable),
    },
  );

  // Full roll with 24 voters (13 S, 11 N)
  const full = await runToolContract(getVoteTool, {
    chamber: 'senado',
    id: '13252-38030',
    limit: 2,
  });
  success(
    full,
    {
      found: true,
      sources: [meetingUrl, votesUrl],
      next_offset: 2,
      vote: {
        chamber: 'senado',
        id: '13252-38030',
        date: '2024-12-11',
        body: { id: '34', sigla: 'CCJ' },
        associated_bill: { identifier: 'PLP 68/2024' },
        members_listed: 'voters_only',
        member_total: 24,
        filtered_member_total: 24,
        counted_tallies: { yes: 13, no: 11, abstain: 0 },
        published_tallies: [{ yes: 13, no: 11, abstain: 0 }],
        section_coverage: [
          { section: 'members', status: 'ok' },
          { section: 'orientations', status: 'not_published' },
        ],
      },
    },
    ['13252-38030', 'Eduardo Braga', 'voters_only', 'not_published', 'PLP 68/2024'],
  );
  expect(full.structuredContent).not.toHaveProperty('vote.orientations');

  // Singleton Votos.Voto object
  const singleton = await runToolContract(getVoteTool, {
    chamber: 'senado',
    id: '013252-038031',
  });
  success(
    singleton,
    {
      found: true,
      next_offset: null,
      vote: {
        id: '13252-38031',
        member_total: 1,
        filtered_member_total: 1,
        counted_tallies: { no: 1 },
        members: [
          {
            id: '5953',
            name: 'Fabiano Contarato',
            party: 'PT',
            position_code: 'N',
            position: 'no',
          },
        ],
      },
    },
    ['Fabiano Contarato', '"position_code" ` ` "N"', '"position" ` ` "no"'],
  );

  // Abstention code 'A'
  const abstention = await runToolContract(getVoteTool, {
    chamber: 'senado',
    id: '13252-38042',
    position: 'abstain',
  });
  success(
    abstention,
    {
      found: true,
      vote: {
        id: '13252-38042',
        member_total: 25,
        filtered_member_total: 2,
        counted_tallies: { yes: 4, no: 19, abstain: 2 },
        members: [
          { id: '631', name: 'Magno Malta', position_code: 'A', position: 'abstain' },
          { id: '6341', name: 'Hamilton Mourão', position_code: 'A', position: 'abstain' },
        ],
      },
    },
    ['Magno Malta', 'Hamilton Mourão', '"abstain" ` ` 2'],
  );

  // State filter on committee roll (no state published on committee voters) emits a notice
  const withState = await runToolContract(getVoteTool, {
    chamber: 'senado',
    id: '13252-38030',
    state: 'SP',
  });
  success(
    withState,
    {
      found: true,
      notice: expect.stringContaining('do not publish senator state abbreviations'),
      vote: { member_total: 24, filtered_member_total: 0, members: [] },
    },
    ['do not publish senator state abbreviations'],
  );

  // Cached meeting + committee vote calls: only 2 HTTP calls across all 4 lookups
  expect(http.calls).toHaveLength(2);
});

it('handles missing Senado committee meetings (HTTP 200 empty body), missing votes, and unpublished rolls', async () => {
  const emptyMeetingUrl = `${senado}/comissao/reuniao/99999999`;
  const meetingUrl = `${senado}/comissao/reuniao/13253`;
  const votesUrl = `${senado}/votacaoComissao/comissao/CCJ`;
  const http = upstream(
    {
      method: 'GET',
      match: (req) => new URL(req.url).pathname.endsWith('/comissao/reuniao/99999999'),
      respond: new Response('', { status: 200, headers: { 'cache-control': 'max-age=300' } }),
    },
    route(meetingUrl, {
      DetalheReuniao: {
        reuniao: {
          ...capturedMeeting.DetalheReuniao.reuniao,
          codigo: '13253',
          dataInicio: '2024-12-12T09:30:00.000',
        },
      },
    }),
    route(
      votesUrl,
      {
        VotacoesComissao: {
          Votacoes: {
            Votacao: [
              {
                CodigoVotacao: '38100',
                CodigoReuniao: '13253',
                DataHoraInicioReuniao: '2024-12-12T09:44:00',
                CodigoColegiado: '34',
                SiglaColegiado: 'CCJ',
                NomeColegiado: 'Comissão de Constituição, Justiça e Cidadania',
                DescricaoVotacao: 'Requerimento simbólico',
              },
            ],
          },
        },
      },
      { query: { dataInicio: '20241212', dataFim: '20241212' } },
    ),
  );

  for (let call = 1; call <= 2; call++) {
    success(
      await runToolContract(getVoteTool, { chamber: 'senado', id: '99999999-1' }),
      {
        found: false,
        sources: [emptyMeetingUrl],
        guidance: expect.stringContaining('brparl_search_votes'),
      },
      ['brparl_search_votes', emptyMeetingUrl],
    );
    expect(http.calls).toHaveLength(call);
  }

  success(
    await runToolContract(getVoteTool, { chamber: 'senado', id: '13253-99999' }),
    {
      found: false,
      guidance: expect.stringContaining('brparl_search_votes'),
    },
    ['brparl_search_votes', '"found" ` ` false'],
  );

  const unpublished = await runToolContract(getVoteTool, { chamber: 'senado', id: '13253-38100' });
  success(
    unpublished,
    {
      found: true,
      vote: {
        id: '13253-38100',
        section_coverage: [
          { section: 'members', status: 'not_published' },
          { section: 'orientations', status: 'not_published' },
        ],
      },
    },
    ['not_published'],
  );
  expect(unpublished.structuredContent).not.toHaveProperty('vote.members');
  expect(unpublished.structuredContent).not.toHaveProperty('next_offset');
});

it('treats blank party/state as omitted and rejects invalid state or combining-only party before fetching', async () => {
  const http = upstream(
    route(session, [{ ...open, sequencialVotacao: undefined }], { query: { codigoSessao: '31' } }),
  );
  for (const [filters, reason] of [
    [{ state: 'XX' }, 'state_format'],
    [{ party: '\u0301' }, 'party_empty'],
  ] as const) {
    const invalid = await runToolContract(getVoteTool, {
      chamber: 'senado',
      id: '31/7',
      ...filters,
    });
    expect(invalid).toMatchObject({
      isError: true,
      structuredContent: {
        error: { code: JsonRpcErrorCode.ValidationError, data: { reason } },
      },
    });
    expect(wireText(invalid)).toContain(reason);
  }
  expect(http.calls).toHaveLength(0);

  success(
    await runToolContract(getVoteTool, {
      chamber: 'senado',
      id: '31/7',
      party: '   ',
      state: ' \t ',
    }),
    { found: true, vote: { member_total: 7, filtered_member_total: 7 } },
    ['"filtered_member_total" ` ` 7'],
  );
  expect(http.calls).toHaveLength(1);
});

it('classifies a malformed vote payload as a non-retryable upstream_shape_error', async () => {
  upstream(route(`${camara}/votacoes/999-1`, { unexpected: true }));
  const result = await runToolContract(getVoteTool, { chamber: 'camara', id: '999-1' });
  expect(result).toMatchObject({
    isError: true,
    structuredContent: {
      error: {
        code: JsonRpcErrorCode.ServiceUnavailable,
        data: { reason: 'upstream_shape_error', retryable: false },
      },
    },
  });
  expect(wireText(result)).toContain('upstream_shape_error');
});
