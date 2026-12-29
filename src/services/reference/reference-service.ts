/** Normalize and cache official parliamentary reference vocabularies. */
import { type Context, z } from '@cyanheads/mcp-ts-core';
import type { Chamber } from '../../mcp-server/tools/shared/page.js';
import { ceapsFileUrl, senateExpenseTypes } from '../expenses/ceaps.js';
import { camaraGet, senadoGet } from '../parliament-client.js';
import { camaraPages } from '../shared/camara-pages.js';
import {
  brasiliaDay,
  camaraBase,
  compareCode,
  decode,
  fold,
  id,
  object,
  optionalText,
  senadoBase,
  text,
  upstreamShapeError,
  wrapped,
} from '../shared/parliament-wire.js';
import { cachedProjection, projectionFreshness } from '../shared/projection-cache.js';
import { voteGlossary, votePositions } from './vote-positions.js';

export const referenceTopics = [
  'chambers',
  'bill_types',
  'situations',
  'subjects',
  'parties',
  'committees',
  'legislatures',
  'vote_codes',
  'expense_types',
  'states',
] as const;
type ReferenceTopic = (typeof referenceTopics)[number];

export const referenceRowSchema = z
  .strictObject({
    chamber: z.enum(['camara', 'senado']).describe('Chamber to which this reference applies'),
    code: text.describe('Published identifier or abbreviation'),
    label: text.describe('Published label'),
    description: text.optional().describe('Additional published description'),
    source_url: text.optional().describe('Official source URL'),
    details: z
      .strictObject({
        raw_code: text
          .optional()
          .describe('Raw source code when distinct from the reference identifier'),
        sigla: text.optional().describe('Published abbreviation'),
        position: z
          .enum(votePositions)
          .optional()
          .describe('Normalized class of a published vote code'),
        from: text.optional().describe('Published start or creation date'),
        to: text.optional().describe('Published end or extinction date'),
        election_date: text.optional().describe('Published election date'),
        identifying_house: text.optional().describe('House code supplied by the source'),
        category: text.optional().describe('Published group or classification'),
        status: text.optional().describe('Published lifecycle or disclosure status'),
        year: z.number().int().optional().describe('CEAPS publication year'),
        bill_identifier: text.optional().describe('Bill identifier form'),
        vote_identifier: text.optional().describe('Vote identifier form'),
        member_identifier: text.optional().describe('Member identifier form'),
        coverage: z
          .array(text)
          .optional()
          .describe('Known temporal coverage and source limitations'),
      })
      .optional()
      .describe('Topic-specific source facts'),
  })
  .describe('One official parliamentary reference entry');
type Row = z.infer<typeof referenceRowSchema>;

const camaraReference = object({
  cod: z.union([text, z.number().int()]).transform(String),
  sigla: optionalText,
  nome: optionalText,
  descricao: optionalText,
});
const camaraReferencePaths = {
  bill_types: '/referencias/proposicoes/siglaTipo',
  situations: '/referencias/proposicoes/codSituacao',
  subjects: '/referencias/proposicoes/codTema',
  expense_types: '/referencias/deputados/tipoDespesa',
  states: '/referencias/deputados/siglaUF',
} as const;
const senadoReferencePaths = {
  bill_types: '/processo/siglas',
  situations: '/processo/tipos-situacao',
  subjects: '/processo/assuntos',
  parties: '/senador/partidos',
  committees: '/comissao/lista/colegiados',
  legislatures: '/plenario/lista/legislaturas',
} as const;

const dateFields = { dataInicio: optionalText, dataFim: optionalText };
const senateUpperDates = { DataInicio: optionalText, DataFim: optionalText };
const senateBill = object({ sigla: text, descricao: text, ...dateFields });
const senateSituation = senateBill.extend({ id });
const senateSubject = object({
  id,
  assuntoGeral: text,
  assuntoEspecifico: optionalText,
  ...dateFields,
});
const senateParties = object({
  ListaPartidos: object({
    Partidos: wrapped(
      'Partido',
      object({
        Codigo: id,
        Sigla: text,
        Nome: text,
        DataCriacao: optionalText,
        DataExtincao: optionalText,
      }),
    ),
  }),
}).transform((body) => body.ListaPartidos.Partidos);
const senateCommittees = object({
  ListaColegiados: object({
    Colegiados: wrapped(
      'Colegiado',
      object({
        Codigo: id,
        Sigla: text,
        Nome: text,
        SiglaCasa: optionalText,
        Publica: optionalText,
        CodigoTipoColegiado: optionalText,
        DescricaoTipoColegiado: optionalText,
        ...senateUpperDates,
      }),
    ),
  }),
}).transform((body) => body.ListaColegiados.Colegiados);
const senateLegislatures = object({
  ListaLegislatura: object({
    Legislaturas: wrapped(
      'Legislatura',
      object({ NumeroLegislatura: id, DataInicio: text, DataFim: text, DataEleicao: optionalText }),
    ),
  }),
}).transform((body) => body.ListaLegislatura.Legislaturas);

