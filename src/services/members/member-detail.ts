/** Read projected member profiles and independently available supplemental sections. */
import { type Context, z } from '@cyanheads/mcp-ts-core';
import { McpError, notFound, validationError } from '@cyanheads/mcp-ts-core/errors';
import { type Chamber, coverageSchema } from '../../mcp-server/tools/shared/page.js';
import { camaraGet, isNotFound, isTransient, senadoGet } from '../parliament-client.js';
import { camaraPages } from '../shared/camara-pages.js';
import {
  brasiliaDay,
  camaraBase,
  collection,
  decode,
  id,
  object,
  optionalId,
  optionalText,
  optionalYear,
  senadoBase,
  text,
  upstreamShapeError,
  wrapped,
} from '../shared/parliament-wire.js';
import { cachedProjection } from '../shared/projection-cache.js';
import {
  deputyListRow,
  institutionalEmail,
  senateMandate,
  senateRoster,
  senatorIdentification,
} from './member-search.js';

const description = (label: string) => text.optional().describe(label);
const from = description('Published start date or year');
const to = description('Published end date or year when known');
const observationLegislature = z
  .int()
  .positive()
  .optional()
  .describe('Legislature of the deputy observation');
const history = z.strictObject({
  legislature: observationLegislature,
  name: description('Parliamentary name at the observation'),
  party: description('Party abbreviation at the observation'),
  state: description('Federative unit at the observation'),
  status: description('Published parliamentary status'),
  date: description('Published date or timestamp of the observation'),
});
const committee = z.strictObject({
  id: text.describe('Identifier of the parliamentary body'),
  sigla: description('Abbreviation of the parliamentary body'),
  name: description('Name of the parliamentary body'),
  participation: description('Published participation or office'),
  from,
  to,
});
const party = z.strictObject({
  id: description('Official party identifier'),
  sigla: description('Party abbreviation'),
  name: description('Published party name'),
  legislature: observationLegislature,
  observed_at: description('Published date or timestamp of the Câmara party observation'),
  from,
  to,
});
const profession = z.strictObject({
  name: description('Published profession name'),
  code: description('Official profession code'),
});
const occupation = z.strictObject({
  title: description('Published position title'),
  entity: description('Employer or institution'),
  place: description('Published location'),
  from,
  to,
});
const leave = z.strictObject({
  code: description('Official leave record identifier'),
  type: description('Published leave classification'),
  from,
  to,
  planned_from: description('Planned start date as published'),
  planned_to: description('Planned end date as published'),
});
const externalMandate = z.strictObject({
  office: description('Published elected office'),
  constituency: description('Published municipality and federative unit'),
  party: description('Election party abbreviation'),
  from,
  to,
});
const sectionSchemas = {
  history: z.array(history.describe('One published deputy status observation')),
  committees: z.array(committee.describe('One parliamentary body membership')),
  party_history: z.array(party.describe('One party observation or affiliation interval')),
  professions: z.array(profession.describe('One published profession')),
  occupations: z.array(occupation.describe('One published occupation')),
  leaves: z.array(leave.describe('One published Senate leave')),
  external_mandates: z.array(externalMandate.describe('One elected office outside the Câmara')),
};
export const memberSections = [
  'history',
  'committees',
  'party_history',
  'professions',
  'occupations',
  'leaves',
  'external_mandates',
] as const;
type Section = (typeof memberSections)[number];
/** The sections each chamber publishes, and the profile subroute each one reads. */
const sectionPaths: Record<Chamber, Partial<Record<Section, string>>> = {
  camara: {
    history: 'historico',
    party_history: 'historico',
    committees: 'orgaos',
    professions: 'profissoes',
    occupations: 'ocupacoes',
    external_mandates: 'mandatosExternos',
  },
  senado: { committees: 'comissoes', party_history: 'filiacoes', leaves: 'licencas' },
};
const termSchema = z.strictObject({
  legislature: z.int().positive().describe('Legislature number'),
  from,
  to,
});
const exercisesSchema = z.strictObject({
  id: text.describe('Exercise interval identifier'),
  from,
  to,
});
const mandateSchema = z.strictObject({
  id: text.describe('Senate mandate identifier'),
  constituency: description('Federative unit represented by the mandate'),
  participation: description('Published type of participation'),
  legislatures: z
    .array(termSchema.describe('One legislature covered by a Senate mandate'))
    .describe('First and second legislatures covered by the mandate'),
  exercises: z
    .array(exercisesSchema.describe('One interval of parliamentary exercise'))
    .describe('Published dates of exercise in this mandate'),
});
const sectionCoverageSchema = z.strictObject({
  section: z
    .enum([...memberSections, 'mandates', 'education', 'exercise'])
    .describe('Source section or supplemental profile lookup'),
  status: z
    .enum(['ok', 'unavailable'])
    .describe('Whether the source returned the requested section'),
});
const sectionsSchema = z.strictObject({
  history: sectionSchemas.history.optional().describe('Published deputy status observations'),
  committees: sectionSchemas.committees
    .optional()
    .describe('Page of distinct parliamentary body memberships in source order'),
  party_history: sectionSchemas.party_history
    .optional()
    .describe('Published party observations or affiliation intervals'),
  professions: sectionSchemas.professions.optional().describe('Published deputy professions'),
  occupations: sectionSchemas.occupations.optional().describe('Published deputy occupations'),
  leaves: sectionSchemas.leaves.optional().describe('Published Senate leaves'),
  external_mandates: sectionSchemas.external_mandates
    .optional()
    .describe('Published elected offices outside the Câmara'),
});
const memberProfileSchema = z.strictObject({
  chamber: z.enum(['camara', 'senado']).describe('Chamber that issued the ID'),
  id: text.describe('Chamber-specific member identifier'),
  civil_name: description('Published full civil name'),
  name: text.describe('Published parliamentary name'),
  birth_date: description('Published birth date'),
  education: z.array(text).optional().describe('Published education descriptors'),
  party: description('Published party abbreviation'),
  state: description('Published federative unit'),
  status: description('Published deputy status or presence in the Senate exercise roster'),
  photo_url: text.optional().describe('Official member photograph URL'),
  email: description('Published institutional email address'),
  source_url: text.describe('Official member profile URL'),
  mandates: z
    .array(mandateSchema.describe('One official Senate mandate'))
    .optional()
    .describe('Published Senate mandates'),
  sections: sectionsSchema.describe('Requested sections whose sources responded'),
  section_coverage: z
    .array(sectionCoverageSchema.describe('Availability of one profile section'))
    .describe('Availability of selected sections and supplemental profile sources'),
});
export const memberResultSchema = z.strictObject({
  found: z.boolean().describe('Whether the chamber published a profile for this ID'),
  sources: z.array(text).describe('Official endpoint URLs consulted'),
  coverage: z
    .array(coverageSchema.describe('Availability for one parliamentary chamber'))
    .describe('Availability of the selected chamber profile'),
  member: memberProfileSchema
    .optional()
    .describe('Parliamentary profile and selected supplemental records'),
  guidance: description('How to find the correct identifier when the profile is missing'),
});
type Profile = z.infer<typeof memberProfileSchema>;
type Sections = z.infer<typeof sectionsSchema>;
type SectionCoverage = z.infer<typeof sectionCoverageSchema>;

