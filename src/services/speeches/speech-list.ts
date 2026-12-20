/**
 * @fileoverview Decode the three speech list formats into one parliamentary speech record.
 * @module services/speeches/speech-list
 */
import { type Context, z } from '@cyanheads/mcp-ts-core';
import { notFound } from '@cyanheads/mcp-ts-core/errors';
import { isNotFound, senadoGet } from '../parliament-client.js';
import { camaraPage } from '../shared/camara-pages.js';
import {
  camaraBase,
  compareCode,
  decode,
  decodeHtmlEntities,
  id,
  optionalId,
  optionalText,
  senadoBase,
  upstreamShapeError,
  wrapped,
} from '../shared/parliament-wire.js';
import { cachedProjection } from '../shared/projection-cache.js';

const sessionSchema = z.object({
  id: z.string().optional().describe('Native session ID.'),
  number: z.string().optional().describe('Session number.'),
  date: z.string().optional().describe('Session date.'),
  time: z.string().optional().describe('Local opening time.'),
  type: z.string().optional().describe('Session type code.'),
  house: z.string().optional().describe('House of the session.'),
  label: z.string().optional().describe('Session or phase name.'),
  source_url: z.string().optional().describe('Official event link.'),
});
const speakerSchema = z.object({
  id: z.string().optional().describe('Member ID when published.'),
  name: z.string().optional().describe('Name as recorded for this speech.'),
  party: z.string().optional().describe('Party recorded for the speech.'),
  state: z.string().optional().describe('State represented at the time.'),
});
export const speechRow = z.object({
  chamber: z.enum(['camara', 'senado']).describe('Chamber publishing this speech.'),
  date: z.string().describe('Date or local date-time of the speech.'),
  session: sessionSchema.optional().describe('Published session identifiers and meeting details.'),
  speech_type: z.string().optional().describe('Portuguese type of intervention.'),
  summary: z.string().optional().describe('Original parliamentary summary.'),
  index_terms: z.string().optional().describe('Portuguese indexing terms as published.'),
  speech_id: z.string().optional().describe('Senado speech identifier.'),
  speaker: speakerSchema.optional().describe('Published identity of the speaker.'),
  text_url: z.string().optional().describe('Official link to the speech text.'),
  excerpt: z
    .string()
    .optional()
    .describe(
      'Up to 480 Unicode code points of the transcript: the opening, or with contains, a window around the first transcript match that ends past the opening.',
    ),
  excerpt_cut: z
    .boolean()
    .optional()
    .describe('Whether the transcript has text outside the excerpt, before or after it.'),
  text: z.string().optional().describe('Verbatim plain text when include_text is enabled.'),
  text_status: z
    .enum(['available', 'not_published', 'unavailable', 'unsupported_format'])
    .describe('Availability of the transcript.'),
});
export type SpeechRow = z.infer<typeof speechRow>;
export type Speech = Omit<SpeechRow, 'text_status' | 'excerpt' | 'excerpt_cut' | 'text'> & {
  inline?: string | undefined;
};

const session = z.object({
  CodigoSessao: optionalId,
  NumeroSessao: optionalText,
  DataSessao: optionalText,
  HoraInicio: optionalText,
  HoraInicioSessao: optionalText,
  SiglaTipoSessao: optionalText,
  TipoSessao: optionalText,
  SiglaCasa: optionalText,
  SiglaCasaSessao: optionalText,
  DescricaoSessao: optionalText,
});
const pronunciation = z.object({
  CodigoPronunciamento: id,
  DataPronunciamento: optionalText,
  Data: optionalText,
  TipoUsoPalavra: z.object({ Descricao: optionalText }).nullish(),
  TextoResumo: z.string().nullish(),
  Resumo: z.string().nullish(),
  Indexacao: z.string().nullish(),
  UrlTexto: optionalText,
  TextoIntegralTxt: optionalText,
  TextoIntegral: optionalText,
  SiglaPartidoParlamentarNaData: optionalText,
  UfParlamentarNaData: optionalText,
  CodigoParlamentar: optionalId,
  NomeAutor: optionalText,
  Partido: optionalText,
  UF: optionalText,
  SessaoPlenaria: session.nullish(),
});
const speeches = wrapped('Pronunciamento', pronunciation);
// The Senado answers an ID it never issued with a member record that has no identification.
const memberEnvelope = z.object({
  DiscursosParlamentar: z.object({
    Parlamentar: z.object({
      IdentificacaoParlamentar: z
        .object({ CodigoParlamentar: id, NomeParlamentar: optionalText })
        .optional(),
      Pronunciamentos: speeches,
    }),
  }),
});
const periodEnvelope = z.object({
  DiscursosSessao: z.object({
    Sessoes: wrapped('Sessao', session.extend({ Pronunciamentos: speeches })),
  }),
});

function decodeOptionalText(value: string | null | undefined): string | undefined {
  return value == null ? undefined : decodeHtmlEntities(value);
}

