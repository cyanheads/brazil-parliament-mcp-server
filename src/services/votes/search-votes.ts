/** @fileoverview Vote query scopes, branch availability, and combined offset alignment. */
import type { Context } from '@cyanheads/mcp-ts-core';
import {
  JsonRpcErrorCode,
  McpError,
  serviceUnavailable,
  validationError,
} from '@cyanheads/mcp-ts-core/errors';
import {
  type Chamber,
  type Coverage,
  clampLimit,
  type Page,
} from '../../mcp-server/tools/shared/page.js';
import {
  compareBillIds,
  parseCamaraBillId,
  parseRequestedBillIdentifier,
  positiveId,
} from '../bills/bill-record.js';
import { resolveBill } from '../bills/resolve-bill.js';
import { isTransient, startOperation } from '../parliament-client.js';
import { getReferenceRows } from '../reference/reference-service.js';
import { brasiliaDay, fold, plusMonths } from '../shared/parliament-wire.js';
import { camaraBillVotes, camaraDateVotes } from './camara-vote-search.js';
import { recordedSenateVote, senateCommitteeVotes, senateVotes } from './vote-records.js';
import { committeeSiglaPattern, type VoteRow, voteSources } from './vote-row.js';

interface VoteSearch {
  bill?: string | undefined;
  body?: string | undefined;
  chamber: Chamber | 'both';
  end_date?: string | undefined;
  limit?: number | undefined;
  offset: number;
  senator_id?: string | undefined;
  start_date?: string | undefined;
}

function dateValue(value: string) {
  const day = new Date(`${value}T00:00:00Z`);
  if (
    !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value) ||
    Number.isNaN(day.getTime()) ||
    iso(day) !== value
  ) {
    throw validationError(
      'Pass real YYYY-MM-DD calendar days for start_date and end_date in brparl_search_votes.',
      { reason: 'date_invalid' },
    );
  }
  return day;
}

function iso(day: Date) {
  return day.toISOString().slice(0, 10);
}

function within(date: string, first?: string, last?: string) {
  return (!first || date >= first) && (!last || date <= last);
}

function chamberNames(chambers: readonly Chamber[]) {
  return chambers.map((house) => (house === 'camara' ? 'Câmara' : 'Senado')).join(' and ');
}