const deputyDetail = object({
  dados: object({
    id,
    nomeCivil: optionalText,
    ultimoStatus: deputyListRow.omit({ id: true }),
    dataNascimento: optionalText,
    escolaridade: optionalText,
  }),
}).transform((envelope) => envelope.dados);
// The Senado answers an ID it never issued with a detail envelope that has no `Parlamentar`.
const senateDetail = object({
  DetalheParlamentar: object({
    Parlamentar: object({
      IdentificacaoParlamentar: senatorIdentification,
      DadosBasicosParlamentar: object({ DataNascimento: optionalText }).nullish(),
    }).optional(),
  }),
}).transform((envelope) => envelope.DetalheParlamentar.Parlamentar);
const deputyHistory = object({
  idLegislatura: optionalId,
  nome: optionalText,
  siglaPartido: optionalText,
  siglaUf: optionalText,
  situacao: optionalText,
  dataHora: optionalText,
  data: optionalText,
});

function senateSection<T extends z.ZodType>(root: string, container: string, key: string, row: T) {
  return object({
    [root]: object({ Parlamentar: object({ [container]: wrapped(key, row) }) }),
  }).transform((body) => body[root]?.Parlamentar[container] ?? []);
}

const committeeRows = senateSection(
  'MembroComissaoParlamentar',
  'MembroComissoes',
  'Comissao',
  object({
    IdentificacaoComissao: object({
      CodigoComissao: id,
      SiglaComissao: optionalText,
      NomeComissao: optionalText,
    }),
    DescricaoParticipacao: optionalText,
    DataInicio: optionalText,
    DataFim: optionalText,
  }),
);
const affiliationRows = senateSection(
  'FiliacaoParlamentar',
  'Filiacoes',
  'Filiacao',
  object({
    Partido: object({
      CodigoPartido: optionalId,
      SiglaPartido: optionalText,
      NomePartido: optionalText,
    }),
    DataFiliacao: optionalText,
    DataDesfiliacao: optionalText,
  }),
);
const leaveRows = senateSection(
  'LicencaParlamentar',
  'Licencas',
  'Licenca',
  object({
    Codigo: optionalId,
    DescricaoTipoAfastamento: optionalText,
    SiglaTipoAfastamento: optionalText,
    DataInicio: optionalText,
    DataFim: optionalText,
    DataInicioPrevista: optionalText,
    DataFimPrevista: optionalText,
  }),
);
const mandateRows = senateSection('MandatoParlamentar', 'Mandatos', 'Mandato', senateMandate);
const academicCourse = object({
  NomeCurso: optionalText,
  GrauInstrucao: optionalText,
  Estabelecimento: optionalText,
});
/** Decode a senator's courses only from a history that names the requested senator. */
function academicRows(memberId: string) {
  const codigo = id.pipe(z.literal(memberId));
  return object({
    HistoricoAcademicoParlamentar: object({
      Parlamentar: z.union([
        object({
          Codigo: codigo,
          HistoricoAcademico: object({ Curso: collection(academicCourse) }).nullable(),
        }),
        // The Senado omits the history entirely for a senator it lists without courses.
        z.strictObject({ Codigo: codigo, Nome: optionalText }),
      ]),
    }),
  }).transform(({ HistoricoAcademicoParlamentar: { Parlamentar } }) =>
    'HistoricoAcademico' in Parlamentar ? (Parlamentar.HistoricoAcademico?.Curso ?? []) : [],
  );
}