function senateVocabulary<T extends z.ZodType>(
  ctx: Context,
  signal: AbortSignal,
  topic: keyof typeof senadoReferencePaths,
  schema: T,
  project: (data: z.output<T>) => Omit<Row, 'chamber' | 'source_url'>[],
) {
  const path = senadoReferencePaths[topic];
  return cachedProjection(
    `senado:reference:${path}`,
    signal,
    async (loadSignal) => {
      const response = await senadoGet(ctx, path, undefined, { signal: loadSignal });
      const rows = project(decode(schema, response.data, path)).map(
        (row): Row => ({ chamber: 'senado', source_url: senadoBase + path, ...row }),
      );
      return { data: rows, headers: response.headers };
    },
    { ttlSeconds: 86_400 },
  );
}

async function camaraVocabulary(
  ctx: Context,
  signal: AbortSignal,
  path: string,
  chamber: Chamber,
  abbreviate: boolean,
) {
  const rows = await cachedProjection(
    `camara:reference:${path}`,
    signal,
    async (loadSignal) => {
      const { data, headers } = await camaraGet(ctx, path, undefined, { signal: loadSignal });
      return {
        data: decode(object({ dados: z.array(camaraReference) }), data, path).dados,
        headers,
      };
    },
    { ttlSeconds: 86_400 },
  );
  return rows.flatMap((row): Row[] => {
    const code = abbreviate ? row.sigla : row.cod;
    // Abbreviation vocabularies interleave category headings, which publish no sigla.
    if (code === undefined) return [];
    return [
      {
        chamber,
        code,
        label: row.nome ?? row.descricao ?? row.sigla ?? row.cod,
        description: row.descricao,
        source_url: camaraBase + path,
        details: { raw_code: row.cod, sigla: row.sigla },
      },
    ];
  });
}

function camaraList<T extends z.ZodType>(
  ctx: Context,
  signal: AbortSignal,
  path: string,
  schema: T,
  query: Record<string, string | undefined>,
) {
  return cachedProjection(
    `camara:reference:${path}:${JSON.stringify(query)}`,
    signal,
    async (loadSignal) => {
      const response = await camaraPages(ctx, path, query, (row) => decode(schema, row, path), {
        signal: loadSignal,
      });
      return { data: response.items, headers: response.headers };
    },
    { ttlSeconds: 86_400 },
  );
}

/** The published calendar can end at the current term. Recheck on a new Brasília day. */
function camaraCalendar(ctx: Context, signal: AbortSignal) {
  const day = brasiliaDay();
  const path = '/legislaturas';
  const schema = object({ id, dataInicio: text, dataFim: text });
  return cachedProjection(`camara:reference:${path}:${day}`, signal, async (loadSignal) => {
    const { items, headers } = await camaraPages(
      ctx,
      path,
      {},
      (row) => decode(schema, row, path),
      { signal: loadSignal },
    );
    // If publication lags, retry on demand without caching the gap for a full day.
    const ttl = projectionFreshness(headers);
    if (
      typeof ttl === 'number' &&
      ttl > 120 &&
      !items.some((row) => row.dataInicio <= day && day <= row.dataFim)
    ) {
      headers.set('cache-control', 'max-age=120');
    }
    return { data: items, headers };
  });
}

