/** GET boundary for the official Câmara and Senado APIs. */
import { setTimeout as delay } from 'node:timers/promises';
import { type Context, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { httpStatusToErrorCode } from '@cyanheads/mcp-ts-core/utils';
import { camaraBase, senadoAdminBase, senadoBase } from './shared/parliament-wire.js';
import { RequestQueue } from './shared/request-queue.js';

/** Scalar query parameters accepted by a fixed upstream route. */
export type ParliamentQuery = Readonly<Record<string, string | number | undefined>>;

interface GetOptions {
  accept?: 'json' | 'text';
  allowEmpty?: boolean;
  cache?: 'bypass';
  /** Owns the operation lifetime when supplied, including for shared cache loads. */
  signal?: AbortSignal;
}

const senateQueue = new RequestQueue(150);
const sources = {
  camara: {
    base: camaraBase,
    queue: new RequestQueue(0),
    attemptMs: 15_000,
  },
  senado: {
    base: senadoBase,
    queue: senateQueue,
    attemptMs: 20_000,
  },
  admin: {
    base: senadoAdminBase,
    queue: senateQueue,
    attemptMs: 20_000,
  },
};
type Source = keyof typeof sources;

const page = ['pagina', 'itens', 'ordem', 'ordenarPor'];
const dates = ['dataInicio', 'dataFim'];
const routes: Record<Source, ReadonlyArray<readonly [RegExp, string, readonly string[]]>> = {
  camara: [
    [
      /^\/proposicoes$/,
      'proposicoes',
      [
        ...page,
        'siglaTipo',
        'numero',
        'ano',
        'keywords',
        'idDeputadoAutor',
        'codTema',
        'autor',
        'siglaUfAutor',
        'dataApresentacaoInicio',
        'dataApresentacaoFim',
      ],
    ],
    [
      /^\/proposicoes\/\d+(?:\/(?:autores|relacionadas|tramitacoes|votacoes))?$/,
      'proposicoes',
      page,
    ],
    [/^\/votacoes$/, 'votacoes', [...page, ...dates, 'idOrgao']],
    [/^\/votacoes\/\d+-\d+(?:\/(?:votos|orientacoes))?$/, 'votacoes', page],
    [
      /^\/deputados$/,
      'deputados',
      [...page, ...dates, 'nome', 'idLegislatura', 'siglaPartido', 'siglaUf', 'siglaSexo'],
    ],
    [/^\/deputados\/\d+\/orgaos$/, 'deputados', [...page, 'dataFim']],
    [
      /^\/deputados\/\d+(?:\/(?:historico|profissoes|ocupacoes|mandatosExternos))?$/,
      'deputados',
      page,
    ],
    [/^\/deputados\/\d+\/discursos$/, 'discursos', [...page, ...dates]],
    [
      /^\/deputados\/\d+\/despesas$/,
      'despesas',
      [...page, 'ano', 'mes', 'idLegislatura', 'cnpjCpfFornecedor'],
    ],
    [
      /^\/referencias\/(?:proposicoes\/(?:siglaTipo|codSituacao|codTema)|orgaos\/codTipoOrgao|deputados\/(?:tipoDespesa|siglaUF))$/,
      'referencias',
      page,
    ],
    [/^\/orgaos(?:\/180)?$/, 'orgaos', [...page, 'codTipoOrgao']],
    [/^\/(?:partidos|legislaturas)(?:\/\d+)?$/, 'referencias', page],
  ],
  senado: [
    [
      /^\/processo$/,
      'processo',
      [
        'sigla',
        'numero',
        'ano',
        'termo',
        'autor',
        'tramitando',
        'codigoParlamentarAutor',
        'codAssuntoEspecifico',
        'numeroNorma',
        'anoNorma',
        'dataInicioApresentacao',
        'dataFimApresentacao',
      ],
    ],
    [/^\/processo\/(?:\d+|siglas|tipos-situacao|assuntos)$/, 'processo', []],
    [/^\/processo\/relatoria$/, 'processo', ['idProcesso']],
    [
      /^\/votacao$/,
      'votacao',
      [...dates, 'idProcesso', 'codigoMateria', 'codigoParlamentar', 'codigoSessao'],
    ],
    [/^\/votacaoComissao\/comissao\/[A-Za-z][A-Za-z0-9_-]{0,31}$/, 'votacaoComissao', dates],
    [
      /^\/votacaoComissao\/materia\/[A-Za-z0-9][A-Za-z0-9._%-]*\/\d+\/\d{4}$/,
      'votacaoComissao',
      [...dates, 'comissao'],
    ],
    [/^\/comissao\/reuniao\/\d+$/, 'reuniao', []],
    [/^\/plenario\/votacao\/orientacaoBancada\/\d{8}\/\d{8}$/, 'orientacaoBancada', []],
    [/^\/senador\/\d+\/discursos$/, 'discursos', dates],
    [/^\/plenario\/lista\/discursos\/\d{8}\/\d{8}$/, 'discursos', ['siglaCasa']],
    [/^\/discurso\/texto-integral\/\d+$/, 'discurso', []],
    [
      /^\/senador\/(?:lista\/(?:atual|legislatura\/\d+)|partidos|\d+(?:\/(?:mandatos|historicoAcademico|comissoes|filiacoes|licencas))?)$/,
      'senador',
      [],
    ],
    [/^\/(?:comissao\/lista\/colegiados|plenario\/lista\/legislaturas)$/, 'referencias', []],
  ],
  admin: [
    [/^\/api\/v1\/senadores\/despesas_ceaps\/\d{4}$/, 'despesas_ceaps', []],
    [/^\/api\/v1\/senadores\/\d+\/recursos-utilizados$/, 'recursos-utilizados', ['ano']],
  ],
};

const toolDeadlines = new WeakMap<Context, AbortSignal>();
const retryStatuses = new Set([408, 429, 500, 502, 503, 504]);
const redirectStatuses = new Set([301, 302, 303, 307, 308]);
const htmlType = /(?:text\/html|application\/xhtml\+xml)/i;
const upstreamErrorEnvelope = z.object({ code: z.number().int().optional() });
const senadoFileAliases = new Map([
  ['/senador/partidos', 'ListaPartidos.json'],
  ['/comissao/lista/colegiados', 'ListaColegiados.json'],
  ['/plenario/lista/legislaturas', 'ListaLegislatura.json'],
]);

/** Starts the deadline shared by every request in this tool invocation. */
export function startOperation(ctx: Context, timeoutMs = 55_000): AbortSignal {
  const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(timeoutMs)]);
  toolDeadlines.set(ctx, signal);
  return signal;
}

