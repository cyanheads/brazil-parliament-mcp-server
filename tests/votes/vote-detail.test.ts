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
