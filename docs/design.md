# brazil-parliament-mcp-server design

## MCP surface

| Tool | Action |
|---|---|
| brparl_search_bills | Find bills by number, subject, author, presentation date, or Senate progress. |
| brparl_get_bill | Trace a bill across identifiable chamber stages and their recorded steps. |
| brparl_search_votes | Find votes by period, bill, Câmara body, or senator. |
| brparl_get_vote | Read a vote's positions, tallies, affected bills, and orientations. |
| brparl_search_members | Find deputies and senators by name, party, state, sex, legislature, or current exercise. |
| brparl_get_member | Read a profile, Senate mandates, and optional biography sections. |
| brparl_search_speeches | Read member or Senate plenary speeches, with transcript search in a date window. |
| brparl_search_expenses | Read quota expenses and totals by type and supplier. |
| brparl_list_reference | Look up identifiers, coverage, and reference codes. |

All nine tools declare readOnlyHint and idempotentHint true, and openWorldHint true for the live source surface. The server publishes its legislative research guide as the MCP resource `skill://brazil-parliament-guide/SKILL.md` and in the plugin, npm package, image and MCPB bundle.

## Audience and sources

Researchers, journalists, civic groups, and analysts can follow Brazilian legislation, examine voting and orientations, identify members and their mandates, read speeches, and check parliamentary-quota spending. Keywords and upstream legislative records are in Portuguese. Return original source wording and credit Câmara dos Deputados and Senado Federal in responses using their records.

| Client | Fixed base | Representation |
|---|---|---|
| Câmara legislative | https://dadosabertos.camara.leg.br/api/v2 | JSON dados/links, x-total-count, legacy errors or problem JSON |
| Senado legislative | https://legis.senado.leg.br/dadosabertos | Modern camelCase JSON, older PascalCase wrappers with singleton/array/null collections |
| Senado administrative | https://adm.senado.gov.br/adm-dadosabertos | Year-wide CEAPS JSON and member summary envelope |