/** Matches a confirmed upstream HTTP 404. Domains decide which routes establish a miss. */
export function isNotFound(error: unknown): boolean {
  return (
    error instanceof McpError &&
    error.code === JsonRpcErrorCode.NotFound &&
    error.data?.status === 404
  );
}

/** Matches upstream availability failures that a tool can report as partial coverage. */
export function isTransient(error: unknown): boolean {
  return (
    error instanceof McpError &&
    (error.code === JsonRpcErrorCode.Timeout ||
      error.code === JsonRpcErrorCode.ServiceUnavailable ||
      error.code === JsonRpcErrorCode.RateLimited)
  );
}

function routeError(
  source: Source,
  route: string,
  code: JsonRpcErrorCode,
  message: string,
  data?: object,
) {
  return new McpError(code, `${source}/${route}: ${message}`, { source, route, ...data });
}

function retryAfterSeconds(header: string | null): number | undefined {
  if (header === null) return undefined;
  if (/^\d+$/.test(header)) {
    const seconds = Number(header);
    return Number.isSafeInteger(seconds) ? seconds : undefined;
  }
  const date = Date.parse(header);
  return Number.isNaN(date) ? undefined : Math.max(0, Math.ceil((date - Date.now()) / 1000));
}

async function fetchResponse(
  url: URL,
  signal: AbortSignal,
  accept: string,
  cache: GetOptions['cache'],
  officialAlias: string | undefined,
) {
  const init: RequestInit = {
    signal,
    redirect: 'manual',
    headers: { accept },
    ...(cache === 'bypass' && { cache: 'no-store' }),
  };
  const response = await fetch(url, init);
  if (!officialAlias || !redirectStatuses.has(response.status)) return response;
  const location = response.headers.get('location');
  const next = location === null ? null : URL.parse(location, url);
  if (next?.href !== officialAlias) return response;
  await response.body?.cancel();
  return fetch(next, init);
}

