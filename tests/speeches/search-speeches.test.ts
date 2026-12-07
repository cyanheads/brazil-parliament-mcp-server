/** Offline public speech contracts for Câmara lists and both Senado envelopes. */
import { readFileSync } from 'node:fs';
import type { z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { searchSpeechesTool } from '@/mcp-server/tools/definitions/search-speeches.tool.js';
import { fold } from '@/services/shared/parliament-wire.js';
import { excerptOf, foldedMatch } from '@/services/speeches/search-speeches.js';
import { success } from '../services/tool-wire.js';
import camaraSpeeches from './fixtures/camara-deputado-160527-discursos-2023.json' with {
  type: 'json',
};
import plenaryMay2025 from './fixtures/senado-plenario-20250501-20250531.json' with {
  type: 'json',
};
import {
  silentSenatorSpeeches,
  unknownDeputyBody,
  unknownSenatorSpeeches,
} from './member-speech-captures.js';

vi.mock('node:timers/promises', () => ({
  setTimeout: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
}));

const fetchMock = vi.fn<(url: URL, init?: RequestInit) => Promise<Response>>();
const dates = { start_date: '2017-06-01', end_date: '2017-06-30' };
const text = '  Café\r\n\t ````\n👋  ';
const member = { chamber: 'senado', member_id: '7001', ...dates } as const;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout'] });
  fetchMock.mockReset().mockRejectedValue(new Error('Unexpected request'));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('reads only 50 selected plain-text transcripts and continues from the cached member list', async () => {
  const rows = Array.from({ length: 51 }, (_, i) => ({
    CodigoPronunciamento: 4000 + i,
    DataPronunciamento: '2017-06-10',
    SessaoPlenaria: null,
  }));
  fetchMock.mockImplementation(async (url) => {
    if (url.pathname.endsWith('/7001/discursos'))
      return Response.json({
        DiscursosParlamentar: {
          Parlamentar: {
            IdentificacaoParlamentar: {
              CodigoParlamentar: '7001',
              NomeParlamentar: 'Nome fictício',
            },
            Pronunciamentos: { Pronunciamento: rows },
          },
        },
      });
    if (url.pathname.includes('/texto-integral/')) return new Response(text);
    throw new Error('Unexpected route');
  });
  const first = runToolContract(searchSpeechesTool, { ...member, include_text: true, limit: 51 });
  await vi.runAllTimersAsync();
  const page = success(await first);
  expect(page.data).toMatchObject({ limit: 50, total: 51, next_offset: 50 });
  expect(page.data).toHaveProperty(
    'items.0',
    expect.objectContaining({
      speech_id: '4050',
      text,
      excerpt: text,
      excerpt_cut: false,
      text_status: 'available',
      speaker: { id: '7001', name: 'Nome fictício' },
    }),
  );
  expect(page.data).toHaveProperty('items.0.session', undefined);
  expect(page.text).toContain(JSON.stringify(text));
  expect(page.text).toContain('capped at 50');
  expect(fetchMock).toHaveBeenCalledTimes(51);
  expect(fetchMock.mock.calls[0]?.[0].search).toBe('?dataInicio=20170601&dataFim=20170630');
  expect(
    fetchMock.mock.calls
      .slice(1)
      .every(([, init]) => new Headers(init?.headers).get('accept') === 'text/plain'),
  ).toBe(true);
  expect(fetchMock.mock.calls.some(([url]) => url.pathname.endsWith('/4000'))).toBe(false);

  const next = runToolContract(searchSpeechesTool, { ...member, offset: 50 });
  await vi.runAllTimersAsync();
  const tail = success(await next);
  expect(tail.data).toMatchObject({
    items: [{ speech_id: '4000', excerpt: text }],
    offset: 50,
    next_offset: null,
  });
  expect(tail.text).toContain('4000');
  expect(tail.data).not.toHaveProperty('items.0.text');
  expect(fetchMock).toHaveBeenCalledTimes(52);
  const past = success(await runToolContract(searchSpeechesTool, { ...member, offset: 51 }));
  expect(past.data).toMatchObject({ items: [], total: 51 });
  expect(past.text).toContain('Use a smaller offset');
});

it('matches metadata and transcripts in nested plenary sessions and preserves unknown predicate coverage', async () => {
  const window = { chamber: 'senado', start_date: '2015-04-01', end_date: '2015-04-30' } as const;
  fetchMock.mockImplementation(async (url) => {
    if (url.pathname.endsWith('/20150401/20150430'))
      return Response.json({
        DiscursosSessao: {
          Sessoes: {
            Sessao: [
              {
                CodigoSessao: 601,
                DataSessao: '2015-04-06',
                Pronunciamentos: {
                  Pronunciamento: [
                    { CodigoPronunciamento: 602, Resumo: 'Sem correspondência' },
                    { CodigoPronunciamento: 603 },
                  ],
                },
              },
              {
                CodigoSessao: 604,
                DataSessao: '2015-04-07',
                Pronunciamentos: {
                  Pronunciamento: {
                    CodigoPronunciamento: 605,
                    Resumo: 'Ação pública',
                    NomeAutor: 'Autora fictícia',
                  },
                },
              },
            ],
          },
        },
      });
    if (url.pathname.endsWith('/602')) return new Response('Trecho sobre ACAO pública.');
    if (url.pathname.endsWith('/603')) return new Response(null, { status: 404 });
    if (url.pathname.endsWith('/605')) return new Response('Transcrição selecionada.');
    throw new Error('Unexpected route');
  });
  const pending = runToolContract(searchSpeechesTool, { ...window, contains: 'aÇÃo', limit: 1 });
  await vi.runAllTimersAsync();
  const result = success(await pending);
  expect(result.data).toMatchObject({
    items: [{ speech_id: '605', session: { id: '604' }, summary: 'Ação pública' }],
    total: null,
    next_offset: 1,
    coverage: [{ total: null }],
  });
  expect(result.text).toContain('their matches are unknown');
  expect(result.text).toContain('Ação pública');
  expect(fetchMock.mock.calls[0]?.[0].search).toBe('?siglaCasa=SF');
  const continuation = runToolContract(searchSpeechesTool, {
    ...window,
    contains: 'ação',
    offset: 1,
  });
  await vi.runAllTimersAsync();
  const tail = success(await continuation);
  expect(tail.data).toMatchObject({
    items: [{ speech_id: '602' }],
    total: null,
    next_offset: null,
  });
  expect(tail.text).toContain('Trecho sobre ACAO pública.');
});

it('accepts null Senado sessions as a confirmed empty search', async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ DiscursosSessao: { Sessoes: null } }));
  const pending = runToolContract(searchSpeechesTool, { chamber: 'senado', ...dates });
  await vi.runAllTimersAsync();
  const result = success(await pending);
  expect(result.data).toMatchObject({
    items: [],
    total: 0,
    next_offset: null,
    attribution: 'Senado Federal',
  });
  expect(result.text).toContain('Senado Federal');
  expect(result.text).toContain('verify the member with brparl_search_members');
});