function cachedRead<T extends z.ZodType>(
  ctx: Context,
  signal: AbortSignal,
  chamber: Chamber,
  path: string,
  schema: T,
) {
  const read = chamber === 'camara' ? camaraGet : senadoGet;
  return cachedProjection(`${chamber}:member-detail:${path}`, signal, async (loadSignal) => {
    const { data, headers } = await read(ctx, path, undefined, { signal: loadSignal });
    return { data: decode(schema, data, path), headers };
  });
}

function deputyRows<T extends z.ZodType>(ctx: Context, signal: AbortSignal, path: string, row: T) {
  return cachedRead(
    ctx,
    signal,
    'camara',
    path,
    object({ dados: z.array(row) }).transform((body) => body.dados),
  );
}

const deputyCommittee = object({
  idOrgao: id,
  siglaOrgao: optionalText,
  nomeOrgao: optionalText,
  titulo: optionalText,
  dataInicio: optionalText,
  dataFim: optionalText,
});

function distinctMemberships(rows: NonNullable<Sections['committees']>) {
  return [...new Map(rows.map((row) => [JSON.stringify(row), row])).values()];
}

async function deputyCommittees(
  ctx: Context,
  signal: AbortSignal,
  path: string,
  dataFim: string,
): Promise<Sections> {
  const committees = await cachedProjection(
    `camara:member-detail:${path}:${dataFim}`,
    signal,
    async (loadSignal) => {
      const response = await camaraPages(
        ctx,
        path,
        { dataFim },
        (item) => {
          const row = decode(deputyCommittee, item, path);
          return {
            id: row.idOrgao,
            sigla: row.siglaOrgao,
            name: row.nomeOrgao,
            participation: row.titulo,
            from: row.dataInicio,
            to: row.dataFim,
          };
        },
        { signal: loadSignal },
      );
      return { data: distinctMemberships(response.items), headers: response.headers };
    },
  );
  return { committees };
}