Use the keyless official APIs. The Câmara FAQ permits paid services using its open data. The Senado portal permits lawful use with attribution. [Câmara FAQ](https://dadosabertos.camara.leg.br/faq/faq-home.html) · [Senado policy](https://www12.senado.leg.br/institucional/documentos/politica-de-uso-do-portal-do-senado-federal) · [Senado Dados Abertos](https://www12.senado.leg.br/dados-abertos/sobre)

## Common contract

- Flat strict Zod root objects and described fields. Chamber values are camara, senado, and, on combined tools, both. IDs are positive decimal strings; normalize leading zeros without lossy Number coercion. Câmara vote IDs use item-id/sequence joined by hyphen. Senado vote IDs use session/session-vote codes joined by slash. A Câmara document recorded with year zero uses its exact `camara:<id>` selector. An ordinary bill citation is a sigla, which may contain dots, followed by a space, a positive integer with an optional hyphenated Senado reissue sequence, a slash, and a four-digit year. Normalize case, whitespace, and leading zeros. An empty optional string is omitted.
- Explicit date windows require paired inclusive YYYY-MM-DD calendar days with start ≤ end. Use Brasília time for defaults and calendar arithmetic for month/year ceilings. An in-range date lacking records can be a valid empty result. Validated page offsets are nonnegative safe integers, default 0. Limits are positive safe integers. Apply per-tool caps with a notice giving requested and applied values.
- Search page fields are items, offset, limit, next_offset, total, coverage, and sources. Total and next_offset may be null. Each coverage row carries chamber, status (ok, unavailable, unsupported_filter), nullable total, and applied_scope when relevant. A query with an unsupported filter against a single selected chamber is a validation error. In both mode report that branch unsupported and page over the supported branch. For a temporarily unavailable branch leave global total and continuation null. Preserve any rows whose combined positions are known, and include a chamber-local continuation for the surviving branch when it has more rows. If the first chamber's total is unknown, its failure prevents aligning nonzero offsets into the second chamber. At offset zero the surviving chamber can supply rows with an explicit chamber-local offset basis. For a nonzero offset with unknown alignment, return no misaligned rows and give a chamber-scoped restart at zero. If both failed, throw a typed failure. Caller cancellation aborts the whole call, including both chamber branches and all queued requests.
- Combined offsets concatenate Câmara first and Senado second. Intersect the requested page with chamber totals to calculate local slices. Câmara uses pagina and itens ≤100, the x-total-count header and validated links; if no count is published, count a complete scan or explicitly leave it unknown and continue by chamber. Construct requests locally from validated page numbers. Senado uses a complete scoped array normalized and sorted locally. Link and count disagreement is an upstream consistency error. Never substitute the retained sample length for an upstream total. Offset pages over live data can move as records change.
- Get results carry found, sources, coverage, optional payload, and guidance on a confirmed miss. Optional fields represent unavailable or unpublished values. Keep meaningful nulls such as vote approval. Each nested shape below is an allowlist. Unknown fields never flow through. Declare success enrichment for notice, limit clamp, scope echoes, and partial availability, with the same fields in both response surfaces.
- Validate one output object and render it in structuredContent and content[]. Preserve every field, value, source URL, row, whitespace-sensitive transcript, and continuation. Use CommonMark links and images for link and photo values when lossless. Use a quoted, lossless representation such as a dynamically fenced JSON block for verbatim text and nested data that cannot round-trip through Markdown tables or ordinary quotes. Treat all sourced text as data. Test parity on Unicode, whitespace, embedded fences, nulls, and optional fields.

### Shared implementation contract

`src/services/parliament-client.ts` exports `camaraGet`, `senadoGet` and `senadoAdminGet`. Each takes `(ctx: Context, path: string, query?: Readonly<Record<string, string | number | undefined>>, options?: { signal?: AbortSignal; accept?: 'json' | 'text'; cache?: 'bypass' })` and returns `Promise<{ data: unknown; headers: Headers }>`. Paths start with `/` relative to the fixed base in the source table. Use the framework `Context` from `@cyanheads/mcp-ts-core` and combine any tighter operation signal with `ctx.signal`. Tool/domain decoders validate and project `data` before shared storage. The client classifies HTTP/transport errors at the GET boundary, retaining a safe status for domain-specific verified misses, and passes cancellation through. It owns the upstream request queues.

`src/mcp-server/tools/shared/page.ts` exports `Chamber` (`'camara' | 'senado'`), `Coverage` (`{ chamber: Chamber; status: 'ok' | 'unavailable' | 'unsupported_filter'; total: number | null; applied_scope?: Record<string, string | number | boolean> }`) and `Page<T>` (`{ items: T[]; offset: number; limit: number; next_offset: number | null; total: number | null; coverage: Coverage[]; sources: string[]; offset_basis?: Chamber; continuation?: { chamber: Chamber; offset: number }; notice?: string }`). Export `clampLimit(requested: number | undefined, defaultLimit: number, maxLimit: number): { limit: number; notice?: string }` and `formatResult(data: object): string` for the shared lossless text rendering. Use exact Câmara totals and page links at the domain pagination boundary, and local slicing for complete Senado arrays. Keep the helpers callable without an MCP transport.

## Tools in detail

### brparl_search_bills

Inputs are chamber (default both), type sigla, number, year, keywords, author, author_id, subject, author_state (UF), norm_number, norm_year, in_progress (boolean), start_date/end_date (presentation), limit (default 25, cap 100), and offset.

| Input | Câmara /proposicoes | Senado /processo |
|---|---|---|
| type, number, year | siglaTipo, numero, ano | sigla, numero, ano |
| keywords, author | keywords, autor wrapped in quotation marks | termo, autor |
| author_id | idDeputadoAutor | codigoParlamentarAutor |
| subject | codTema | codAssuntoEspecifico |
| norm_number, norm_year | unsupported | numeroNorma, anoNorma |
| author_state | siglaUfAutor | unsupported |
| in_progress | unsupported | tramitando=S/N |
| start_date/end_date | dataApresentacaoInicio/Fim, max three months | dataInicioApresentacao/Fim, max one year for date-only scope |

The Câmara tramitacaoSenado flag means a bill has moved through the Senate. It cannot classify progress. Câmara keywords are accent-insensitive. Number/year describe the identifier, which can differ from the presentation year. Câmara's unscoped search covers bills presented or moved within the last 30 days. Year, bill number, author name or ID, or presentation bounds lift that window. Member and subject codes require an explicit chamber. Norm filters use the Senado branch and suppress its implicit in-progress filter. An unscoped Senado search defaults to in progress, including when only keywords or author are set. Echo defaults per branch. When presentation limits fail, guide to year with no date bounds, one identifier year per query.

Use Câmara ordenarPor=id, ordem=asc and Senado numeric process ID order. Project BillRow as chamber, id, identifier, type, summary, presented_on?, source_url, plus Senado published_identifier?, identifying_house?, legacy_matter_id?, situation?, situation_date?, in_progress?, objective?, generated_norm?. Preserve CN as the identifying house where published and Senado as the source. Câmara uses siglaTipo/numero/ano, ementa and dataApresentacao where present. Build the canonical Senado identifier from the tuple in list identificacao without a detail call, or use detail sigla/numero/ano when available. Keep the verbatim identificacao in published_identifier when it differs from the canonical identifier, including stage suffixes. Use list ementa and dataApresentacao, and detail conteudo.ementa and documento.dataApresentacao. A generated norm is {label, type?, number?, year?, url?}. Câmara list rows lack situation. Point to brparl_get_bill for status. A confirmed empty result suggests Portuguese keywords, year for older bills, and brparl_list_reference with topic=bill_types. For a Senado reissue number, query by the base number and filter the sequence locally. Câmara does not support reissue numbers.

### brparl_get_bill

Accept an identifier alone or a chamber and ID together. Recognize compact citations such as PL2338/2023, grouped numbers, and Brazilian citation forms including `Projeto de Lei nº 2.338, de 2023`. For Câmara documents published with year zero, return `camara:<id>` and use that exact ID for detail and bill-scoped votes. Distinct year-zero documents can share their type and printed number. history_limit defaults to 10, cap 100 per stage. history_offset defaults 0. Apply the same offset to each stage and give a next_history_offset per stage. include_related defaults to true. Set it to false to omit related_bills and attached_bills, mark both sections not_requested, and skip Câmara /relacionadas while keeping alias resolution and history paging.

1. Resolve the canonical tuple against Câmara /proposicoes?siglaTipo&numero&ano and Senado /processo?sigla&numero&ano in parallel, or fetch the explicit ID first and derive its tuple for the opposite chamber. Verify exact tuple results, deduplicate by ID, and flag distinct equally evidenced candidates as ambiguous_bill. Câmara gets details via /proposicoes/{id}; Senado via /processo/{id}. Preserve a reissue sequence from Senado identificacao when its detail tuple publishes only the base number. If a bare number has several reissues and no exact base record, return ambiguous_bill with the candidates.
2. Use Senado outrosNumeros and identificacaoProcessoInicial as additional cross-chamber evidence. Normalize zero padding, honor the listed identifying house when available, ignore explicitly external numbers, and look up distinct applicable tuples with bounded concurrency. Never route idOutroProcesso to /processo. Preserve the selected input stage. Prefer an explicit other-house link over an inferred shared identifier for the counterpart when they conflict. Reject equal-evidence ties instead of selecting the first response. Related, attached, and principal URLs alone cannot establish a cross-chamber identity.
3. Câmara loads /autores, /relacionadas and /tramitacoes beneath the detail URL. Senado gets authors from documento.autoria, relations from processosRelacionados and steps from autuacoes[].informesLegislativos. Sort newest first by date/time and then sequence or native ID, with source-order tie break. Count complete histories before slicing. Place the known initiating chamber first from siglaCasaIniciadora or objetivo=Iniciadora, then fall back to explicit input chamber or Câmara first with initiation unknown.
4. Flag Câmara status code 926 or a confirmed latest remittance to Senado as last_chamber_step=true. A linked Senado outcome supplies subsequent disposition when published. The recorded Câmara stage remains visible. A confirmed miss is not_found_under_known_numbers with the numbers tried and an explanation that older bills can carry other numbers. An unavailable lookup stays unavailable. When all applicable sources confirm a miss, return found=false with “Call brparl_search_bills with the type, number, and year to find chamber-specific records.” Refer to brparl_search_votes with bill for roll calls.

Each stage extends BillRow with explanation?, keywords?, authors, regime?, appreciation?, deliberation?, full_text_url?, related_bills?, attached_bills?, matched_by, last_chamber_step?, history_total, history_offset, history_limit, next_history_offset, steps, section_coverage. Matched_by carries identifier and basis: input_id, exact_identifier, listed_number, initial_identifier. Project authored and related objects to {id?, name or identifier, role or relation?, source_url?} with party/state if published for authors. Attachments must have an explicit attachment relation. On Câmara stages, `appreciation` carries `statusProposicao.apreciacao`, the regime that identifies which body may decide the bill. On Senado stages, project the published `tipoDeliberacao` to `deliberation` with {label, code?, date?}. Project steps to {id?, sequence?, date, body?, situation?, situation_code?, action?, description?, source_url?}. Câmara sources include ementaDetalhada, keywords, statusProposicao and urlInteiroTeor. Senado sources include documento.indexacao, documento.url, deliberacao and normaGerada. A failed supplementary read leaves its section unavailable and its count unknown.

The Câmara related-list schema provides IDs and descriptions without a relation kind. Carry these in related_bills. A detail uriPropPrincipal, when present, is an explicit attachment to the linked principal, with direction recorded. Publish attachments discoverable only as history narrative with the verbatim step in steps and mark the machine-readable attachment section coverage partial. For Senate steps use data, descricao, id and colegiado, with siglaSituacaoIniciada where provided. For Câmara steps use dataHora, sequencia, siglaOrgao, codSituacao, descricaoSituacao, descricaoTramitacao, despacho and url. Preserve links to the original step descriptions when published.

### brparl_search_votes

Inputs are chamber (default both), start_date/end_date, bill identifier, body (plenary or Câmara body ID), senator_id, limit (default 25, cap 100), and offset. Numeric body filters apply only to Câmara and senator_id only to Senado. Senado coverage is plenary roll calls. Its time-based window is at most one year. Default to Câmara's last 30 days and Senado's last 12 months when no explicit scope supersedes the time default. Echo each scope.

- Câmara uses /votacoes with dataInicio, dataFim, idOrgao (180 for plenary), ordenarPor=dataHoraRegistro and ordem=desc. The documented filter requires dates in the same calendar year. For cross-year requests split into nonoverlapping calendar-year ranges and combine newest ranges first, using per-range totals. For bill queries resolve bill stages and call /proposicoes/{id}/votacoes, then filter the complete association list on additional dates and body. The list can contain procedural votes on related requerimentos. Keep the item voted separate from the associated bill. Use proposicaoObjeto where available, otherwise carry the item ID from the vote ID prefix.
- Senado /votacao takes idProcesso or legacy codigoMateria for a resolved bill, codigoParlamentar for senator, and dataInicio/dataFim where requested. Sort the local array by dataSessao and session/vote IDs descending. For senator mode verify the member row actually records participation, including Votou on a secret roll. Exclude published absence, credited presence without a registered vote, and presiding codes. Secret rolls can show attendance without a choice.

VoteRow allows chamber, id, date, body {id?,sigla?,name?}, description, result, secret?, item_voted?, associated_bill?, upstream_totals?, source_url. Carry the Câmara descricao verbatim and aprovacao as 1, 0 or null. Senado maps descricaoVotacao or published legislative note, resultadoVotacao, votacaoSecreta, and the three published totalVotos fields where available. A confirmed empty bill result says “Symbolic approvals can leave no roll call. Call brparl_get_bill with this identifier to read the recorded outcome.” A general empty result suggests widening dates or looking up a body through brparl_list_reference with topic=committees.

### brparl_get_vote

Require chamber and vote id. Optional party, state, and position (yes, no, abstain, obstruction, present_no_vote, absent, presiding, other) filter the member rows only. Page the filtered rows with offset (default 0) and limit (default 25, cap 513). The response-level next_offset is null at the end of an available roll and omitted when the roll is unavailable. Full-roll counts are independent of filtering and paging.

- Câmara calls /votacoes/{id}, then /votos and /orientacoes beneath it in parallel. Use deputado_ plus tipoVoto for member rows, proposicoesAfetadas for affected bills, and label objetosPossiveis separately if used. Set members_listed=voters_only. With zero rows, explain that Câmara does not record individual votes on symbolic votes. With rows but no tally marker in the description, explain that some symbolic votes show members who asked to register their position. Use the marker solely for that caveat. Preserve raw descriptions without assigning a nominal/symbolic type or parsing numerical tallies. Leave secret absent.
- Senado calls /votacao?codigoSessao, then selects codigoSessaoVotacao exactly. Set members_listed=all_members as roster convention, reporting the true count. Use its votos for rows. For open votes call /plenario/votacao/orientacaoBancada/{start}/{end} with both compact YYYYMMDD dates set to the session date. Join only a unique match on session day and sequencialVotacao. Project orientacoesLideranca and qtdVotosSim/Nao/Abstencao, qtdObstrucoes, quorumInicial/Final. The orientation service's voter rows omit absentees and do not replace the vote roll. A missing match is not_published; a failed request is unavailable. For secret votes return published totals and attendance-only rows. Allow known attendance codes, suppress orientation and position-specific breakdowns, and never surface unknown secret-position codes.

Output VoteRow plus affected_bills, members_listed, members, member_total, filtered_member_total, counted_tallies, published_tallies, orientations, section_coverage. Member rows are {id,name,party?,state?,position_code,position,position_description?}. Published tally groups carry source, yes?, no?, abstain?, obstruction?, quorum_initial?, quorum_final?, preserving nulls. Keep computed and published totals separately even on disagreement. Orientation rows allow {group,group_id?,position_code,date?}, keeping published empty Câmara codes. Map known raw codes case/accent-insensitively. Sim, Não, Abstenção, and Obstrução map directly. Câmara Artigo 17 and Senado Presidente variants are presiding. Senado NCom, AP, LS, LP, LAP, LA, LG and LC map to absent. NA means “Dispositivo não citado” and maps to recognized other. Only confirmed open rolls expose its row or any upstream position_description. P-NRV, MIS, P-OD, REP and MERC map to present_no_vote, which includes credited attendance. Votou is attendance under other. Preserve unknown open codes under other with a notice. Confirmed miss guidance is “Call brparl_search_votes with the chamber, date, or bill to find the vote ID.”

### brparl_search_members

Inputs are chamber (default both), name substring, party sigla, state UF, sex M/F, legislature number, in_office boolean, offset, and limit (default 25, cap 100). in_office=true selects current exercise and rejects an explicit different historical legislature. Otherwise list the selected legislature, defaulting from Brasília-date coverage in the cached legislative calendar; 57 covers 2023-02-01 through 2027-01-31.

Câmara uses /deputados with nome,idLegislatura,siglaPartido,siglaUf,siglaSexo, sorted by id ascending. On a legislature search, merge the complete filtered roster by deputy ID before counting or paging. Preserve the first row and collect distinct matching party abbreviations in source order in `parties`. For current exercise send only the Brasília day bounds and the caller’s demographic filters. Combining dates with idLegislatura returns the entire legislature. Keep the current legislature in the response. Senado uses /senador/lista/atual for exercise and /senador/lista/legislatura/{legislatura} otherwise. Decode ListaParlamentarEmExercicio or ListaParlamentarLegislatura → Parlamentares.Parlamentar. Apply case- and accent-insensitive parliamentary name substring and party/UF/sex filters before paging the complete roster. Prefer the selected mandate's UF when the historic identification block lacks it. When party is from the roster's identification block, explain it can reflect a later party. Deduplicate by member ID with the requested mandate controlling any differences.

Return chamber,id,name,party?,parties?,state?,legislature,status?,photo_url?,email?,source_url. Use institutional email only when present in list data. Publish in_office for the exercise roster; otherwise use supplied status where available. Do not fetch detail per search row. For confirmed zero suggest brparl_list_reference with parties, states or legislatures, or retry with fewer filters.

### brparl_get_member

Require chamber and id. sections is an optional unique array of the table's section names, validated for chamber applicability. Core Câmara GET /deputados/{id} uses nomeCivil, ultimoStatus, dataNascimento and escolaridade. Core Senado GET /senador/{codigo} accepts historic codes and decodes DetalheParlamentar.Parlamentar. Add /mandatos and /historicoAcademico beneath it. Check exercise against /senador/lista/atual. Former members may have incomplete education or status. Current-roster nonmembership confirms only that a senator is outside current exercise.

| Section | Câmara path suffix | Senado path suffix | Row fields |
|---|---|---|---|
| history | /historico | — | legislature, name, party, state, status, date |
| committees | /orgaos (paged, `dataFim` = current Brasília date) | /comissoes | body ID, sigla, name, participation, from, to |
| party_history | /historico, reuse single fetch | /filiacoes | Câmara: sigla, legislature, observed_at. Senado: published party details and from/to dates |
| professions | /profissoes | — | name, code |
| occupations | /ocupacoes | — | title, entity, place, from, to |
| leaves | — | /licencas | code, type, from, to, planned_from, planned_to |
| external_mandates | /mandatosExternos | — | office, constituency, party, from, to |

Allow chamber,id,civil_name,name,birth_date,education,party,state,status,photo_url,email,source_url,mandates?,sections,section_coverage. Education is an array of published descriptors. Senate mandates come from MandatoParlamentar.Parlamentar.Mandatos.Mandato and carry ID, constituency, participation, legislature number/range and exercise intervals. Câmara history remains a distinct section. Its party observations carry `siglaPartido`, the legislature and observation timestamp where published. The Câmara committees query covers past and current memberships through its end date. Include the date in the projection cache key. External mandates carry anoInicio and anoFim as year precision. Project Senado committees, affiliations and leaves from MembroComissaoParlamentar.Parlamentar.MembroComissoes.Comissao, FiliacaoParlamentar.Parlamentar.Filiacoes.Filiacao and LicencaParlamentar.Parlamentar.Licencas.Licenca. Omit member CPF at decode time before handler, cache or logging, as well as personal contacts and addresses. A confirmed miss guides to brparl_search_members.

### brparl_search_speeches

Require chamber and, in Câmara, member_id. Member mode accepts start_date/end_date up to one year and defaults to seven days in Câmara and 30 days in Senado. Without member_id, Senado requires an explicit window ≤ one month. Echo the date window. contains matches literal case/accent-insensitive substrings in summary, index terms or text within the chosen window. include_text defaults false. limit defaults 10, cap 50, with offset.

- Câmara /deputados/{id}/discursos accepts dataInicio, dataFim and page/order parameters. Read dataHoraInicio, faseEvento, tipoDiscurso, sumario, keywords, transcricao, uriEvento and urlTexto. Preserve confirmed plain text verbatim. Detect RTF and base64 RTF by signature and decode explicitly if supported, otherwise label the transcript unavailable.
- Senado /senador/{id}/discursos uses compact YYYYMMDD query dates and DiscursosParlamentar.Parlamentar.Pronunciamentos.Pronunciamento. /plenario/lista/discursos/{start}/{end}?siglaCasa=SF uses compact path dates and DiscursosSessao.Sessoes.Sessao[].Pronunciamentos.Pronunciamento; Sessoes:null is an empty result. Map CodigoPronunciamento, session context, TipoUsoPalavra, TextoResumo/Resumo, DataPronunciamento/Data, Indexacao and UrlTexto/TextoIntegralTxt. Fetch /discurso/texto-integral/{codigoPronunciamento} as plain text after validating the numeric speech ID. For ordinary paging fetch only the selected page's text. For contains, test metadata before fetching text for other candidates.

Sort newest-first with valid stable tie breaks. Allow chamber,date,session?,speech_type?,summary?,index_terms?,speech_id?,speaker?,text_url?,excerpt?,excerpt_cut?,text?,text_status. Session can carry id, number, date, time, type, house, label and source URL. Speaker can carry id, name, party and state. Excerpts are the first 480 code points with an explicit cut boolean. Full-text mode returns all published plain text. A Senate window intersecting the previous two calendar months carries a publication-lag notice even with results. A confirmed zero suggests broader dates or verifying the member with brparl_search_members. A failed transcript is not evidence about whether it contains a term.

Fetch selected text in bounded parallel under the speech deadline. A transcript failure leaves the speech row in the page with an explicit text status. For contains, evaluate candidates in sort order, following upstream pages as needed until the result page is filled plus one further confirmed match or the window is exhausted. Fetch transcripts only when metadata has no match. Leave total null unless the window was exhausted with all predicates known, and report unknown predicate coverage when transcript failures prevent a complete search. When the deadline prevents resolving the page, raise Timeout and suggest narrowing the window. Fetched public text can remain in the normal cache.

### brparl_search_expenses

Require chamber and member_id. Optional four-digit year, accounting month 1–12, supplier_id (company CNPJ in either chamber, individual CPF in Câmara), offset and limit (default 25, cap 100). Normalize formatted/unformatted supplier filters. Never echo a full CPF or use it in a log, error, or persistent/shared cache key.

Câmara reads /deputados/{id}/despesas with ano,mes,cnpjCpfFornecedor and ordenarPor=dataDocumento, ordem=desc, pagina,itens. Without year, echo the last-six-month upstream scope. Fetch all pages of the filtered set and compute totals before slicing. If a nonzero net amount has the opposite sign to gross less disallowed and the same magnitude, flag the possible discrepancy and return `computed_totals` with `basis: gross_minus_disallowed`, `grand_total` and `totals_by_type`. Compute each receipt’s gross less disallowed in exact cents across the full filtered ledger. Preserve the signed amounts because the source also publishes genuine credits. Use the published count and exhaust validated next pages; verify completeness. Filtered requests with a raw CPF bypass the shared list cache. Use a request-local nonexported identifier for grouping full CPFs so masked collisions do not merge distinct suppliers.

Senado loads /api/v1/senadores/despesas_ceaps/{year}, filters by codSenador, accounting month and normalized CNPJ when requested, and sorts by document date descending with native ID tie break. Default year is the current Brasília year. In parallel fetch /api/v1/senadores/{id}/recursos-utilizados?ano={year} and retain only data.cotas.despesas and data.cotas.totalValor as separately labeled, unfiltered published yearly totals. Keep itemized results if that summary fails. Do not project staffing, other benefits or unrelated totals.

Rows allow chamber,date?,year,month,type,supplier,supplier_id?,document_type?,document_number?,amount. Câmara maps nomeFornecedor, cnpjCpfFornecedor, tipoDocumento and numDocumento, and adds gross_amount,disallowed_amount,net_amount,document_url? from valorDocumento,valorGlosa,valorLiquido,urlDocumento. Câmara amount is net. Senado maps fornecedor, cpfCnpj, tipoDocumento, documento and valorReembolsado, with details? from detalhamento. Keep null categories as null. Serialize BRL as decimal strings and aggregate with exact cents. Return grand_total, totals_by_type, totals_by_supplier and optional senado_yearly_totals before pagination, with a label, record count and summed amount per computed group. Supplier groups can include a masked or company identifier. Groups sharing a mask stay distinct when upstream identifiers establish distinct suppliers. Pass 14-digit company CNPJs. Mask any 11-digit CPF to the published Senado mask (first three and last two digits, 999.***.***-99), preserve the same existing mask and omit unrecognized IDs. Exclude URLs that carry an unmasked CPF. A confirmed empty set guides to brparl_search_members for member identification.

### brparl_list_reference

Inputs topic, chamber (default both), offset, limit (default 25, cap 100). Return topic and a standard page of {chamber,code,label,description?,source_url?,details?}. Typed details cover raw code/class, legislature dates, identifying house and coverage facts where applicable. Preserve distinct published labels for reused codes. Sort by stable native code and label.

| Topic | Câmara | Senado |
|---|---|---|
| chambers | Bundled identifier forms, selectivity before 2001, CEAP since 2008, legislatures from 1826 | Bundled identifier forms, historic member codes, observed nominal votes as early as May 2003, speech lag |
| bill_types | /referencias/proposicoes/siglaTipo | /processo/siglas |
| situations | /referencias/proposicoes/codSituacao | /processo/tipos-situacao |
| subjects | /referencias/proposicoes/codTema | /processo/assuntos |
| parties | /partidos (paged) | /senador/partidos |
| committees | /orgaos restricted by the committee types in /referencias/orgaos/codTipoOrgao, plus plenary 180 | /comissao/lista/colegiados |
| legislatures | /legislaturas (paged) | /plenario/lista/legislaturas |
| vote_codes | Bundled Câmara raw code/class glossary | Bundled Senado raw code/class glossary |
| expense_types | /referencias/deputados/tipoDespesa | Distinct tipoDespesa from current cached CEAPS file, labeled with source year |
| states | /referencias/deputados/siglaUF | Same common UF vocabulary, with Câmara provenance |

Senado reference adapters map siglas from {sigla,descricao}, situations from {id,sigla,descricao}, subjects from {id,assuntoGeral,assuntoEspecifico}, parties from ListaPartidos.Partidos.Partido and committees from ListaColegiados.Colegiados.Colegiado. Legislatures come from ListaLegislatura.Legislaturas.Legislatura, including NumeroLegislatura and dates. Normalize singleton and array wrappers at each specified collection. Carry status or lifecycle dates where the source publishes them. Party rows use the abbreviation as code for member and vote filters. Keep the numeric ID in details.raw_code, including when separate historical parties share an abbreviation.

## Reliability and caching

Build request URLs from fixed origins, route templates and allowed parameter names; never forward unknown params or fetch arbitrary source links or redirects. Câmara rejects unexpected parameter names; Senado may ignore them while returning data. Validate required envelopes, default XML-derived collection wrappers only for documented singleton/array/null forms, and project at decode time. Request JSON except Senate plaintext. Ignore Metadados, use nondeprecated routes, and record a route-family signal if a route emits Deprecation. Read and classify safe error data without logging upstream bodies or sensitive query values.

Cache normalized public projections in process-local bounded LRUs, 64 MiB for general data and 64 MiB for CEAPS. Honor explicit no-store. Use the upstream freshness for ordinary reads (typically Câmara 360–1,800 seconds, Senado 120–1,800), 120 seconds where no policy is supplied, 24 hours for reference lists, and 12 hours for CEAPS. Cache the full normalized histories and scoped Senate arrays, and cache text by speech ID. Skip cache storage for entries that exceed capacity. Use lazy expiry with jitter, no round-clock refresh burst. CEAPS conditional revalidation is outside this version. A shared in-flight read must support independent cancellation and stop when its last waiter cancels.

At most four simultaneous requests per Câmara budget and at most four across both Senado origins, with at least 150 ms between Senate starts. Propagate ctx.signal through queue, fetch, and parse. Use an overall 55-second request deadline (300 seconds for speech text work) including queue time, with Câmara attempts ≤15 seconds and Senado attempts ≤20 seconds. Allow one jittered retry for transient GET failures only as budget permits, honoring capped Retry-After on 429. The Câmara header retry-after on 200 has no throttle semantics. Rethrow caller cancellation and validated input errors. Cancellation terminates pending work. Avoid detached work.

| Failure | Contract |
|---|---|
| Invalid selector, range, or unsupported single-chamber filter | ValidationError, name the input to change and tool to retry. |
| Ambiguous or conflicting applicable bill identities | Declare ambiguous_bill as ValidationError. “Call brparl_search_bills and pass a chamber and ID to brparl_get_bill to select the record.” For vote searches include disambiguating candidate identifiers. |
| 429 | RateLimited with retryAfter where published. “Wait for the reported retry interval, then repeat the same call.” |
| Final 408/504 or deadline | Timeout, with retry or narrower scope guidance. |
| Transport/5xx/HTML/wrong envelope | ServiceUnavailable or an integration error as appropriate. Identify source and route family. On a connect timeout explain the government endpoint may be unreachable from the current network. |
| Single-item verified 404 or exact vote absent from a successful session response | found=false with the documented search guidance. |
| Valid dated query with no data | Successful empty rows and zero total on known empty envelopes, for example Câmara dados:[], Senado [], or Sessoes:null. A confirmed route-specific no-publication error can map to empty only after verifying the stable status and reason. Generic 404/4xx/HTML remains classified separately. |

## Workload at advertised maxima

| Tool | Execution |
|---|---|
| Search bills/members | 100 rows require at most two intersecting Câmara data pages at itens=100, plus a count probe if needed, and one Senate array or roster. |
| Get bill | 100 steps per stage from complete and cached histories. Run Câmara sections in one bounded concurrent wave; resolve aliases with bounded parallel calls. Report unavailable identity coverage on exhaustion. |
| Search votes | 100 general rows use at most two intersecting pages per Câmara segment and one Senado array. A Câmara bill-query reads the full associated list following identity resolution; fallback segments preserve ordered range counts. |
| Get vote | Maximum complete member roll uses three Câmara requests or two Senado requests. Project and filter locally. |
| Get member | Request all applicable sections in the same call regardless of section ordering, share Câmara history fetch, and follow committee pages. Use scheduler and label unavailable sections. |
| Search speeches | A cold 50-row Senate page can require one listing and 50 text reads. Budget for 13 waves of four 20-second reads plus the list and start pacing. Return all selected rows, complete published text in full-text mode, and a row-level status for text failures. |
| Search expenses | 100 result rows still require all filtered Câmara pages. Start with count, then schedule the remaining pages up to four at a time. Senado needs one year file and one member summary. |
| Reference | Resolve one topic per chamber and complete its reference projection, plus cached lookups for committee type. Return up to 100 rows. |

## Identity and implementation

Use STDIO or stateless Streamable HTTP on Bun and Node; the framework supplies transport/auth environment handling. No upstream keys or server-specific env vars. No native helper or bulk mirror.

| Surface | Identity |
|---|---|
| npm name, README H1/badges/install snippets, both plugin launch arguments and registry packages[].identifier | @cyanheads/brazil-parliament-mcp-server |
| server.json name and package.json mcpName | io.github.cyanheads/brazil-parliament-mcp-server |
| createApp name/title, Docker, manifest and .mcpb | brazil-parliament-mcp-server |

Use author “Casey Hand <casey@caseyjhand.com> (https://caseyjhand.com)”. Use the package.json description verbatim in long metadata; createApp takes no description and serves the package.json one: “Trace bills, votes, members, speeches, and quota expenses in Brazil’s National Congress via MCP. STDIO or Streamable HTTP.” Preserve the server.json description “Trace bills, votes, members, speeches, and quota expenses in Brazil’s National Congress.” Set createApp usageReporting.endpoint to https://telemetry.cyanheads.com/v1/reports for opt-in reporting and omit websiteUrl.

Server instructions

> Search Brazil’s Câmara dos Deputados and Senado Federal using Portuguese keywords. Pass a bill identifier or chamber and ID from brparl_search_bills to brparl_get_bill for its history. Bills can change numbers between chambers. A symbolic decision may appear only in that history. Pass a chamber and ID from brparl_search_votes to brparl_get_vote for the published roll. Use brparl_search_members to find IDs for profiles, speeches and quota expenses. Recent Senate speeches may publish late. Check coverage and next_offset before treating a page as complete. Use brparl_list_reference for chamber codes and identifiers.

1. **Identity, reference, bills, members.** Wire shared validation, provider decoders, cache, pacing, and errors. Implement reference first, then both bill and both member tools. Verify registration, mixed paging, true history totals, listed-number matching, remittance, historical members and CPF exclusion independently of later domains.
2. **Votes, speeches, expenses.** Reuse normalized identities, reference data, queue and coverage behavior. Verify full and secret rolls, procedural and symbolic votes, orientation date/sequence joins, empty and recent dated requests, whole transcripts on a cold 50-speech page, and complete expense aggregates with supplier masking. Verify full STDIO/HTTP registration and lossless wire parity for all nine tools.

Official contracts · [Câmara OpenAPI](https://dadosabertos.camara.leg.br/api/v2/api-docs) · [Senado legislative OpenAPI](https://legis.senado.leg.br/dadosabertos/v3/api-docs) · [Senado administrative OpenAPI](https://adm.senado.gov.br/adm-dadosabertos/v3/api-docs)
