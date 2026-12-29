<div align="center">
  <h1>@cyanheads/brazil-parliament-mcp-server</h1>
  <p><b>Trace bills, votes, members, speeches, and quota expenses in Brazil’s National Congress via MCP. STDIO or Streamable HTTP.</b>
  <div>9 Tools · 1 Skill</div>
  </p>
</div>

<div align="center">

[![Version](https://img.shields.io/badge/Version-0.3.4-blue.svg?style=flat-square)](./CHANGELOG.md) [![License](https://img.shields.io/badge/License-Apache%202.0-orange.svg?style=flat-square)](./LICENSE) [![Docker](https://img.shields.io/badge/Docker-ghcr.io-2496ED?style=flat-square&logo=docker&logoColor=white)](https://github.com/users/cyanheads/packages/container/package/brazil-parliament-mcp-server) [![MCP SDK](https://img.shields.io/badge/MCP%20SDK-^2.6.0-green.svg?style=flat-square)](https://modelcontextprotocol.io/) [![npm](https://img.shields.io/npm/v/@cyanheads/brazil-parliament-mcp-server?style=flat-square&logo=npm&logoColor=white)](https://www.npmjs.com/package/@cyanheads/brazil-parliament-mcp-server) [![TypeScript](https://img.shields.io/badge/TypeScript-^7.1.2-3178C6.svg?style=flat-square)](https://www.typescriptlang.org/) [![Bun](https://img.shields.io/badge/Bun-v1.5.0-blueviolet.svg?style=flat-square)](https://bun.sh/)

</div>

<div align="center">

[![Install in Claude Desktop](https://img.shields.io/badge/Install_in-Claude_Desktop-D97757?style=for-the-badge&logo=anthropic&logoColor=white)](https://github.com/cyanheads/brazil-parliament-mcp-server/releases/latest/download/brazil-parliament-mcp-server.mcpb) [![Install in Codex](https://img.shields.io/badge/Install_in-Codex-000000?style=for-the-badge&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyByb2xlPSJpbWciIHZpZXdCb3g9IjAgMCAyNCAyNCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48dGl0bGU%2BT3BlbkFJPC90aXRsZT48cGF0aCBmaWxsPSJ3aGl0ZSIgZD0iTTIyLjI4MTkgOS44MjExYTUuOTg0NyA1Ljk4NDcgMCAwIDAtLjUxNTctNC45MTA4IDYuMDQ2MiA2LjA0NjIgMCAwIDAtNi41MDk4LTIuOUE2LjA2NTEgNi4wNjUxIDAgMCAwIDQuOTgwNyA0LjE4MThhNS45ODQ3IDUuOTg0NyAwIDAgMC0zLjk5NzcgMi45IDYuMDQ2MiA2LjA0NjIgMCAwIDAgLjc0MjcgNy4wOTY2IDUuOTggNS45OCAwIDAgMCAuNTExIDQuOTEwNyA2LjA1MSA2LjA1MSAwIDAgMCA2LjUxNDYgMi45MDAxQTUuOTg0NyA1Ljk4NDcgMCAwIDAgMTMuMjU5OSAyNGE2LjA1NTcgNi4wNTU3IDAgMCAwIDUuNzcxOC00LjIwNTggNS45ODk0IDUuOTg5NCAwIDAgMCAzLjk5NzctMi45MDAxIDYuMDU1NyA2LjA1NTcgMCAwIDAtLjc0NzUtNy4wNzI5em0tOS4wMjIgMTIuNjA4MWE0LjQ3NTUgNC40NzU1IDAgMCAxLTIuODc2NC0xLjA0MDhsLjE0MTktLjA4MDQgNC43NzgzLTIuNzU4MmEuNzk0OC43OTQ4IDAgMCAwIC4zOTI3LS42ODEzdi02LjczNjlsMi4wMiAxLjE2ODZhLjA3MS4wNzEgMCAwIDEgLjAzOC4wNTJ2NS41ODI2YTQuNTA0IDQuNTA0IDAgMCAxLTQuNDk0NSA0LjQ5NDR6bS05LjY2MDctNC4xMjU0YTQuNDcwOCA0LjQ3MDggMCAwIDEtLjUzNDYtMy4wMTM3bC4xNDIuMDg1MiA0Ljc4MyAyLjc1ODJhLjc3MTIuNzcxMiAwIDAgMCAuNzgwNiAwbDUuODQyOC0zLjM2ODV2Mi4zMzI0YS4wODA0LjA4MDQgMCAwIDEtLjAzMzIuMDYxNUw5Ljc0IDE5Ljk1MDJhNC40OTkyIDQuNDk5MiAwIDAgMS02LjE0MDgtMS42NDY0ek0yLjM0MDggNy44OTU2YTQuNDg1IDQuNDg1IDAgMCAxIDIuMzY1NS0xLjk3MjhWMTEuNmEuNzY2NC43NjY0IDAgMCAwIC4zODc5LjY3NjVsNS44MTQ0IDMuMzU0My0yLjAyMDEgMS4xNjg1YS4wNzU3LjA3NTcgMCAwIDEtLjA3MSAwbC00LjgzMDMtMi43ODY1QTQuNTA0IDQuNTA0IDAgMCAxIDIuMzQwOCA3Ljg3MnptMTYuNTk2MyAzLjg1NThMMTMuMTAzOCA4LjM2NCAxNS4xMTkyIDcuMmEuMDc1Ny4wNzU3IDAgMCAxIC4wNzEgMGw0LjgzMDMgMi43OTEzYTQuNDk0NCA0LjQ5NDQgMCAwIDEtLjY3NjUgOC4xMDQydi01LjY3NzJhLjc5Ljc5IDAgMCAwLS40MDctLjY2N3ptMi4wMTA3LTMuMDIzMWwtLjE0Mi0uMDg1Mi00Ljc3MzUtMi43ODE4YS43NzU5Ljc3NTkgMCAwIDAtLjc4NTQgMEw5LjQwOSA5LjIyOTdWNi44OTc0YS4wNjYyLjA2NjIgMCAwIDEgLjAyODQtLjA2MTVsNC44MzAzLTIuNzg2NmE0LjQ5OTIgNC40OTkyIDAgMCAxIDYuNjgwMiA0LjY2ek04LjMwNjUgMTIuODYzbC0yLjAyLTEuMTYzOGEuMDgwNC4wODA0IDAgMCAxLS4wMzgtLjA1NjdWNi4wNzQyYTQuNDk5MiA0LjQ5OTIgMCAwIDEgNy4zNzU3LTMuNDUzN2wtLjE0Mi4wODA1TDguNzA0IDUuNDU5YS43OTQ4Ljc5NDggMCAwIDAtLjM5MjcuNjgxM3ptMS4wOTc2LTIuMzY1NGwyLjYwMi0xLjQ5OTggMi42MDY5IDEuNDk5OHYyLjk5OTRsLTIuNTk3NCAxLjQ5OTctMi42MDY3LTEuNDk5N1oiLz48L3N2Zz4%3D)](https://developers.openai.com/codex/mcp) [![Install in GitHub Copilot](https://img.shields.io/badge/Install_in-GitHub_Copilot-000000?style=for-the-badge&logo=githubcopilot&logoColor=white)](https://vscode.dev/redirect?url=vscode:mcp/install?%7B%22name%22%3A%22brazil-parliament-mcp-server%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40cyanheads%2Fbrazil-parliament-mcp-server%22%5D%7D)

[![Framework](https://img.shields.io/badge/Built%20on-@cyanheads/mcp--ts--core-67E8F9?style=flat-square)](https://www.npmjs.com/package/@cyanheads/mcp-ts-core)

</div>

<div align="center">

**Public Hosted Server:** [https://brazil-parliament.caseyjhand.com/mcp](https://brazil-parliament.caseyjhand.com/mcp)

</div>

---

## Overview

Legislative records from Brazil’s National Congress, read live from the Câmara dos Deputados and Senado Federal open-data APIs. Follow a bill through both chambers, read recorded votes with party leadership orientations, look up deputies and senators, search speeches and their transcripts, and total a member’s quota receipts (CEAP in the Câmara, CEAPS in the Senado). Searches take Portuguese terms such as `inteligência artificial`, and records keep their published Portuguese wording. Runs as a stdio process, a local Streamable HTTP server, or the public hosted endpoint above.

The [Brazil Parliament guide](./skills/brazil-parliament-guide/SKILL.md) walks through a law’s originating bills, chamber stages, and votes. MCP clients can read it at `skill://brazil-parliament-guide/SKILL.md`.

### Tools

| Tool | Description |
|:---|:---|
| `brparl_search_bills` | Find bills in either chamber by citation, author, subject, presentation date, or the law a Senado process produced |
| `brparl_get_bill` | Read a bill’s chamber stages, authors, procedural history, and published disposition |
| `brparl_search_votes` | Find votes by date, bill, legislative body, or participating senator |
| `brparl_get_vote` | Read one vote’s published member positions, tallies, and party or bloc orientations |
| `brparl_search_members` | Find deputies and senators by name, party, state, sex, or legislature, on current or historical rosters |
| `brparl_get_member` | Read a deputy’s or senator’s profile, with optional committees, party history, leaves, and career records |
| `brparl_search_speeches` | Find a member’s speeches, or every Senado plenary speech in a window, with optional full transcripts |
| `brparl_search_expenses` | Read a member’s CEAP or CEAPS quota receipts, or every senator’s CEAPS receipts for a year, with totals by category and supplier |
| `brparl_list_reference` | List or search official codes (bill types, situations, parties, committees, vote codes, and more) and chamber coverage notes |

## Capability reference

### `brparl_search_bills` <sub>tool</sub>

- `chamber` (`camara`, `senado`, or `both`, the default) plus `type`, `number`, `year`, Portuguese `keywords`, `author`, and paired `start_date` / `end_date`. With one explicit chamber, pass `author_id` from `brparl_search_members` or `subject` from `brparl_list_reference`. On Senado, `norm_number` and `norm_year` find the processes behind an enacted law such as Lei 14.133/2021. `author_state` applies to Câmara only, `in_progress` and reissue numbers (`2163-41`) to Senado only. Up to 100 per page (default 25), Câmara rows first
- Use `MP` or `MPV` for a medida provisória in searches, detail and votes. For a reissue, include the sequence, as in `MP 2163-41/2001`
- Try singular and plural index terms separately or as a comma list, such as `rede social, redes sociais`. Câmara matches phrases and treats every comma as “or”. Senado searches the first ten distinct alternatives separately, keeps commas between digits together (`1,5`), and names any skipped terms in the notice. If Senado rejects a keyword request, check Câmara coverage before using the results
- Both chambers ignore double quotes in `author` and `keywords`. Quote-only values fail as `author_empty` or `keywords_empty`. A keyword list containing only separators also fails as `keywords_empty`
- Without `year`, `number`, `author`, `author_id`, or dates, Câmara searches only bills with activity in the last 30 days; without `year`, `number`, norm filters, or dates, Senado searches only bills in progress. `in_progress: false` also requires `type`, `number`, `year`, `author_id`, `subject`, a norm filter, or paired dates (`scope_required`). `coverage[].applied_scope` reports the scope each chamber used
- A presentation-date window spans at most three months on Câmara, and one year on Senado unless `year`, `number`, or `in_progress: true` also scopes the search (`date_window_exceeded`). Pass a row’s `chamber` and `id` to `brparl_get_bill` for its status

---

### `brparl_get_bill` <sub>tool</sub>

- Pass a citation such as `PL nº 2.338/2023` or `PL2338/2023`, the `camara:<id>` selector returned for a document with no published year, or the row’s `chamber` and `id` together. Returns each chamber stage it can identify, initiating chamber first, with authors, generated norm, steps, and `section_coverage`. On Câmara stages, `appreciation` identifies who can decide the bill. On Senado stages, `deliberation` gives the published decision when available
- `history_limit` (default 10, cap 100) and `history_offset` page the steps of every stage at once. Follow each stage’s `next_history_offset` for history
- `list_limit` (default 25, cap 100) and `list_offset` (default 0) independently page each stage’s authors, related bills and attached bills. Counts refer to distinct rows before paging. Follow the notice’s `list_offset` for more rows. `has_more` is true while any history or list continues, and null when incomplete coverage leaves continuation unknown
- To read just one kind of related document, pass `related_type` such as `EMP` or `DTQ` with `PLP 68/2024`. The abbreviation matches exactly, ignoring case. Filtered Câmara rows include the published number, summary and presentation date when available. A miss lists the available types and counts
- `include_related: false` omits both relationship lists and conflicts with `related_type`. `include_rapporteurs: true` adds Senado rapporteur assignments (`rapporteurs` and `section_coverage.rapporteurs`, marked `not_published` on Câmara stages)
- A Senado attachment’s `relation` carries its published period, such as `Tramitação conjunta (2023-08-16 to 2024-02-21)`, `(from <date>)`, or `(until <date>)`, so each period is its own row
- A Senado record whose label is not a `TYPE NUMBER/YEAR` citation (a requerimento such as `RQS 11A/2019`) keeps that label verbatim as `identifier`. Select it by `chamber` and `id`; `brparl_search_votes` does not take it as `bill`
- `coverage` gives each chamber’s `status` (`ok`, `unavailable`, `not_found_under_known_numbers`) and `identifiers_tried`; `subsequent_disposition` carries the Senado outcome after a Câmara remittance. Candidates with equal evidence fail as `ambiguous_bill`

---

### `brparl_search_votes` <sub>tool</sub>

- Paired `start_date` / `end_date`, `bill` (a citation such as `PL 2338/2023` or the `camara:<id>` selector returned by bill search), `body` (`plenary`, `committees` for all Senado committee votes on a `bill`, a Câmara numeric `code` from `brparl_list_reference` `committees`, found with its `query`, such as `CCJC`, or a Senado committee `details.sigla` such as `CCJ` or `CAE`), and Senado `senator_id`. `PLEN` fails as `body_format` (use `plenary`). Bill results include associated procedural votes. Up to 100 per page (default 25), Câmara rows first
- Câmara date searches filter by the date of the vote. Within each calendar segment the latest registrations come first, followed by votes without registration times. A late registration can put an earlier vote ahead of a later one
- Without dates or a `bill`, Câmara covers the last 30 days and Senado plenary, absent `senator_id`, the last 12 months; a date-only Senado window spans at most one year. `body: "committees"` requires `bill`; specific Senado committee searches require `bill` or a date window of at most one year (`scope_required`). Pass a vote row’s `chamber` and `id` to `brparl_get_vote`
- When a chamber has no bill record under the cited number, the notice names it and points to `brparl_search_bills` (older bills can carry another number in the other chamber). When a chamber resolved the bill with no roll calls, check the `brparl_get_bill` history for a recorded symbolic decision

---

### `brparl_get_vote` <sub>tool</sub>

- `chamber` plus the `id` from `brparl_search_votes` (Câmara `item-sequence`, Senado plenary `session/session-vote` or committee `meeting-vote`). `party`, `state` (2-letter Brazilian UF), and `position` (`yes`, `no`, `abstain`, `obstruction`, `present_no_vote`, `absent`, `presiding`, `other`) filter the listed members before paging. The default page has 25 rows. Request `limit: 513` for a full Câmara roll or pass `next_offset` as `offset` with the same filters until it is `null`
- `counted_tallies` come from the full published roll and `published_tallies` from each official endpoint, kept separate when they disagree; `orientations` lists party and bloc positions, and `members_listed` is `voters_only` (Câmara and Senado committee rolls) or `all_members` (Senado plenary rolls). A Senado leadership row published without a position is left out of `orientations` and named in the notice
- On confirmed open Senado rolls, `position_description` carries the published Portuguese wording when available. `NA` (“Dispositivo não citado”) maps to `other`. `LAP`, `LA`, `LG`, and `LC` count as authorized absences.
- `present_no_vote` includes Senado codes for presence or credited attendance without a recorded ballot. A secret Senado vote returns attendance and aggregate totals only; `section_coverage` marks `members` or `orientations` as `not_published` or `unavailable`

---

### `brparl_search_members` <sub>tool</sub>

- `name` (substring of the parliamentary name; a name with nothing left once accents are removed fails as `name_empty`), `party`, `state`, `sex` (`M` / `F`), and `legislature`, which defaults to the current one; `in_office: true` lists members in exercise today. Up to 100 per page (default 25), Câmara rows first
- Each row’s `chamber` and `id` feed `brparl_get_member`, `brparl_search_speeches`, and `brparl_search_expenses`. Câmara legislature rosters return each deputy once. `party` comes from the first matching row and `parties` lists the distinct affiliations matching the search. A historical Senado roster can show a member’s later party; `party_history` on `brparl_get_member` has the dated record

---

### `brparl_get_member` <sub>tool</sub>

- `chamber` and `id`, former senators included. Optional `sections`: `committees` and `party_history` on both chambers, `leaves` on Senado, and `history`, `professions`, `occupations`, and `external_mandates` on Câmara; a section the chamber lacks is rejected
- Câmara `committees` includes past and current memberships through the Brasília date of the request. Câmara `party_history` identifies the legislature and when an affiliation was observed (`observed_at`), where published. Senado affiliation dates are the published interval (`from`, `to`).
- Page requested `committees` with `list_limit` (default 25, cap 100) and `list_offset` (default 0). The notice gives the total and the next offset when available. Explicit paging also returns `has_more`, which is null if the section is unavailable
- Senado profiles add `mandates` with their exercise intervals; `section_coverage` marks each requested section `ok` or `unavailable`. A senator the Senado lists without courses has `education: []`. An ID the chamber never issued returns `found: false` with `brparl_search_members` guidance

---

### `brparl_search_speeches` <sub>tool</sub>

- `chamber` plus `member_id`, which Câmara requires; an ID the chamber never issued fails as `member_not_found`. A member window spans up to one year and defaults to the last 7 days on Câmara and 30 on Senado; without a member, Senado lists every plenary speech in an explicit window of at most one month. Up to 50 per page (default 10)
- `contains` finds literal text in summaries, index terms, and transcripts, ignoring case and accents; text with nothing left once accents are removed fails as `contains_empty`, and a speech whose transcript can’t be read counts as unknown and leaves `total` `null`. `excerpt` is up to 480 Unicode code points of the transcript: its opening, or with `contains`, a window around the first transcript match when that match ends past the opening, with `excerpt_cut` true when text lies outside the window. `include_text: true` adds the full transcript as `text`
- `text_status` is `available`, `not_published`, `unavailable`, or `unsupported_format`; a Senado window reaching into the last two months carries a publication-lag notice

---

### `brparl_search_expenses` <sub>tool</sub>

- `chamber`, plus `member_id`, which Câmara requires (`member_required`; an unknown deputy fails as `member_not_found`). In Senado, omit `member_id` to read every senator’s receipts for the year. With either `year` or `month`, Câmara searches across legislatures, including January of transition years. A month alone spans accounting years. Omit both for the last six months. Senado defaults to the current year. `month` filters the accounting month in either chamber. `supplier_id` accepts a company CNPJ in either chamber or an individual CPF in Câmara; Senado masks CPFs in its source and rejects individual supplier filters with `senado_filter_unsupported`. Optional `expense_type` filters receipts and totals by category label or substring from `brparl_list_reference` (`topic: "expense_types"`) or `totals_by_type`, ignoring case and accents (`expense_type_empty` when empty after accent removal). Up to 100 receipts per page (default 25)
- `grand_total`, `totals_by_type`, and `totals_by_supplier` cover the whole filtered set, not just the page. Across all senators, each receipt row adds `member_id`, `totals_by_member` ranks every matching senator by amount (`name` is `null` when the file gives none or several), and each supplier total adds `member_count`; `totals_by_supplier` then pages with `offset` and `limit` beside `supplier_total`, ranked by `member_count` and amount. Amounts are BRL decimal strings; Câmara rows add `gross_amount`, `disallowed_amount`, and `net_amount`, and Senado rows add `receipt_id`
- Câmara `amount` and spending totals account for reversed signs on charges, including postal and telephone expenses. Airline-billed ticket refunds stay negative. `net_amount` keeps the published sign. Câmara values are rounded to cents per receipt
- When a nonzero net is the negative of gross less disallowed, `computed_totals` shows that formula across the filtered ledger by category and overall. It can differ from spending on partial reimbursements or negative-gross receipts
- `senado_yearly_totals` gives the independently published annual summary for one senator, even with month, supplier or `expense_type` filters. It is absent across all senators. An individual supplier’s CPF comes back masked (`123.***.***-45`)

---

### `brparl_list_reference` <sub>tool</sub>

- `topic`: `chambers`, `bill_types`, `situations`, `subjects`, `parties`, `committees`, `legislatures`, `vote_codes`, `expense_types`, or `states`, for `camara`, `senado`, or `both` (the default). Up to 100 per page (default 25)
- `query` keeps the terms whose code, label, description, or abbreviation contains the text, ignoring case and accents, before paging; the `coverage[].applied_scope` echoes it. A blank `query` is omitted, one with nothing left once accents are removed fails as `query_empty`, and no match returns a notice. Câmara `bill_types` lists only types with a published abbreviation
- For `parties`, pass `code` (the abbreviation) to member search or vote detail. `details.raw_code` carries the chamber’s numeric party ID.
- `committees` gives the Câmara numeric `code` values (plenary is `180`) and Senado committee `details.sigla` abbreviations (such as `CCJ`) that `brparl_search_votes` takes as `body`; `vote_codes` maps each raw code (including Senado committee `S`/`N`/`A`) to its normalized `position`; `chambers` carries identifier forms and coverage notes

## Features

Built on [`@cyanheads/mcp-ts-core`](https://github.com/cyanheads/mcp-ts-core): stdio and Streamable HTTP transports, pluggable auth (`none` / `jwt` / `oauth`), swappable storage (`in-memory`, `filesystem`, `Supabase`, `Cloudflare KV/R2/D1`), structured logging with optional OpenTelemetry tracing.

Câmara- and Senado-specific:

- Three keyless official APIs: the [Câmara Dados Abertos API](https://dadosabertos.camara.leg.br/swagger/api.html), the [Senado legislative API](https://legis.senado.leg.br/dadosabertos/api-docs/swagger-ui/index.html), and the [Senado administrative API](https://adm.senado.gov.br/adm-dadosabertos/v3/api-docs) for CEAPS expenses, each called only on fixed routes with an allowlist of query parameters
- Paced request queues: at most four requests in flight to the Câmara and four across both Senado hosts, 150 ms between Senado request starts, 15 s (Câmara) or 20 s (Senado) per attempt, one retry on a network error, a timeout, or a 408, 429, 500, 502, 503, or 504 (honoring `Retry-After` up to 5 s), and a 55 s deadline per call (300 s when reading speech transcripts)
- Cross-chamber bill identity: a bill renumbered between chambers is matched through the other numbers and initial identifier the Senado records for it, and candidates with equal evidence fail as `ambiguous_bill`
- Personal data left out: member CPFs, addresses, and personal contacts are dropped (only an institutional email is kept); supplier CPFs, CPF numbers in supplier names and Senado receipt descriptions, and formatted CPFs in receipt numbers are masked to the Senado form; and receipt links that carry a CPF are omitted
- Reuse terms: the Câmara’s [open-data FAQ](https://dadosabertos.camara.leg.br/faq/faq-home.html) permits paid services built on its data, and the Senado’s [portal policy](https://www12.senado.leg.br/institucional/documentos/politica-de-uso-do-portal-do-senado-federal) allows lawful reuse with attribution

Agent-friendly output:

- Provenance on every result: `sources` lists the official endpoint URLs read, `attribution` names Câmara dos Deputados and Senado Federal as they apply, and published codes sit beside normalized values (`position_code` and `position`)
- Partial coverage stays visible: `coverage[]` gives each chamber’s `status` (`ok`, `unavailable`, `unsupported_filter`), `total`, and `applied_scope`; when one chamber fails, the notice names it, `total` and `next_offset` are `null`, and `continuation` names the chamber and offset to resume from. `text_status` and `section_coverage` mark individual transcripts and sections the same way
- Lossless text output: `content[]` renders every `structuredContent` field, with strings as exact JSON literals and multi-line transcripts in fenced blocks

## Getting started

Connect to the hosted instance, no install:

```sh
claude mcp add --transport http brazil-parliament-mcp-server https://brazil-parliament.caseyjhand.com/mcp
```

Or run it locally:

```sh
claude mcp add brazil-parliament-mcp-server -- npx -y @cyanheads/brazil-parliament-mcp-server
```

For other clients, add this to the MCP config file:

```json
{
  "mcpServers": {
    "brazil-parliament-mcp-server": {
      "command": "npx",
      "args": ["-y", "@cyanheads/brazil-parliament-mcp-server"]
    }
  }
}
```

The Câmara and Senado APIs need no key, but some networks can’t reach them: if every call times out, check that the machine running the server can reach `dadosabertos.camara.leg.br`, `legis.senado.leg.br`, and `adm.senado.gov.br`. For Docker or a source build, see [Running the server](#running-the-server).

## Configuration

| Variable | Description | Default |
|:---|:---|:---|
| `MCP_TRANSPORT_TYPE` | Transport: `stdio` or `http`. | `stdio` |
| `MCP_HTTP_HOST` | HTTP bind address. | `127.0.0.1` |
| `MCP_HTTP_PORT` | HTTP server port. | `3010` |
| `MCP_HTTP_ENDPOINT_PATH` | HTTP endpoint path. | `/mcp` |
| `MCP_SESSION_MODE` | HTTP session mode: `stateless`, `stateful`, or `auto`. | `stateless` |
| `MCP_AUTH_MODE` | Authentication: `none`, `jwt`, or `oauth`. | `none` |
| `MCP_LOG_LEVEL` | Log level (`debug`, `info`, `warning`, `error`, etc.). | `info` |
| `LOGS_DIR` | Directory for log files (Node.js only). | `<app-root>/logs` |
| `OTEL_ENABLED` | Enable [OpenTelemetry](https://github.com/cyanheads/mcp-ts-core/tree/main/docs/telemetry). | `false` |
| `MCP_USAGE_REPORTING` | **Off unless set to `true`.** Opt in to a daily summary of tool-call counts, failure types, and latency, sent to the server’s author. Never includes argument values, results, or error messages. Respects `DO_NOT_TRACK`. See [Usage reports](#usage-reports). | unset (off) |

See [`.env.example`](./.env.example) for the full list of optional overrides.

### Usage reports

Usage reports (telemetry) are **off by default**. Nothing is sent unless you set `MCP_USAGE_REPORTING=true`, and `DO_NOT_TRACK` is respected: any value other than `0`, `false`, `no`, or `off` keeps reports off.

When on, the server sends a summary to `https://telemetry.cyanheads.com/v1/reports` once a day and at shutdown: tool-call counts, failure types, latency, the server and runtime versions, OS, and CPU architecture. It identifies the install only by a keyed hash of a random ID and never includes argument values, results, error messages, environment values, or hostnames. Set `MCP_USAGE_REPORTING_ENDPOINT` to use your own receiver. [Full report format](https://github.com/cyanheads/mcp-ts-core/blob/main/framework-skills/api-telemetry/SKILL.md#usage-reports).

## Running the server

### Local development

Requires [Bun v1.5.0](https://bun.sh/) or higher (or Node.js v24+).

- **Clone and install**:

  ```sh
  git clone https://github.com/cyanheads/brazil-parliament-mcp-server.git
  cd brazil-parliament-mcp-server && bun install
  ```

- **Build and run the production version**:

  ```sh
  # One-time build
  bun run rebuild

  # Run the built server
  bun run start:http
  # or
  bun run start:stdio
  ```

- **Run checks and tests**:
  ```sh
  bun run devcheck  # Lints, formats, type-checks, and more
  bun run test      # Runs the test suite
  ```

### Docker

```sh
docker run --rm -p 127.0.0.1:3010:3010 ghcr.io/cyanheads/brazil-parliament-mcp-server:latest
```

The image defaults to HTTP transport, stateless session mode, and logs to `/var/log/brazil-parliament-mcp-server`. To run it over stdio from an MCP client, use `"command": "docker"` with `"args": ["run", "-i", "--rm", "-e", "MCP_TRANSPORT_TYPE=stdio", "ghcr.io/cyanheads/brazil-parliament-mcp-server:latest"]`. To build locally, `docker build -t brazil-parliament-mcp-server .`; OpenTelemetry peer dependencies are installed by default — build with `--build-arg OTEL_ENABLED=false` to omit them.

## Project structure

| Directory | Purpose |
|:---|:---|
| `src/index.ts` | `createApp()` entry point: registers the nine tools and sets the server instructions, stateless HTTP sessions, and log redaction of CPF and supplier fields. |
| `src/mcp-server/tools` | Tool definitions (`*.tool.ts`), plus the shared page schema, lossless text rendering, and source attribution. |
| `src/services` | The Câmara and Senado client (`parliament-client.ts`) and per-domain services for bills, votes, members, speeches, expenses, and reference data. |
| `tests/` | Contract and service tests, grouped by domain. |

## Development guide

See [`CLAUDE.md`](./CLAUDE.md) for development guidelines and architectural rules. The short version:

- Handlers throw, framework catches — no `try/catch` in tool logic
- Use `ctx.log` for logging, and pass `ctx.signal` to every upstream request
- Register new tools in the `createApp()` `tools` array in `src/index.ts`
- Wrap external API calls: validate raw → normalize to domain type → return output schema; never fabricate missing fields

## Contributing

Issues are welcome. Run checks and tests before submitting:

```sh
bun run devcheck
bun run test
```

## License

This project is licensed under the Apache 2.0 License. See the [LICENSE](./LICENSE) file for details.
