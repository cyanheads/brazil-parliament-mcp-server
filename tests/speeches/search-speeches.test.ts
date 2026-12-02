/** Offline public speech contracts for Câmara lists and both Senado envelopes. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { searchSpeechesTool } from '@/mcp-server/tools/definitions/search-speeches.tool.js';
import { success } from '../services/tool-wire.js';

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