const chamberFacts: Record<Chamber, Row> = {
  camara: {
    chamber: 'camara',
    code: 'camara',
    label: 'Câmara dos Deputados',
    source_url: camaraBase,
    details: {
      identifying_house: 'CD',
      bill_identifier: 'SIGLA number/year',
      member_identifier: 'Deputy ID',
      vote_identifier: 'item-id-sequence',
      coverage: [
        'Legislatures from 1826',
        'Legislative data before 2001 is selective',
        'CEAP expenses from 2008',
      ],
    },
  },
  senado: {
    chamber: 'senado',
    code: 'senado',
    label: 'Senado Federal',
    source_url: senadoBase,
    details: {
      identifying_house: 'SF',
      bill_identifier: 'SIGLA number/year',
      member_identifier: 'Parliamentary code including historic codes',
      vote_identifier: 'session/session-vote (plenary) or meeting-vote (committee)',
      coverage: [
        'Nominal votes observed as early as May 2003',
        'Speeches may lag publication by two calendar months',
      ],
    },
  },
};

async function camaraReferences(
  ctx: Context,
  signal: AbortSignal,
  topic: ReferenceTopic,
): Promise<Row[]> {
  switch (topic) {
    case 'bill_types':
    case 'situations':
    case 'subjects':
    case 'expense_types':
    case 'states':
      return camaraVocabulary(
        ctx,
        signal,
        camaraReferencePaths[topic],
        'camara',
        topic === 'bill_types' || topic === 'states',
      );
    case 'parties': {
      const parties = await camaraList(
        ctx,
        signal,
        '/partidos',
        object({ id, nome: text, sigla: text }),
        {},
      );
      return parties.map((row) => ({
        chamber: 'camara',
        code: row.sigla,
        label: row.nome,
        source_url: `${camaraBase}/partidos/${row.id}`,
        details: { sigla: row.sigla, raw_code: row.id },
      }));
    }
    case 'committees': {
      const types = await camaraVocabulary(
        ctx,
        signal,
        '/referencias/orgaos/codTipoOrgao',
        'camara',
        false,
      );
      const ids = types
        .filter((row) => fold(row.label).includes('COMISSAO'))
        .map((row) => row.code);
      if (ids.length === 0)
        throw upstreamShapeError(
          'The Câmara committee type vocabulary contains no committee classifications.',
        );
      const bodies = await camaraList(
        ctx,
        signal,
        '/orgaos',
        object({ id, nome: text, sigla: optionalText, tipoOrgao: optionalText }),
        { codTipoOrgao: ids.join(',') },
      );
      return [
        ...bodies
          .filter((body) => body.id !== '180')
          .map(
            (row): Row => ({
              chamber: 'camara',
              code: row.id,
              label: row.nome,
              source_url: `${camaraBase}/orgaos/${row.id}`,
              details: { sigla: row.sigla, category: row.tipoOrgao, identifying_house: 'CD' },
            }),
          ),
        {
          chamber: 'camara',
          code: '180',
          label: 'Plenário',
          source_url: `${camaraBase}/orgaos/180`,
          details: { sigla: 'PLEN', identifying_house: 'CD' },
        },
      ];
    }
    case 'legislatures': {
      const rows = await camaraCalendar(ctx, signal);
      return rows.map((row) => ({
        chamber: 'camara',
        code: row.id,
        label: row.id,
        source_url: `${camaraBase}/legislaturas/${row.id}`,
        details: { from: row.dataInicio, to: row.dataFim },
      }));
    }
    case 'chambers':
    case 'vote_codes':
      return bundled('camara', topic);
  }
}

function bundled(chamber: Chamber, topic: 'chambers' | 'vote_codes'): Row[] {
  if (topic === 'chambers') return [chamberFacts[chamber]];
  return voteGlossary[chamber].map(({ code, position }) => ({
    chamber,
    code,
    label: code,
    details: { raw_code: code, position },
  }));
}