function hasPopulatedField(row: Record<string, unknown>): boolean {
  return Object.values(row).some((value) => value !== undefined);
}

async function deputySection(
  ctx: Context,
  signal: AbortSignal,
  path: string,
  section: Section,
): Promise<Sections> {
  switch (section) {
    case 'history':
    case 'party_history': {
      const rows = await deputyRows(ctx, signal, path, deputyHistory);
      if (section === 'party_history')
        return {
          party_history: rows.flatMap((row) => {
            if (!row.siglaPartido) return [];
            return [
              {
                sigla: row.siglaPartido,
                legislature:
                  row.idLegislatura === undefined ? undefined : Number(row.idLegislatura),
                observed_at: row.dataHora ?? row.data,
              },
            ];
          }),
        };
      return {
        history: rows
          .map((row) => ({
            legislature: row.idLegislatura === undefined ? undefined : Number(row.idLegislatura),
            name: row.nome,
            party: row.siglaPartido,
            state: row.siglaUf,
            status: row.situacao,
            date: row.dataHora ?? row.data,
          }))
          .filter(hasPopulatedField),
      };
    }
    case 'professions': {
      const rows = await deputyRows(
        ctx,
        signal,
        path,
        object({ titulo: optionalText, codTipoProfissao: optionalId }),
      );
      return {
        professions: rows
          .map((row) => ({ name: row.titulo, code: row.codTipoProfissao }))
          .filter(hasPopulatedField),
      };
    }
    case 'occupations': {
      const rows = await deputyRows(
        ctx,
        signal,
        path,
        object({
          titulo: optionalText,
          entidade: optionalText,
          entidadeUF: optionalText,
          entidadePais: optionalText,
          anoInicio: optionalYear,
          anoFim: optionalYear,
        }),
      );
      return {
        occupations: rows
          .map((row) => ({
            title: row.titulo,
            entity: row.entidade,
            place: [row.entidadeUF, row.entidadePais].filter(Boolean).join(', ') || undefined,
            from: row.anoInicio,
            to: row.anoFim,
          }))
          .filter(hasPopulatedField),
      };
    }
    case 'external_mandates': {
      const rows = await deputyRows(
        ctx,
        signal,
        path,
        object({
          cargo: optionalText,
          municipio: optionalText,
          siglaUf: optionalText,
          siglaPartidoEleicao: optionalText,
          anoInicio: optionalYear,
          anoFim: optionalYear,
        }),
      );
      return {
        external_mandates: rows
          .map((row) => ({
            office: row.cargo,
            constituency: [row.municipio, row.siglaUf].filter(Boolean).join(', ') || undefined,
            party: row.siglaPartidoEleicao,
            from: row.anoInicio,
            to: row.anoFim,
          }))
          .filter(hasPopulatedField),
      };
    }
    default:
      throw new Error(`Unexpected Câmara member section ${section}.`);
  }
}