async function get(
  source: Source,
  ctx: Context,
  path: string,
  query?: ParliamentQuery,
  options?: GetOptions,
) {
  const provider = sources[source];
  const route = routes[source].find(([pattern]) => path.match(pattern)?.[0] === path);
  if (!route)
    throw routeError(
      source,
      'unknown',
      JsonRpcErrorCode.InternalError,
      'Unrecognized upstream route.',
    );
  const [, family, allowed] = route;
  const url = new URL(provider.base + path);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined) continue;
    if (!allowed.includes(key)) {
      throw routeError(
        source,
        family,
        JsonRpcErrorCode.InternalError,
        'Unrecognized upstream query parameter.',
      );
    }
    url.searchParams.set(key, String(value));
  }

  const alias = source === 'senado' && !url.search ? senadoFileAliases.get(path) : undefined;
  const officialAlias = alias ? `${provider.base}/dados/${alias}` : undefined;
  const signal = options?.signal ?? toolDeadlines.get(ctx) ?? startOperation(ctx);
  const text = options?.accept === 'text';
  const accept = text ? 'text/plain' : 'application/json';
  const timedOut = () =>
    routeError(
      source,
      family,
      JsonRpcErrorCode.Timeout,
      'Timed out. Retry or narrow the request. The government endpoint may be unreachable from this network.',
    );
  const throwIfCancelled = () => {
    if (!signal.aborted) return;
    if (signal.reason?.name === 'TimeoutError') throw timedOut();
    signal.throwIfAborted();
  };

  for (let attempt = 0; ; attempt++) {
    try {
      return await provider.queue.run(signal, async () => {
        const bounded = AbortSignal.any([signal, AbortSignal.timeout(provider.attemptMs)]);
        let response: Response;
        let body: string;
        try {
          response = await fetchResponse(url, bounded, accept, options?.cache, officialAlias);
          if (response.ok) body = await response.text();
          else {
            const { status } = response;
            // The numeric Câmara error code is safe to relay. Free text and instance URLs can repeat private query values.
            let upstreamCode: number | undefined;
            if (/json/i.test(response.headers.get('content-type') ?? '')) {
              try {
                const envelope = upstreamErrorEnvelope.safeParse(await response.json());
                if (envelope.success) upstreamCode = envelope.data.code;
              } catch (error) {
                if (!(error instanceof SyntaxError)) throw error;
              }
            } else {
              await response.body?.cancel();
            }
            const retryAfter =
              status === 429 ? retryAfterSeconds(response.headers.get('retry-after')) : undefined;
            const html = htmlType.test(response.headers.get('content-type') ?? '');
            const code =
              status === 401 || status === 403 || (status === 404 && html)
                ? JsonRpcErrorCode.ServiceUnavailable
                : httpStatusToErrorCode(status);
            throw routeError(
              source,
              family,
              code ?? JsonRpcErrorCode.ServiceUnavailable,
              `Upstream returned HTTP ${status}.`,
              {
                status,
                ...(upstreamCode !== undefined && { upstreamCode }),
                ...(html && { invalidRepresentation: true }),
                ...(retryAfter !== undefined && { retryAfter }),
              },
            );
          }
        } catch (error) {
          bounded.throwIfAborted();
          if (error instanceof McpError) throw error;
          // Runtime rejections can contain the full URL. Keep the route family only.
          throw routeError(
            source,
            family,
            JsonRpcErrorCode.ServiceUnavailable,
            'Could not read the upstream response.',
          );
        }
        bounded.throwIfAborted();
        if (response.headers.has('deprecation'))
          ctx.log.warning('Upstream route is deprecated.', { source, route: family });
        if (
          htmlType.test(response.headers.get('content-type') ?? '') ||
          /^\s*<(?:!doctype\s+html|html\b)/i.test(body)
        ) {
          throw routeError(
            source,
            family,
            JsonRpcErrorCode.ServiceUnavailable,
            'Upstream returned HTML.',
            { invalidRepresentation: true },
          );
        }
        let data: unknown = body;
        if (!text) {
          if (options?.allowEmpty && body.trim() === '') {
            data = null;
          } else {
            try {
              data = JSON.parse(body);
            } catch {
              throw routeError(
                source,
                family,
                JsonRpcErrorCode.ServiceUnavailable,
                'Upstream returned invalid JSON.',
                { invalidRepresentation: true },
              );
            }
          }
        }
        bounded.throwIfAborted();
        return { data, headers: response.headers };
      });
    } catch (error) {
      throwIfCancelled();
      const timeout = error instanceof Error && error.name === 'TimeoutError';
      const status = error instanceof McpError ? error.data?.status : undefined;
      const retryable =
        timeout ||
        (typeof status === 'number'
          ? retryStatuses.has(status)
          : isTransient(error) &&
            error instanceof McpError &&
            error.data?.invalidRepresentation !== true);
      if (attempt > 0 || !retryable) throw timeout ? timedOut() : error;
      const retryAfter = error instanceof McpError ? error.data?.retryAfter : undefined;
      const waitMs =
        typeof retryAfter === 'number'
          ? Math.min(5_000, retryAfter * 1000)
          : 150 + Math.random() * 200;
      await delay(waitMs, undefined, { signal }).catch((failure: unknown) => {
        throwIfCancelled();
        throw failure;
      });
    }
  }
}

/** Read a fixed Câmara route. Decoders own validation and projection. */
export function camaraGet(
  ctx: Context,
  path: string,
  query?: ParliamentQuery,
  options?: GetOptions,
) {
  return get('camara', ctx, path, query, options);
}

/** Read a fixed Senado legislative route. */
export function senadoGet(
  ctx: Context,
  path: string,
  query?: ParliamentQuery,
  options?: GetOptions,
) {
  return get('senado', ctx, path, query, options);
}

/** Read a fixed Senado administrative route under the shared Senate budget. */
export function senadoAdminGet(
  ctx: Context,
  path: string,
  query?: ParliamentQuery,
  options?: GetOptions,
) {
  return get('admin', ctx, path, query, options);
}