async function senadoReferences(
  ctx: Context,
  signal: AbortSignal,
  topic: ReferenceTopic,
): Promise<Row[]> {
  const chamber = 'senado';
  switch (topic) {
    case 'bill_types':
      return senateVocabulary(ctx, signal, topic, z.array(senateBill), (rows) =>
        rows.map((row) => ({
          code: row.sigla,
          label: row.descricao,
          details: { sigla: row.sigla, from: row.dataInicio, to: row.dataFim },
        })),
      );
    case 'situations':
      return senateVocabulary(ctx, signal, topic, z.array(senateSituation), (rows) =>
        rows.map((row) => ({
          code: row.id,
          label: row.descricao,
          details: { sigla: row.sigla, from: row.dataInicio, to: row.dataFim },
        })),
      );
    case 'subjects':
      return senateVocabulary(ctx, signal, topic, z.array(senateSubject), (rows) =>
        rows.map((row) => ({
          code: row.id,
          label: row.assuntoEspecifico ?? row.assuntoGeral,
          details: { category: row.assuntoGeral, from: row.dataInicio, to: row.dataFim },
        })),
      );
    case 'parties':
      return senateVocabulary(ctx, signal, topic, senateParties, (rows) =>
        rows.map((row) => ({
          code: row.Sigla,
          label: row.Nome,
          details: {
            sigla: row.Sigla,
            raw_code: row.Codigo,
            from: row.DataCriacao,
            to: row.DataExtincao,
          },
        })),
      );
    case 'committees':
      return senateVocabulary(ctx, signal, topic, senateCommittees, (rows) =>
        rows.map((row) => ({
          code: row.Codigo,
          label: row.Nome,
          details: {
            raw_code: row.CodigoTipoColegiado,
            sigla: row.Sigla,
            identifying_house: row.SiglaCasa,
            category: row.DescricaoTipoColegiado,
            status: row.Publica,
            from: row.DataInicio,
            to: row.DataFim,
          },
        })),
      );
    case 'legislatures':
      return senateVocabulary(ctx, signal, topic, senateLegislatures, (rows) =>
        rows.map((row) => ({
          code: row.NumeroLegislatura,
          label: row.NumeroLegislatura,
          details: { from: row.DataInicio, to: row.DataFim, election_date: row.DataEleicao },
        })),
      );
    case 'expense_types': {
      const year = Number(brasiliaDay().slice(0, 4));
      const types = await senateExpenseTypes(ctx, year, signal);
      return types.map((label) => ({
        chamber,
        code: label,
        label,
        source_url: ceapsFileUrl(year),
        details: { year },
      }));
    }
    case 'states':
      return camaraVocabulary(ctx, signal, camaraReferencePaths.states, chamber, true);
    case 'chambers':
    case 'vote_codes':
      return bundled(chamber, topic);
  }
}

/** Load, sort, and retain distinct labels from the selected chamber vocabulary. */
export async function getReferenceRows(
  ctx: Context,
  signal: AbortSignal,
  chamber: Chamber,
  topic: ReferenceTopic,
): Promise<Row[]> {
  const rows = await (chamber === 'camara'
    ? camaraReferences(ctx, signal, topic)
    : senadoReferences(ctx, signal, topic));
  return rows.toSorted(
    (a, b) => compareCode(a.code, b.code) || a.label.localeCompare(b.label, 'pt-BR'),
  );
}

/**
 * Keep rows whose code, label, description, or abbreviation contains `folded` as a contiguous
 * substring. `folded` is a caller query already passed through `fold`; row order is kept.
 */
export function filterReferenceRows(rows: Row[], folded: string): Row[] {
  return rows.filter((row) =>
    [row.code, row.label, row.description, row.details?.sigla].some(
      (field) => field !== undefined && fold(field).includes(folded),
    ),
  );
}

/** Identify the official vocabulary credited even when the selected page is empty. */
export function referenceSource(chamber: Chamber, topic: ReferenceTopic): string {
  if (topic === 'states') return camaraBase + camaraReferencePaths.states;
  if (chamber === 'camara') {
    switch (topic) {
      case 'chambers':
      case 'vote_codes':
        return camaraBase;
      case 'committees':
        return `${camaraBase}/orgaos`;
      case 'legislatures':
        return `${camaraBase}/legislaturas`;
      case 'parties':
        return `${camaraBase}/partidos`;
      default:
        return camaraBase + camaraReferencePaths[topic];
    }
  }
  switch (topic) {
    case 'chambers':
    case 'vote_codes':
      return senadoBase;
    case 'expense_types':
      return ceapsFileUrl(Number(brasiliaDay().slice(0, 4)));
    default:
      return senadoBase + senadoReferencePaths[topic];
  }
}

/** Resolve the current legislature against the selected chamber's published date calendar. */
export async function currentLegislature(
  ctx: Context,
  signal: AbortSignal,
  chamber: Chamber,
  day: string,
): Promise<number> {
  const rows = await getReferenceRows(ctx, signal, chamber, 'legislatures');
  const match = rows.find(
    ({ details }) => details?.from && details.to && details.from <= day && day <= details.to,
  );
  if (!match)
    throw upstreamShapeError(
      'The official legislature calendar does not cover the current Brasília date.',
      { chamber },
    );
  return Number(match.code);
}