it('preserves Câmara whitespace and Unicode excerpts and reports unsupported and absent text', async () => {
  const excerpt = `${'👋'.repeat(478)}\t\n`;
  const fullText = `${excerpt}fim `;
  fetchMock.mockResolvedValueOnce(
    Response.json({
      dados: [
        {
          dataHoraInicio: '2017-06-30T13:00:00',
          faseEvento: { titulo: 'Fase fictícia' },
          transcricao: fullText,
        },
        { dataHoraInicio: '2017-06-20T12:00:00', transcricao: '{\\rtf1 Teste}' },
        { dataHoraInicio: '2017-06-19T12:00:00', transcricao: null, faseEvento: null },
      ],
    }),
  );
  const result = success(
    await runToolContract(searchSpeechesTool, {
      ...dates,
      chamber: 'camara',
      member_id: '7002',
      include_text: true,
    }),
  );
  expect(result.data).toMatchObject({
    items: [
      {
        text: fullText,
        excerpt,
        excerpt_cut: true,
        session: { label: 'Fase fictícia' },
        text_status: 'available',
      },
      { text_status: 'unsupported_format' },
      { text_status: 'not_published' },
    ],
  });
  expect(result.text).toContain(JSON.stringify(fullText));
  expect(result.text).toContain('unsupported_format');
  expect(result.text).toContain('not_published');
});