/** Search vote records with Câmara first and Senado second in combined pages. */
export async function searchVotes(ctx: Context, input: VoteSearch): Promise<Page<VoteRow>> {
  const { chamber, offset } = input;
  const { limit, notice } = clampLimit(input.limit, 25, 100);
  const start = input.start_date?.trim() || undefined;
  const end = input.end_date?.trim() || undefined;
  const billText = input.bill?.trim();
  const camaraBillId = billText ? parseCamaraBillId(billText) : undefined;
  const billTuple = billText && !camaraBillId ? parseRequestedBillIdentifier(billText) : undefined;
  const bill = camaraBillId ? `camara:${camaraBillId}` : billTuple?.canonical;
  const bodyText = input.body?.trim();
  const bodyLower = bodyText?.toLowerCase();
  const plenary = bodyLower === 'plenary';
  const allCommittees = bodyLower === 'committees';
  const isPlenAlias = bodyLower === 'plen';
  const bodyId = plenary ? '180' : positiveId(bodyText);
  const committeeSigla =
    bodyText &&
    !plenary &&
    !allCommittees &&
    !isPlenAlias &&
    !bodyId &&
    committeeSiglaPattern.test(bodyText)
      ? bodyText.toUpperCase()
      : undefined;
  const committeeSearch = Boolean(committeeSigla || allCommittees);
  const senatorText = input.senator_id?.trim();
  const senator = positiveId(senatorText);
  if (billText && !bill)
    throw validationError('Pass a bill identifier such as PL 2338/2023 to brparl_search_votes.', {
      reason: 'identifier_format',
    });
  if (isPlenAlias)
    throw validationError('Use body=plenary instead of PLEN in brparl_search_votes.', {
      reason: 'body_format',
    });
  if (bodyText && !bodyId && !committeeSigla && !allCommittees)
    throw validationError(
      'Pass body=plenary, committees (Senado bill searches), a positive Câmara numeric code, or a Senado committee abbreviation such as CCJ to brparl_search_votes.',
      { reason: 'body_format' },
    );
  if (chamber === 'camara' && committeeSigla)
    throw validationError(
      'Câmara body filters accept plenary or a positive numeric code; use chamber=senado for a Senado committee abbreviation in brparl_search_votes.',
      { reason: 'body_format' },
    );
  if (camaraBillId && (chamber === 'senado' || senator || committeeSearch))
    throw validationError(
      'Use Câmara scope without senator_id or Senado committee body filters for a camara: bill selector.',
      {
        reason: 'filter_unsupported_for_chamber',
        recovery: {
          hint: 'Use Câmara scope and omit senator_id and Senado committee body filters when passing a camara: bill selector.',
        },
      },
    );
  if (senatorText && !senator)
    throw validationError('Pass a positive Senado senator_id to brparl_search_votes.');
  if (Boolean(start) !== Boolean(end))
    throw validationError('Pass start_date and end_date together to brparl_search_votes.', {
      reason: 'date_pair_required',
    });

  const camaraSupported = chamber !== 'senado' && !senator && !committeeSearch;
  const senadoSupported = chamber !== 'camara' && !camaraBillId && (!bodyId || plenary);
  if (!camaraSupported && !senadoSupported) {
    if (allCommittees) {
      throw validationError(
        'Select Senado for body=committees, and remove incompatible Câmara filters in brparl_search_votes.',
        {
          reason: 'filter_unsupported_for_chamber',
          recovery: {
            hint: 'Use chamber=senado (or chamber=both) with body=committees and bill, and remove Câmara-only filters.',
          },
        },
      );
    }
    throw validationError(
      'Select Câmara for a numeric body or Senado for senator_id, and remove the incompatible filter in brparl_search_votes.',
      { reason: 'filter_unsupported_for_chamber' },
    );
  }
  let first: Date | undefined;
  let last: Date | undefined;
  if (start && end) {
    first = dateValue(start);
    last = dateValue(end);
    if (first > last)
      throw validationError('Use start_date on or before end_date in brparl_search_votes.', {
        reason: 'date_invalid',
      });
  }
  if (senadoSupported && allCommittees && !bill) {
    throw validationError(
      'body=committees requires bill in brparl_search_votes (Senado all-committee vote searches are bill-scoped).',
      {
        reason: 'scope_required',
        recovery: {
          hint: 'Pass bill (such as PLC 38/2017) with body=committees, or pass a specific Senado committee abbreviation such as CCJ with start_date and end_date.',
        },
      },
    );
  }
  if (
    first &&
    last &&
    senadoSupported &&
    !bill &&
    (!senator || committeeSigla) &&
    last > plusMonths(first, 12)
  ) {
    throw validationError(
      'Use a range of at most one calendar year in brparl_search_votes for a date-only Senado search.',
      { reason: 'date_window_exceeded' },
    );
  }
  if (senadoSupported && committeeSigla && !bill && !(start && end)) {
    throw validationError(
      'Senado committee vote searches require bill or both start_date and end_date (at most one calendar year) in brparl_search_votes.',
      { reason: 'scope_required' },
    );
  }

  const today = dateValue(brasiliaDay());
  const monthStart = new Date(today);
  monthStart.setUTCDate(monthStart.getUTCDate() - 29);
  const camaraStart = start ?? (bill ? undefined : iso(monthStart));
  const camaraEnd = end ?? (bill ? undefined : iso(today));
  const senateStart =
    start ?? (bill || senator || committeeSearch ? undefined : iso(plusMonths(today, -12)));
  const senateEnd = end ?? (bill || senator || committeeSearch ? undefined : iso(today));
  const camaraScope = {
    ...(camaraStart && { start_date: camaraStart }),
    ...(camaraEnd && { end_date: camaraEnd }),
    ...(bodyId && { body: bodyId }),
    ...(bill && { bill }),
  };
  const senateScope = {
    body: allCommittees ? 'committees' : (committeeSigla ?? 'plenary'),
    ...(senateStart && { start_date: senateStart }),
    ...(senateEnd && { end_date: senateEnd }),
    ...(senator && { senator_id: senator }),
    ...(bill && { bill }),
  };
  const committeePath =
    senadoSupported && committeeSearch
      ? billTuple
        ? `/votacaoComissao/materia/${encodeURIComponent(billTuple.type)}/${billTuple.number}/${billTuple.year}`
        : committeeSigla
          ? `/votacaoComissao/comissao/${encodeURIComponent(committeeSigla)}`
          : undefined
      : undefined;
  const signal = startOperation(ctx);
  let resolved =
    bill && !committeeSearch
      ? await resolveBill(
          ctx,
          { identifier: bill },
          signal,
          camaraSupported && senadoSupported ? undefined : camaraSupported ? 'camara' : 'senado',
        )
      : undefined;
  const failures: unknown[] = [];
  let senateCommitteeRawCount = 0;
  let senateCommitteeMatchedCount = 0;
  const timedOut = () => signal.aborted && signal.reason?.name === 'TimeoutError';
  function throwIfDeadlineExceeded(error: unknown): never {
    if (timedOut() && !isTransient(error)) {
      throw new McpError(
        JsonRpcErrorCode.Timeout,
        'The vote search exceeded its deadline. Retry brparl_search_votes with narrower dates.',
      );
    }
    throw error;
  }
  async function load<T>(house: Chamber, run: () => Promise<T>): Promise<T | undefined> {
    try {
      if (
        resolved?.coverage.some(
          (entry) => entry.chamber === house && entry.status === 'unavailable',
        )
      ) {
        throw serviceUnavailable(`${house} bill identity is temporarily unavailable.`);
      }
      return await run();
    } catch (error) {
      ctx.signal.throwIfAborted();
      if (!isTransient(error) && !timedOut()) throw error;
      failures.push(error);
      return undefined;
    }
  }
  const [camara, senate] = await Promise.all([
    camaraSupported
      ? load('camara', async () => {
          if (camaraStart && camaraEnd && !bill)
            return camaraDateVotes(ctx, camaraStart, camaraEnd, bodyId, offset, limit, signal);
          const record = resolved?.records.camara?.row;
          if (!record) return { items: [], total: 0 };
          const rows = (await camaraBillVotes(ctx, record, signal)).filter(
            (row) =>
              within(row.date, camaraStart, camaraEnd) &&
              (!bodyId ||
                row.body?.id === bodyId ||
                (bodyId === '180' && row.body?.sigla === 'PLEN')),
          );
          return {
            items: rows.slice(offset, offset + limit).map((row) => ({
              ...row,
              associated_bill: {
                id: record.id,
                identifier: record.identifier,
                source_url: record.source_url,
              },
            })),
            total: rows.length,
          };
        })
      : undefined,
    senadoSupported
      ? load('senado', async () => {
          if (committeeSearch && committeePath) {
            const compact = (day: string) => day.replaceAll('-', '');
            const query = {
              ...(senateStart && { dataInicio: compact(senateStart) }),
              ...(senateEnd && { dataFim: compact(senateEnd) }),
            };
            const targetSigla = committeeSigla ? fold(committeeSigla) : undefined;
            const rows = await senateCommitteeVotes(ctx, committeePath, query, signal);
            senateCommitteeRawCount = rows.length;
            const committeeRows =
              billTuple && targetSigla
                ? // Senado `/votacaoComissao/materia/...` returns all committees, so filter locally.
                  rows.filter(
                    (vote) =>
                      vote.committeeSigla !== undefined &&
                      fold(vote.committeeSigla) === targetSigla,
                  )
                : rows;
            senateCommitteeMatchedCount = committeeRows.length;
            return committeeRows
              .filter(
                (vote) =>
                  within(vote.row.date, senateStart, senateEnd) &&
                  (!senator ||
                    vote.members?.some(({ row }) => row.id === senator && recordedSenateVote(row))),
              )
              .toSorted(
                (a, b) =>
                  b.row.date.localeCompare(a.row.date) ||
                  compareBillIds(b.meeting, a.meeting) ||
                  compareBillIds(b.vote, a.vote),
              )
              .map(({ row }) => row);
          }
          const record = resolved?.records.senado?.row;
          if (bill && !record) return [];
          const legacy = record?.legacy_matter_id;
          const query = { dataInicio: senateStart, dataFim: senateEnd, codigoParlamentar: senator };
          const rows = await senateVotes(
            ctx,
            legacy ? { ...query, codigoMateria: legacy } : { ...query, idProcesso: record?.id },
            signal,
          );
          return rows
            .filter(
              (vote) =>
                within(vote.row.date, senateStart, senateEnd) &&
                (!record ||
                  vote.row.associated_bill?.id === record.id ||
                  (legacy && vote.legacy === legacy)) &&
                (!senator ||
                  vote.members?.some(({ row }) => row.id === senator && recordedSenateVote(row))),
            )
            .toSorted(
              (a, b) =>
                b.row.date.localeCompare(a.row.date) ||
                compareBillIds(b.session, a.session) ||
                compareBillIds(b.vote, a.vote),
            )
            .map(({ row }) => ({
              ...row,
              body: { sigla: 'PLEN', name: 'Plenário do Senado Federal' },
              ...(record && {
                associated_bill: {
                  id: record.id,
                  identifier: record.identifier,
                  source_url: record.source_url,
                },
              }),
            }));
        })
      : undefined,
  ]);
  if (!camara && !senate) throwIfDeadlineExceeded(failures[0]);
  if (committeeSigla && senate && senateCommitteeMatchedCount === 0) {
    let committees: Awaited<ReturnType<typeof getReferenceRows>>;
    try {
      committees = await getReferenceRows(ctx, signal, 'senado', 'committees');
    } catch (error) {
      ctx.signal.throwIfAborted();
      throwIfDeadlineExceeded(error);
    }
    const target = fold(committeeSigla);
    const known = committees.some(
      (row) =>
        row.details?.sigla !== undefined &&
        fold(row.details.sigla) === target &&
        (row.details.category === undefined || fold(row.details.category) !== 'PLENARIO'),
    );
    if (!known) {
      throw validationError(
        `No votes matched and Senado has no active committee with abbreviation ${committeeSigla} in brparl_search_votes.`,
        { reason: 'body_format' },
      );
    }
  }
  if (bill && committeeSearch && senate && senateCommitteeRawCount === 0) {
    try {
      resolved = await resolveBill(ctx, { identifier: bill }, signal, 'senado');
    } catch (error) {
      ctx.signal.throwIfAborted();
      if (
        (error instanceof McpError && error.code === JsonRpcErrorCode.RequestCancelled) ||
        (error instanceof Error && error.name === 'AbortError') ||
        (!(error instanceof McpError) && !timedOut())
      ) {
        throw error;
      }
    }
  }
  const coverage: Coverage[] = [];
  if (chamber !== 'senado')
    coverage.push({
      chamber: 'camara',
      status: camara ? 'ok' : camaraSupported ? 'unavailable' : 'unsupported_filter',
      total: camara?.total ?? null,
      ...(camaraSupported && { applied_scope: camaraScope }),
    });
  if (chamber !== 'camara')
    coverage.push({
      chamber: 'senado',
      status: senate ? 'ok' : senadoSupported ? 'unavailable' : 'unsupported_filter',
      total: senate?.length ?? null,
      ...(senadoSupported && { applied_scope: senateScope }),
    });
  const senateSource = committeePath
    ? `${voteSources.senadoCommittee}${committeePath.replace(/^\/votacaoComissao/, '')}`
    : voteSources.senado;
  const sources = [
    ...new Set([
      ...(resolved?.sources ?? []),
      ...(camaraSupported ? [voteSources.camara] : []),
      ...(senadoSupported ? [senateSource] : []),
    ]),
  ];
  const unknownAlignment = camaraSupported && !camara;
  const senateOffset = Math.max(0, offset - (camara?.total ?? 0));
  const remaining = limit - (camara?.items.length ?? 0);
  const senateItems =
    unknownAlignment && offset > 0
      ? []
      : (senate?.slice(senateOffset, senateOffset + remaining) ?? []);
  const items = [...(camara?.items ?? []), ...senateItems];
  const total = failures.length ? null : (camara?.total ?? 0) + (senate?.length ?? 0);
  const next = offset + items.length;
  let continuation: Page<VoteRow>['continuation'];
  if (failures.length) {
    if (unknownAlignment && senate && offset > 0) continuation = { chamber: 'senado', offset: 0 };
    else if (senate && senateOffset + senateItems.length < senate.length)
      continuation = { chamber: 'senado', offset: senateOffset + senateItems.length };
    else if (camara && next < camara.total) continuation = { chamber: 'camara', offset: next };
  }
  const notices = notice ? [notice] : [];
  const notFoundChambers =
    bill && !camaraBillId
      ? (resolved?.coverage
          .filter((entry) => entry.status === 'not_found_under_known_numbers')
          .map((entry) => entry.chamber) ?? [])
      : [];
  if (notFoundChambers.length) {
    const verb = notFoundChambers.length === 1 ? 'has' : 'have';
    notices.push(
      `${chamberNames(notFoundChambers)} ${verb} no bill record under ${bill}; it may carry another number there. Call brparl_search_bills to find chamber-specific identifiers.`,
    );
  }
  if (total === 0) {
    if (camaraBillId && !resolved?.records.camara) {
      notices.push(
        'Câmara did not return a proposition for this exact ID. Check the identifier in brparl_search_bills.',
      );
    } else if (bill) {
      const resolvedEmptyChambers: Chamber[] = [];
      if (camaraSupported && resolved?.records.camara && camara?.total === 0)
        resolvedEmptyChambers.push('camara');
      if (
        senadoSupported &&
        senate?.length === 0 &&
        (Boolean(resolved?.records.senado) || (committeeSearch && senateCommitteeRawCount > 0))
      )
        resolvedEmptyChambers.push('senado');
      if (resolvedEmptyChambers.length) {
        notices.push(
          notFoundChambers.length
            ? `${chamberNames(resolvedEmptyChambers)} resolved the bill with no roll calls; symbolic approvals can leave no roll call. Call brparl_get_bill with this identifier to read the recorded outcome.`
            : 'Symbolic approvals can leave no roll call. Call brparl_get_bill with this identifier to read the recorded outcome.',
        );
      }
    } else {
      notices.push(
        'Widen the dates or look up a Câmara numeric code (such as CCJC) or Senado details.sigla (such as CCJ) with brparl_list_reference using topic=committees.',
      );
    }
  }
  if (unknownAlignment && offset > 0)
    notices.push(
      'Câmara is unavailable. Restart at offset 0 with chamber=senado to page Senado results.',
    );
  else if (failures.length)
    notices.push(
      `${unknownAlignment ? 'Câmara' : 'Senado'} is temporarily unavailable. Coverage identifies the available results.`,
    );
  return {
    items,
    offset,
    limit,
    next_offset: total !== null && next < total ? next : null,
    total,
    coverage,
    sources,
    ...(unknownAlignment && offset === 0 && { offset_basis: 'senado' }),
    ...(continuation && { continuation }),
    ...(notices.length && { notice: notices.join(' ') }),
  };
}