async function senatorSection(
  ctx: Context,
  signal: AbortSignal,
  path: string,
  section: Section,
): Promise<Sections> {
  switch (section) {
    case 'committees': {
      const rows = await cachedRead(ctx, signal, 'senado', path, committeeRows);
      return {
        committees: distinctMemberships(
          rows.map((row) => ({
            id: row.IdentificacaoComissao.CodigoComissao,
            sigla: row.IdentificacaoComissao.SiglaComissao,
            name: row.IdentificacaoComissao.NomeComissao,
            participation: row.DescricaoParticipacao,
            from: row.DataInicio,
            to: row.DataFim,
          })),
        ),
      };
    }
    case 'party_history': {
      const rows = await cachedRead(ctx, signal, 'senado', path, affiliationRows);
      return {
        party_history: rows
          .map((row) => ({
            id: row.Partido.CodigoPartido,
            sigla: row.Partido.SiglaPartido,
            name: row.Partido.NomePartido,
            from: row.DataFiliacao,
            to: row.DataDesfiliacao,
          }))
          .filter(hasPopulatedField),
      };
    }
    case 'leaves': {
      const rows = await cachedRead(ctx, signal, 'senado', path, leaveRows);
      return {
        leaves: rows
          .map((row) => ({
            code: row.Codigo,
            type: row.DescricaoTipoAfastamento ?? row.SiglaTipoAfastamento,
            from: row.DataInicio,
            to: row.DataFim,
            planned_from: row.DataInicioPrevista,
            planned_to: row.DataFimPrevista,
          }))
          .filter(hasPopulatedField),
      };
    }
    default:
      throw new Error(`Unexpected Senate member section ${section}.`);
  }
}

async function supplement<T>(
  ctx: Context,
  section: SectionCoverage['section'],
  promise: Promise<T>,
): Promise<{ value?: T; coverage: SectionCoverage }> {
  try {
    return { value: await promise, coverage: { section, status: 'ok' } };
  } catch (error) {
    ctx.signal.throwIfAborted();
    if (!isTransient(error) && !isNotFound(error)) throw error;
    return { coverage: { section, status: 'unavailable' } };
  }
}

