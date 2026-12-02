/** Regression coverage for official Senado redirects at the network boundary. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { senadoGet } from '@/services/parliament-client.js';

afterEach(() => vi.unstubAllGlobals());

it.each([
  ['/senador/partidos', 'ListaPartidos.json'],
  ['/comissao/lista/colegiados', 'ListaColegiados.json'],
  ['/plenario/lista/legislaturas', 'ListaLegislatura.json'],
])('follows the official file alias for %s', async (route, file) => {
  const alias = `/dadosabertos/dados/${file}`;
  const fetch = vi.fn(async (url: URL) =>
    url.pathname === alias
      ? Response.json({ rows: ['record'] })
      : new Response(null, { status: 301, headers: { location: alias } }),
  );
  vi.stubGlobal('fetch', fetch);
  await expect(senadoGet(createMockContext(), route)).resolves.toMatchObject({
    data: { rows: ['record'] },
  });
  expect(fetch).toHaveBeenCalledTimes(2);
});

it.each([
  ['/processo', { sigla: 'PL' }, '/dadosabertos/docs'],
  ['/processo', { sigla: 'PL' }, '/dadosabertos/processo'],
  ['/senador/partidos', undefined, '/dadosabertos/dados/ListaColegiados.json'],
])(
  'rejects redirects that change the source request identity for %s',
  async (route, query, location) => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 301, headers: { location } }))
      .mockResolvedValue(Response.json({ rows: [] }));
    vi.stubGlobal('fetch', fetch);
    await expect(senadoGet(createMockContext(), route, query)).rejects.toMatchObject({
      code: JsonRpcErrorCode.InvalidRequest,
      data: { status: 301 },
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  },
);
