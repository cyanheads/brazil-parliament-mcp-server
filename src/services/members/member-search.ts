/** Search official parliamentary rosters with chamber-specific scope and ordering. */
import { type Context, z } from '@cyanheads/mcp-ts-core';
import { serviceUnavailable, validationError } from '@cyanheads/mcp-ts-core/errors';
import type { Chamber } from '../../mcp-server/tools/shared/page.js';
import { senadoGet } from '../parliament-client.js';
import { currentLegislature } from '../reference/reference-service.js';
import { camaraPage, camaraPages } from '../shared/camara-pages.js';
import {
  brasiliaDay,
  camaraBase,
  compareCode,
  decode,
  fold,
  id,
  object,
  optionalText,
  optionalUrl,
  senadoBase,
  text,
  wrapped,
} from '../shared/parliament-wire.js';
import { cachedProjection } from '../shared/projection-cache.js';
import type { RosterSlice } from '../shared/roster-page.js';

export const memberRowSchema = z
  .strictObject({
    chamber: z.enum(['camara', 'senado']).describe('Chamber issuing the parliamentary identifier'),
    id: text.describe('Chamber-specific member identifier'),
    name: text.describe('Published parliamentary name'),
    party: text
      .optional()
      .describe(
        'Published party abbreviation, which can reflect a later affiliation in a historic Senate roster',
      ),
    parties: z
      .array(text)
      .optional()
      .describe(
        'Distinct party abbreviations matching the filters on a Câmara legislature roster, in source order',
      ),
    state: text.optional().describe('Published federative unit abbreviation'),
    legislature: z.number().int().positive().describe('Legislature used to scope the roster'),
    status: text.optional().describe('Published status or in_office for current exercise'),
    photo_url: text.optional().describe('Official member photograph URL'),
    email: text.optional().describe('Published institutional email address'),
    source_url: text.describe('Official member source URL'),
  })
  .describe('One projected parliamentary roster entry');
type MemberRow = z.infer<typeof memberRowSchema>;

export const deputyListRow = object({
  id,
  nome: text,
  siglaPartido: optionalText,
  siglaUf: optionalText,
  urlFoto: optionalUrl,
  situacao: optionalText,
  email: optionalText,
});
export const senatorIdentification = object({
  CodigoParlamentar: id,
  NomeParlamentar: text,
  NomeCompletoParlamentar: optionalText,
  SiglaPartidoParlamentar: optionalText,
  UfParlamentar: optionalText,
  SexoParlamentar: optionalText,
  UrlFotoParlamentar: optionalUrl,
  EmailParlamentar: optionalText,
});
export const senateLegislature = object({
  NumeroLegislatura: id,
  DataInicio: optionalText,
  DataFim: optionalText,
});
export const senateMandate = object({
  CodigoMandato: id,
  UfParlamentar: optionalText,
  DescricaoParticipacao: optionalText,
  PrimeiraLegislaturaDoMandato: senateLegislature.nullish(),
  SegundaLegislaturaDoMandato: senateLegislature.nullish(),
  Exercicios: wrapped(
    'Exercicio',
    object({ CodigoExercicio: id, DataInicio: optionalText, DataFim: optionalText }),
  ),
});

function senateRosterSchema(root: 'ListaParlamentarEmExercicio' | 'ListaParlamentarLegislatura') {
  return object({
    [root]: object({
      Parlamentares: wrapped(
        'Parlamentar',
        object({
          IdentificacaoParlamentar: senatorIdentification,
          Mandato: senateMandate.nullish(),
          Mandatos: wrapped('Mandato', senateMandate),
          Situacao: optionalText,
        }),
      ),
    }),
  }).transform((body) => body[root]?.Parlamentares ?? []);
}

/** Load the complete projected current or historical Senate roster. */
export function senateRoster(ctx: Context, signal: AbortSignal, legislature?: number) {
  const path =
    legislature === undefined
      ? '/senador/lista/atual'
      : `/senador/lista/legislatura/${legislature}`;
  const root =
    legislature === undefined ? 'ListaParlamentarEmExercicio' : 'ListaParlamentarLegislatura';
  return cachedProjection(`senado:member-roster:${path}`, signal, async (loadSignal) => {
    const { data, headers } = await senadoGet(ctx, path, undefined, { signal: loadSignal });
    return { data: decode(senateRosterSchema(root), data, path), headers };
  });
}