it('stops reading Câmara pages once the requested matches and one lookahead are confirmed', async () => {
  const row = { dataHoraInicio: '2017-06-29T12:00:00', sumario: 'Ação pública' };
  fetchMock
    .mockResolvedValueOnce(
      Response.json(
        {
          dados: Array.from({ length: 100 }, () => row),
          links: [{ rel: 'next', href: '/api/v2/deputados/7003/discursos?pagina=2&itens=100' }],
        },
        { headers: { 'x-total-count': '101' } },
      ),
    )
    .mockResolvedValueOnce(
      Response.json({ dados: [row] }, { headers: { 'x-total-count': '101' } }),
    );
  const result = success(
    await runToolContract(searchSpeechesTool, {
      ...dates,
      chamber: 'camara',
      member_id: '7003',
      contains: 'acao',
      limit: 1,
    }),
  );
  expect(result.data).toMatchObject({
    items: [{ summary: 'Ação pública' }],
    total: null,
    next_offset: 1,
  });
  expect(result.text).toContain('Ação pública');
  expect(fetchMock.mock.calls.map(([url]) => url.searchParams.get('pagina'))).toEqual(['1']);
});

it('rejects invalid Câmara selectors before contacting upstream', async () => {
  const result = await runToolContract(searchSpeechesTool, { chamber: 'camara', ...dates });
  expect(result).toMatchObject({
    isError: true,
    structuredContent: { error: { code: JsonRpcErrorCode.ValidationError } },
  });
  expect(JSON.stringify(result.content)).toContain('require member_id');
  expect(fetchMock).not.toHaveBeenCalled();
});

it('returns an empty page for a real senator without speeches in the window', async () => {
  fetchMock.mockResolvedValueOnce(Response.json(silentSenatorSpeeches));
  const pending = runToolContract(searchSpeechesTool, { ...member, member_id: '5918' });
  await vi.runAllTimersAsync();
  const result = success(await pending);
  expect(result.data).toMatchObject({ items: [], total: 0, next_offset: null });
  expect(result.text).toContain('No matching speeches were confirmed');
});

it('returns an empty page for a real deputy without speeches in the window', async () => {
  fetchMock.mockResolvedValueOnce(
    Response.json({ dados: [] }, { headers: { 'x-total-count': '0' } }),
  );
  const result = success(
    await runToolContract(searchSpeechesTool, { ...dates, chamber: 'camara', member_id: '7004' }),
  );
  expect(result.data).toMatchObject({ items: [], total: 0, next_offset: null });
  expect(result.text).toContain('No matching speeches were confirmed');
});

const memberMissHint =
  'Find the member with brparl_search_members and retry with the returned chamber and ID.';

it.each([
  {
    chamber: 'senado',
    reply: () =>
      Response.json(unknownSenatorSpeeches, { headers: { 'cache-control': 'max-age=900' } }),
  },
  {
    chamber: 'camara',
    reply: () => Response.json(unknownDeputyBody, { status: 404 }),
  },
] as const)(
  'fails with member_not_found for a $chamber ID the chamber never issued, on every call',
  async ({ chamber, reply }) => {
    fetchMock.mockImplementation(async () => reply());
    for (let call = 1; call <= 2; call++) {
      const pending = runToolContract(searchSpeechesTool, {
        ...dates,
        chamber,
        member_id: '99999999',
      });
      await vi.runAllTimersAsync();
      const result = await pending;
      expect(result).toMatchObject({
        isError: true,
        structuredContent: {
          error: {
            code: JsonRpcErrorCode.NotFound,
            data: { reason: 'member_not_found', recovery: { hint: memberMissHint } },
          },
        },
      });
      const text = JSON.stringify(result.content);
      expect(text).toContain('member_not_found');
      expect(text).toContain(memberMissHint);
      expect(fetchMock).toHaveBeenCalledTimes(call);
    }
  },
);