/** Read a member's core profile and gather selected, chamber-applicable secondary records. */
export async function getMember(
  ctx: Context,
  signal: AbortSignal,
  chamber: Chamber,
  memberId: string,
  sections: Section[],
): Promise<z.infer<typeof memberResultSchema>> {
  const unsupported = sections.filter((section) => sectionPaths[chamber][section] === undefined);
  if (unsupported.length)
    throw validationError(
      'Remove sections unsupported by the selected chamber and retry brparl_get_member.',
      {
        sections: unsupported,
        reason: 'section_unsupported_for_chamber',
        recovery: {
          hint: `Remove these sections and retry: ${unsupported.join(', ')}.`,
        },
      },
    );
  const basePath = chamber === 'camara' ? `/deputados/${memberId}` : `/senador/${memberId}`;
  const base = chamber === 'camara' ? camaraBase : senadoBase;
  const sourceUrl = base + basePath;
  const sources = new Set([sourceUrl]);
  let core: Omit<Profile, 'chamber' | 'id' | 'source_url' | 'sections' | 'section_coverage'>;
  try {
    if (chamber === 'camara') {
      const deputy = await cachedRead(ctx, signal, chamber, basePath, deputyDetail);
      if (deputy.id !== memberId)
        throw upstreamShapeError('The Câmara profile returned a different member ID.');
      const status = deputy.ultimoStatus;
      core = {
        civil_name: deputy.nomeCivil,
        name: status.nome,
        birth_date: deputy.dataNascimento,
        education: deputy.escolaridade === undefined ? undefined : [deputy.escolaridade],
        party: status.siglaPartido,
        state: status.siglaUf,
        status: status.situacao,
        photo_url: status.urlFoto,
        email: institutionalEmail(chamber, status.email),
      };
    } else {
      const senator = await cachedProjection(
        `${chamber}:member-detail:${basePath}`,
        signal,
        async (loadSignal) => {
          const { data, headers } = await senadoGet(ctx, basePath, undefined, {
            signal: loadSignal,
          });
          const detail = decode(senateDetail, data, basePath);
          // Thrown, never cached, so a later read sees a newly issued ID.
          if (!detail)
            throw notFound(`The Senado has no senator with ID ${memberId}.`, {
              reason: 'member_not_found',
            });
          return { data: detail, headers };
        },
      );
      const person = senator.IdentificacaoParlamentar;
      if (person.CodigoParlamentar !== memberId)
        throw upstreamShapeError('Senado profile returned a different member ID.');
      core = {
        civil_name: person.NomeCompletoParlamentar,
        name: person.NomeParlamentar,
        birth_date: senator.DadosBasicosParlamentar?.DataNascimento,
        party: person.SiglaPartidoParlamentar,
        state: person.UfParlamentar,
        photo_url: person.UrlFotoParlamentar,
        email: institutionalEmail(chamber, person.EmailParlamentar),
      };
    }
  } catch (error) {
    ctx.signal.throwIfAborted();
    if (
      !isNotFound(error) &&
      !(error instanceof McpError && error.data?.reason === 'member_not_found')
    )
      throw error;
    return {
      found: false,
      sources: [...sources],
      coverage: [{ chamber, status: 'ok', total: 0 }],
      guidance:
        'Call brparl_search_members with the chamber, name, and legislature to find the member ID.',
    };
  }

  const profile: Profile = {
    chamber,
    id: memberId,
    source_url: sourceUrl,
    ...core,
    sections: {},
    section_coverage: [],
  };
  const tasks = sections.map((section) => {
    const path = `${basePath}/${sectionPaths[chamber][section]}`;
    if (chamber === 'camara' && section === 'committees') {
      const day = brasiliaDay();
      sources.add(`${base}${path}?dataFim=${day}`);
      return supplement(ctx, section, deputyCommittees(ctx, signal, path, day));
    }
    sources.add(base + path);
    return supplement(
      ctx,
      section,
      (chamber === 'camara' ? deputySection : senatorSection)(ctx, signal, path, section),
    );
  });
  if (chamber === 'senado') {
    const mandatesPath = `${basePath}/mandatos`;
    const academicPath = `${basePath}/historicoAcademico`;
    sources
      .add(base + mandatesPath)
      .add(base + academicPath)
      .add(`${base}/senador/lista/atual`);
    const [mandates, academic, exercise] = await Promise.all([
      supplement(ctx, 'mandates', cachedRead(ctx, signal, chamber, mandatesPath, mandateRows)),
      supplement(
        ctx,
        'education',
        cachedRead(ctx, signal, chamber, academicPath, academicRows(memberId)),
      ),
      supplement(ctx, 'exercise', senateRoster(ctx, signal)),
      Promise.all(tasks),
    ]);
    if (mandates.value)
      profile.mandates = mandates.value.map((row) => ({
        id: row.CodigoMandato,
        constituency: row.UfParlamentar,
        participation: row.DescricaoParticipacao,
        legislatures: [row.PrimeiraLegislaturaDoMandato, row.SegundaLegislaturaDoMandato].flatMap(
          (term) =>
            term
              ? [
                  {
                    legislature: Number(term.NumeroLegislatura),
                    from: term.DataInicio,
                    to: term.DataFim,
                  },
                ]
              : [],
        ),
        exercises: row.Exercicios.map((interval) => ({
          id: interval.CodigoExercicio,
          from: interval.DataInicio,
          to: interval.DataFim,
        })),
      }));
    if (academic.value)
      profile.education = [
        ...new Set(
          academic.value.flatMap((course) =>
            [course.NomeCurso, course.GrauInstrucao, course.Estabelecimento].filter(
              (value): value is string => value !== undefined,
            ),
          ),
        ),
      ];
    if (exercise.value)
      profile.status = exercise.value.some(
        (row) => row.IdentificacaoParlamentar.CodigoParlamentar === memberId,
      )
        ? 'in_office'
        : 'outside_current_exercise';
    profile.section_coverage.push(mandates.coverage, academic.coverage, exercise.coverage);
  }
  for (const section of await Promise.all(tasks)) {
    Object.assign(profile.sections, section.value);
    profile.section_coverage.push(section.coverage);
  }
  return {
    found: true,
    member: profile,
    coverage: [{ chamber, status: 'ok', total: 1 }],
    sources: [...sources],
  };
}