interface Search {
  in_office: boolean;
  legislature?: number | undefined;
  name?: string | undefined;
  party?: string | undefined;
  sex?: 'M' | 'F' | undefined;
  state?: string | undefined;
}

/** Resolve the exercise flag and legislature scope before loading either branch. */
export async function memberScope(
  input: Search,
  chambers: Chamber[],
  ctx: Context,
  signal: AbortSignal,
) {
  const day = brasiliaDay();
  if (input.legislature !== undefined && !input.in_office)
    return { legislature: input.legislature, day };
  // Both houses share the federal legislature numbering and term dates.
  const current = await Promise.allSettled(
    chambers.map((chamber) => currentLegislature(ctx, signal, chamber, day)),
  );
  const calendar = current.find((result) => result.status === 'fulfilled');
  if (!calendar) {
    const first = current[0];
    if (first?.status === 'rejected') throw first.reason;
    throw new Error('A chamber is required for member scope.');
  }
  ctx.signal.throwIfAborted();
  const legislature = calendar.value;
  if (input.legislature !== undefined && input.legislature !== legislature) {
    throw validationError(
      'in_office=true requires the current legislature. Omit legislature or use the current value.',
      {
        legislature,
        reason: 'legislature_not_current',
        recovery: {
          hint: `Omit legislature, set it to ${legislature}, or set in_office to false for the historical roster.`,
        },
      },
    );
  }
  return { legislature, day };
}