function senateSpeech(
  s: z.output<typeof pronunciation>,
  date: string,
  meeting: z.output<typeof session> | null | undefined,
  speaker: Speech['speaker'],
): Speech {
  return {
    chamber: 'senado',
    date,
    session: meeting
      ? {
          id: meeting.CodigoSessao,
          number: meeting.NumeroSessao,
          date: meeting.DataSessao,
          time: meeting.HoraInicio ?? meeting.HoraInicioSessao,
          type: meeting.SiglaTipoSessao ?? meeting.TipoSessao,
          house: meeting.SiglaCasa ?? meeting.SiglaCasaSessao,
          label: meeting.DescricaoSessao,
        }
      : undefined,
    speech_type: s.TipoUsoPalavra?.Descricao,
    summary: decodeOptionalText(s.TextoResumo ?? s.Resumo),
    index_terms: decodeOptionalText(s.Indexacao),
    speech_id: s.CodigoPronunciamento,
    speaker,
    text_url: s.UrlTexto ?? s.TextoIntegralTxt ?? s.TextoIntegral,
  };
}
const deputySpeech = z.object({
  dataHoraInicio: z.string(),
  tipoDiscurso: optionalText,
  sumario: z.string().nullish(),
  keywords: z.string().nullish(),
  transcricao: z.string().nullish(),
  uriEvento: optionalText,
  urlTexto: optionalText,
  faseEvento: z.object({ titulo: optionalText }).nullish(),
});

export async function speechList(
  ctx: Context,
  chamber: 'camara' | 'senado',
  member: string | undefined,
  start: string,
  end: string,
  signal: AbortSignal,
  page: number,
) {
  const compact = (s: string) => s.replaceAll('-', '');
  const path =
    chamber === 'camara'
      ? `/deputados/${member}/discursos`
      : member
        ? `/senador/${member}/discursos`
        : `/plenario/lista/discursos/${compact(start)}/${compact(end)}`;
  const source = (chamber === 'camara' ? camaraBase : senadoBase) + path;
  const resultPage = await cachedProjection<{
    rows: Speech[];
    total: number | null;
    nextPage: number | null;
  }>(JSON.stringify(['speeches', chamber, path, start, end, page]), signal, async (loadSignal) => {
    if (chamber === 'camara') {
      const result = await camaraPage(
        ctx,
        path,
        { dataInicio: start, dataFim: end, ordenarPor: 'dataHoraInicio', ordem: 'DESC' },
        (raw): Speech => {
          const s = decode(deputySpeech, raw, path);
          return {
            chamber,
            date: s.dataHoraInicio,
            speech_type: s.tipoDiscurso,
            summary: decodeOptionalText(s.sumario),
            index_terms: decodeOptionalText(s.keywords),
            text_url: s.urlTexto,
            inline: s.transcricao ?? undefined,
            session:
              s.faseEvento?.titulo || s.uriEvento
                ? { label: s.faseEvento?.titulo, source_url: s.uriEvento }
                : undefined,
            speaker: { id: member },
          };
        },
        { signal: loadSignal, size: 100, page },
      ).catch((error: unknown) => {
        throw isNotFound(error)
          ? notFound(
              `The Câmara has no deputy with ID ${member}.`,
              { reason: 'member_not_found' },
              { cause: error },
            )
          : error;
      });
      return {
        data: { rows: result.items, total: result.total, nextPage: result.nextPage },
        headers: result.headers,
      };
    }
    const query = member
      ? { dataInicio: compact(start), dataFim: compact(end) }
      : { siglaCasa: 'SF' };
    const result = await senadoGet(ctx, path, query, { signal: loadSignal });
    let rows: Speech[];
    if (member) {
      const p = decode(memberEnvelope, result.data, path).DiscursosParlamentar.Parlamentar;
      const person = p.IdentificacaoParlamentar;
      if (!person)
        throw notFound(`The Senado has no senator with ID ${member}.`, {
          reason: 'member_not_found',
        });
      if (person.CodigoParlamentar !== member)
        throw upstreamShapeError('The Senado speech list returned a different member ID.');
      rows = p.Pronunciamentos.map((s) =>
        senateSpeech(s, decode(z.string(), s.DataPronunciamento, path), s.SessaoPlenaria, {
          id: person.CodigoParlamentar,
          name: person.NomeParlamentar,
          party: s.SiglaPartidoParlamentarNaData,
          state: s.UfParlamentarNaData,
        }),
      );
    } else {
      const p = decode(periodEnvelope, result.data, path).DiscursosSessao;
      rows = p.Sessoes.flatMap((meeting) =>
        meeting.Pronunciamentos.map((s) =>
          senateSpeech(s, decode(z.string(), s.Data ?? meeting.DataSessao, path), meeting, {
            id: s.CodigoParlamentar,
            name: s.NomeAutor,
            party: s.Partido,
            state: s.UF,
          }),
        ),
      );
    }
    rows.sort(
      (a, b) => b.date.localeCompare(a.date) || compareCode(b.speech_id ?? '', a.speech_id ?? ''),
    );
    return { data: { rows, total: rows.length, nextPage: null }, headers: result.headers };
  });
  return { ...resultPage, source };
}