it.each([
  {
    label: 'a list for another senator',
    id: '7006',
    body: {
      DiscursosParlamentar: {
        Parlamentar: {
          IdentificacaoParlamentar: { CodigoParlamentar: '7002', NomeParlamentar: 'Outro' },
          Pronunciamentos: {
            Pronunciamento: { CodigoPronunciamento: 4100, DataPronunciamento: '2017-06-10' },
          },
        },
      },
    },
  },
  { label: 'a body without the member envelope', id: '7007', body: { DiscursosParlamentar: {} } },
  {
    label: 'a null member envelope',
    id: '7008',
    body: { DiscursosParlamentar: { Parlamentar: null } },
  },
])('reports $label as an unavailable Senado source', async ({ id, body }) => {
  fetchMock.mockResolvedValueOnce(Response.json(body));
  const pending = runToolContract(searchSpeechesTool, { ...member, member_id: id });
  await vi.runAllTimersAsync();
  const result = await pending;
  expect(result).toMatchObject({
    isError: true,
    structuredContent: { error: { code: JsonRpcErrorCode.ServiceUnavailable } },
  });
  expect(JSON.stringify(result)).not.toContain('4100');
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const transcriptOf = (id: string) => fixture(`senado-texto-integral-${id}.txt`);
const may2025 = { chamber: 'senado', start_date: '2025-05-01', end_date: '2025-05-31' } as const;
const reformCall = {
  chamber: 'camara',
  member_id: '160527',
  contains: 'reforma tributária',
  start_date: '2023-01-01',
  end_date: '2023-12-31',
} as const;
const deputyText = camaraSpeeches.dados.map((row) => row.transcricao);
/** Code points [from, to) of a text. */
const slice = (text: string, from: number, to?: number) =>
  Array.from(text).slice(from, to).join('');

/** Serve the captured May 2025 Senado plenary list and its captured transcripts. */
function servePlenary() {
  fetchMock.mockImplementation(async (url) => {
    if (url.hostname !== 'legis.senado.leg.br') throw new Error('Unexpected host');
    if (url.pathname.endsWith('/plenario/lista/discursos/20250501/20250531'))
      return Response.json(plenaryMay2025);
    const id = /\/discurso\/texto-integral\/(\d+)$/.exec(url.pathname)?.[1];
    if (id) return new Response(transcriptOf(id));
    throw new Error('Unexpected route');
  });
}

function serveDeputy() {
  fetchMock.mockImplementation(async (url) => {
    if (
      url.hostname === 'dadosabertos.camara.leg.br' &&
      url.pathname === '/api/v2/deputados/160527/discursos'
    )
      return Response.json(camaraSpeeches, { headers: { 'x-total-count': '4' } });
    throw new Error('Unexpected route');
  });
}

async function call(input: z.input<typeof searchSpeechesTool.input>) {
  const pending = runToolContract(searchSpeechesTool, input);
  await vi.runAllTimersAsync();
  return pending;
}

/** The excerpt_cut that content[] writes right after this verbatim excerpt. */
function contentCut(text: string, excerpt: string) {
  const at = text.indexOf(JSON.stringify(excerpt));
  expect(at).toBeGreaterThanOrEqual(0);
  return /` "excerpt_cut" ` ` (true|false) `/.exec(text.slice(at))?.[1];
}

it('keeps the opening excerpt without contains, for a match ending in the opening, and for metadata-only hits', async () => {
  servePlenary();
  const all = success(await call({ ...may2025, limit: 10 }));
  expect(all.data).toMatchObject({
    total: 4,
    next_offset: null,
    items: ['514043', '514177', '514171', '513519'].map((id) => {
      const text = transcriptOf(id);
      return { speech_id: id, excerpt: slice(text, 0, 480), excerpt_cut: [...text].length > 480 };
    }),
  });
  const short = transcriptOf('514177');
  expect([...short]).toHaveLength(119);
  expect(contentCut(all.text, short)).toBe('false');
  expect(contentCut(all.text, slice(transcriptOf('514043'), 0, 480))).toBe('true');

  // "Orientar a bancada" ends at code point 90 of 514171 and inside the whole of 514177.
  const opening = success(await call({ ...may2025, contains: 'orientar a bancada' }));
  expect(opening.data).toMatchObject({
    total: 2,
    next_offset: null,
    items: [
      { speech_id: '514177', excerpt: short, excerpt_cut: false },
      { speech_id: '514171', excerpt: slice(transcriptOf('514171'), 0, 480), excerpt_cut: true },
    ],
  });

  // A blank contains is no filter at all.
  expect(success(await call({ ...may2025, contains: '   ', limit: 10 }))).toEqual(all);

  // Both rows match "reforma tributária" only in their summary or keywords.
  serveDeputy();
  const deputy = success(await call(reformCall));
  expect(deputy.data).toMatchObject({
    total: 4,
    next_offset: null,
    items: [
      expect.anything(),
      {
        date: '2023-07-07T14:20',
        excerpt: slice(deputyText[1] as string, 0, 480),
        excerpt_cut: true,
      },
      { date: '2023-07-06T22:20', excerpt: deputyText[2], excerpt_cut: false },
      expect.anything(),
    ],
  });
});

it('centers the excerpt on the first transcript match past the opening and clamps it to the transcript end', async () => {
  servePlenary();
  const phrase = fold('inteligência artificial');
  // 514043 has 3888 code points; the match spans [1676, 1699), so [1447, 1927) centers it.
  const middle = slice(transcriptOf('514043'), 1447, 1927);
  const first = success(await call({ ...may2025, contains: 'inteligência artificial', limit: 1 }));
  expect(first.data).toMatchObject({
    items: [{ speech_id: '514043', excerpt: middle, excerpt_cut: true }],
    total: 2,
    next_offset: 1,
  });
  expect(fold(middle)).toContain(phrase);
  expect(contentCut(first.text, middle)).toBe('true');

  // 513519 has 2524 code points; the match spans [2463, 2486), so the window ends the transcript.
  const ending = slice(transcriptOf('513519'), 2044);
  const next = success(
    await call({ ...may2025, contains: 'inteligência artificial', limit: 1, offset: 1 }),
  );
  expect(next.data).toMatchObject({
    items: [{ speech_id: '513519', excerpt: ending, excerpt_cut: true }],
    next_offset: null,
  });
  expect([...ending]).toHaveLength(480);
  expect(fold(ending)).toContain(phrase);
  expect(contentCut(next.text, ending)).toBe('true');
});

it('places Câmara windows the same way, including a summary hit whose transcript also matches', async () => {
  serveDeputy();
  const result = success(await call({ ...reformCall, include_text: true }));
  // Row 0 matches in its summary and at [501, 519) of 3099 code points; row 3 at [740, 758) of 853.
  const centered = slice(deputyText[0] as string, 270, 750);
  const ending = slice(deputyText[3] as string, 373);
  expect(result.data).toMatchObject({
    total: 4,
    next_offset: null,
    items: [
      { date: '2023-07-07T14:48', excerpt: centered, excerpt_cut: true, text: deputyText[0] },
      { date: '2023-07-07T14:20' },
      { date: '2023-07-06T22:20' },
      { date: '2023-05-23T23:16', excerpt: ending, excerpt_cut: true, text: deputyText[3] },
    ],
  });
  for (const window of [centered, ending]) {
    expect(fold(window)).toContain(fold('reforma tributária'));
    expect(contentCut(result.text, window)).toBe('true');
  }
});

it('maps a match past ligatures and decomposed accents back to source code points', async () => {
  // 600 code points that fold to 900 characters, then the match, then 1001 more code points.
  const lead = '\uFB01'.repeat(400) + 'e\u0301'.repeat(100);
  const match = 'E\uFB01cie\u0302ncia';
  const text = `${lead}${match} ${'x'.repeat(1000)}`;
  fetchMock.mockImplementation(async (url) => {
    if (url.pathname.endsWith('/7010/discursos'))
      return Response.json({
        DiscursosParlamentar: {
          Parlamentar: {
            IdentificacaoParlamentar: { CodigoParlamentar: '7010' },
            Pronunciamentos: {
              Pronunciamento: { CodigoPronunciamento: 4200, DataPronunciamento: '2017-06-10' },
            },
          },
        },
      });
    if (url.pathname.endsWith('/texto-integral/4200')) return new Response(text);
    throw new Error('Unexpected route');
  });
  const result = success(await call({ ...member, member_id: '7010', contains: 'eficiência' }));
  // The match spans [600, 610) in code points, so [365, 845) centers it.
  const window = slice(text, 365, 845);
  expect(window).toContain(match);
  expect(result.data).toMatchObject({ items: [{ excerpt: window, excerpt_cut: true }], total: 1 });
  expect(contentCut(result.text, window)).toBe('true');
});

it.each([
  { label: 'no match', text: 'a'.repeat(600), phrase: undefined, from: 0, to: 480, cut: true },
  { label: 'a short text', text: 'abc', phrase: 'b', from: 0, to: 3, cut: false },
  {
    label: 'a match ending at code point 480',
    text: `${'a'.repeat(470)}QRSTUVWXYZ${'b'.repeat(100)}`,
    phrase: 'qrstuvwxyz',
    from: 0,
    to: 480,
    cut: true,
  },
  {
    label: 'a match ending at code point 481',
    text: `${'a'.repeat(471)}QRSTUVWXYZ${'b'.repeat(1000)}`,
    phrase: 'qrstuvwxyz',
    from: 236,
    to: 716,
    cut: true,
  },
  {
    label: 'a match of 480 code points',
    text: `${'a'.repeat(10)}${'Q'.repeat(480)}${'b'.repeat(10)}`,
    phrase: 'q'.repeat(480),
    from: 10,
    to: 490,
    cut: true,
  },
  {
    label: 'a match longer than 480 code points',
    text: `${'a'.repeat(100)}${'Q'.repeat(500)}`,
    phrase: 'q'.repeat(500),
    from: 100,
    to: 580,
    cut: true,
  },
  {
    label: 'a match near the end',
    text: `${'a'.repeat(1000)}QRSTUVWXYZ${'b'.repeat(5)}`,
    phrase: 'qrstuvwxyz',
    from: 535,
    to: 1015,
    cut: true,
  },
  {
    label: 'a match ending the text',
    text: `${'a'.repeat(1000)}QRSTUVWXYZ`,
    phrase: 'qrstuvwxyz',
    from: 530,
    to: 1010,
    cut: true,
  },
  {
    label: 'a match starting inside a ligature',
    text: `${'a'.repeat(600)}\uFB01c${'b'.repeat(1000)}`,
    phrase: 'ic',
    from: 361,
    to: 841,
    cut: true,
  },
  {
    label: 'a match before a combining mark',
    text: `${'a'.repeat(600)}cafe\u0301${'b'.repeat(1000)}`,
    phrase: 'cafe',
    from: 362,
    to: 842,
    cut: true,
  },
  {
    label: 'a match after astral code points',
    text: `${'a'.repeat(300)}${'👋'.repeat(300)}QRSTUVWXYZ${'b'.repeat(1000)}`,
    phrase: 'qrstuvwxyz',
    from: 365,
    to: 845,
    cut: true,
  },
])('cuts the excerpt for $label', ({ text, phrase, from, to, cut }) => {
  const folded = phrase === undefined ? undefined : fold(phrase);
  const match =
    folded === undefined ? undefined : { at: foldedMatch(text, folded), length: folded.length };
  expect(excerptOf(text, match)).toEqual({ excerpt: slice(text, from, to), excerpt_cut: cut });
});

it('folds a transcript per code point to exactly its whole-text fold', () => {
  const range = (first: number, last: number) =>
    String.fromCodePoint(...Array.from({ length: last - first + 1 }, (_, i) => first + i));
  const latin = range(0xa0, 0x24f) + range(0x1e00, 0x1eff);
  for (const text of [
    ...['514043', '514177', '514171', '513519'].map(transcriptOf),
    ...deputyText,
    latin,
    latin.normalize('NFD'),
    range(0xfb00, 0xfb06),
    '\u01F0 j\u030C \u01F0\u0323 \u00DF \u0149 \u0130 \u0390',
    'E\uFB01cie\u0302ncia AÇÃO a\u0301\u0327\u0301 \u0301 e\u0301\u0301\u0301 stra\u00DFe',
  ])
    expect(Array.from(text, fold).join('')).toBe(fold(text));
});

const containsEmptyHint =
  'Pass letters or words to find in the speeches, or omit contains to list every speech in the window.';

it.each([
  { label: 'a lone combining mark', contains: '\u0301' },
  { label: 'combining marks around spaces', contains: ' \u0301 \u0327 \u0303 ' },
])('rejects a contains of $label before any upstream request', async ({ contains }) => {
  servePlenary();
  const result = await call({ ...may2025, contains });
  expect(result).toMatchObject({
    isError: true,
    structuredContent: {
      error: {
        code: JsonRpcErrorCode.ValidationError,
        data: { reason: 'contains_empty', recovery: { hint: containsEmptyHint } },
      },
    },
  });
  const text = JSON.stringify(result.content);
  expect(text).toContain('contains_empty');
  expect(text).toContain(containsEmptyHint);
  expect(fetchMock).not.toHaveBeenCalled();
});

const cpuMs = () => {
  const { user, system } = process.threadCpuUsage();
  return (user + system) / 1000;
};

/** Least per-call thread CPU of the contains excerpt path over three rounds of `calls` calls. */
function excerptCpu(text: string, phrase: string, calls: number) {
  let least = Number.POSITIVE_INFINITY;
  for (let round = 0; round < 3; round++) {
    const start = cpuMs();
    for (let i = 0; i < calls; i++)
      excerptOf(text, { at: foldedMatch(text, phrase), length: phrase.length });
    least = Math.min(least, (cpuMs() - start) / calls);
  }
  return least;
}

it.each([
  { shape: 'input 1', make: (n: number) => `${'§1 x'.repeat(n / 4)}\ny fim` },
  { shape: 'input 2', make: (n: number) => `${'  \r\n'.repeat(n / 4)}y fim` },
  { shape: 'input 3', make: (n: number) => `${'y '.repeat(n / 2)}y fim` },
  { shape: 'input 4', make: (n: number) => `${'é'.repeat(n / 2)}y fim` },
  { shape: 'input 5', make: (n: number) => `a${'́'.repeat(n)}y fim` },
  { shape: 'input 6', make: (n: number) => `${'ﬁ'.repeat(n)}y fim` },
  { shape: 'input 7', make: (n: number) => `${'1'.repeat(n)}y fim` },
])(
  'places a contains excerpt in thread CPU linear in the transcript on $shape',
  ({ make }) => {
    const phrase = fold('y fim');
    const cost = (n: number) => excerptCpu(make(n), phrase, Math.max(1, (16 * 5000) / n));
    let growth = 0;
    let largest = 0;
    for (let n = 10_000; n <= 320_000; n *= 2) {
      growth = Number.POSITIVE_INFINITY;
      for (let pair = 0; pair < 2; pair++) {
        const base = cost(5000);
        largest = cost(n);
        growth = Math.min(growth, largest / base);
      }
      expect(growth, `${n} characters`).toBeLessThan((4 * n) / 5000);
    }
    expect(growth).toBeLessThan(256);
    expect(largest).toBeLessThan(250);
  },
  0,
);