/** Load and project one chamber's scoped roster, before local page slicing. */
export async function searchMemberRows(
  ctx: Context,
  signal: AbortSignal,
  chamber: Chamber,
  input: Search,
  legislature: number,
  day: string,
  offset: number,
  limit: number,
): Promise<MemberRow[] | RosterSlice<MemberRow>> {
  if (chamber === 'camara') {
    const path = '/deputados';
    const query = {
      nome: input.name,
      siglaPartido: input.party,
      siglaUf: input.state,
      siglaSexo: input.sex,
      ordenarPor: 'id',
      ordem: 'asc',
      ...(input.in_office ? { dataInicio: day, dataFim: day } : { idLegislatura: legislature }),
    };
    const key = `camara:member-roster:${JSON.stringify(query)}`;
    const parse = (row: unknown) => decode(deputyListRow, row, path);
    const project = (row: z.infer<typeof deputyListRow>): MemberRow => ({
      chamber,
      id: row.id,
      name: row.nome,
      party: row.siglaPartido,
      state: row.siglaUf,
      legislature,
      status: input.in_office ? 'in_office' : row.situacao,
      photo_url: row.urlFoto,
      email: institutionalEmail(chamber, row.email),
      source_url: `${camaraBase}/deputados/${row.id}`,
    });
    if (!input.in_office) {
      return cachedProjection(key, signal, async (loadSignal) => {
        const { items, headers } = await camaraPages(ctx, path, query, parse, {
          signal: loadSignal,
        });
        const deputies = new Map<string, { row: MemberRow; parties: Set<string> }>();
        for (const item of items) {
          let deputy = deputies.get(item.id);
          if (!deputy) {
            deputy = { row: project(item), parties: new Set() };
            deputies.set(item.id, deputy);
          }
          if (item.siglaPartido) deputy.parties.add(item.siglaPartido);
        }
        const data = [...deputies.values()].map(({ row, parties }) => ({
          ...row,
          parties: [...parties],
        }));
        return { data, headers };
      });
    }
    const size = 100;
    const load = (page: number) =>
      cachedProjection(`${key}:${page}`, signal, async (loadSignal) => {
        const { items, total, nextPage, headers } = await camaraPage(ctx, path, query, parse, {
          page,
          size,
          signal: loadSignal,
        });
        return { data: { items, total, nextPage }, headers };
      });
    const first = await load(1);
    const fromPage = Math.floor(offset / size) + 1;
    const toPage = Math.floor(Math.min(offset + limit - 1, Number.MAX_SAFE_INTEGER) / size) + 1;
    const items: z.infer<typeof deputyListRow>[] = [];
    let total = first.total;
    if (total === null) {
      let current = first;
      let page = 1;
      let scanned = 0;
      for (;;) {
        if (page >= fromPage && page <= toPage) items.push(...current.items);
        scanned += current.items.length;
        if (current.total !== null && total !== null && current.total !== total) {
          throw serviceUnavailable('Câmara returned conflicting member counts across pages.');
        }
        total ??= current.total;
        if (current.nextPage === null) break;
        page = current.nextPage;
        current = await load(page);
      }
      if (total !== null && total !== scanned)
        throw serviceUnavailable('Câmara returned conflicting member counts across pages.');
      total = scanned;
    } else if (offset < total) {
      const lastPage = Math.min(toPage, Math.ceil(total / size));
      for (let page = fromPage; page <= lastPage; page++) {
        const current = page === 1 ? first : await load(page);
        if (current.total !== total)
          throw serviceUnavailable('Câmara returned conflicting member counts across pages.');
        items.push(...current.items);
      }
    }
    const start = offset % size;
    return {
      total,
      items: items.slice(start, start + limit).map(project),
    };
  }

  const roster = await senateRoster(ctx, signal, input.in_office ? undefined : legislature);
  const scoped = new Map<string, { row: MemberRow; rank: number; sex: string | undefined }>();
  for (const entry of roster) {
    signal.throwIfAborted();
    const person = entry.IdentificacaoParlamentar;
    const mandates = entry.Mandato ? [entry.Mandato] : entry.Mandatos;
    const mandate = mandates.find((candidate) =>
      [candidate.PrimeiraLegislaturaDoMandato, candidate.SegundaLegislaturaDoMandato].some(
        (term) =>
          term?.NumeroLegislatura === String(legislature) &&
          (!input.in_office ||
            ((!term.DataInicio || term.DataInicio <= day) &&
              (!term.DataFim || day <= term.DataFim))),
      ),
    );
    const state = person.UfParlamentar ?? mandate?.UfParlamentar;
    const rank = mandate ? 1 : 0;
    const previous = scoped.get(person.CodigoParlamentar);
    if (previous && previous.rank >= rank) continue;
    scoped.set(person.CodigoParlamentar, {
      rank,
      sex: person.SexoParlamentar,
      row: {
        chamber,
        id: person.CodigoParlamentar,
        name: person.NomeParlamentar,
        party: person.SiglaPartidoParlamentar,
        state,
        legislature,
        status: input.in_office ? 'in_office' : entry.Situacao,
        photo_url: person.UrlFotoParlamentar,
        email: institutionalEmail(chamber, person.EmailParlamentar),
        source_url: `${senadoBase}/senador/${person.CodigoParlamentar}`,
      },
    });
  }
  const nameKey = input.name ? fold(input.name) : undefined;
  const partyKey = input.party ? fold(input.party) : undefined;
  const stateKey = input.state ? fold(input.state) : undefined;
  return Array.from(scoped.values())
    .filter(
      ({ row, sex }) =>
        (nameKey === undefined || fold(row.name).includes(nameKey)) &&
        (partyKey === undefined || (row.party && fold(row.party) === partyKey)) &&
        (stateKey === undefined || (row.state && fold(row.state) === stateKey)) &&
        (!input.sex || (sex && fold(sex).startsWith(input.sex))),
    )
    .map(({ row }) => row)
    .sort((a, b) => compareCode(a.id, b.id));
}

/** Keep addresses published on the chamber's institutional email domain only. */
export function institutionalEmail(
  chamber: Chamber,
  email: string | undefined,
): string | undefined {
  if (!email) return undefined;
  const domain = chamber === 'camara' ? 'camara.leg.br' : 'senado.leg.br';
  return email.toLowerCase().endsWith(`@${domain}`) ? email : undefined;
}
