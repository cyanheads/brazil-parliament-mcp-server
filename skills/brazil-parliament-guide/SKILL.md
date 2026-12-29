---
name: brazil-parliament-guide
description: Use brparl_* tools to trace Brazilian federal laws back to bills, follow bills across Câmara and Senado, and determine whether a recorded vote decided the bill or a related procedural item.
license: Apache-2.0
metadata:
  author: "cyanheads"
  version: "1.3"
---

## Identifiers

When starting from an enacted federal law, search by the law number and year in the Senado branch of `brparl_search_bills`. A law can match several processes. For Lei 14.133/2021 the matches include the originating PLS 559/2013, the substitute PL 4253/2020, and the veto VET 13/2021. Select the process relevant to the question and carry its returned chamber and ID into `brparl_get_bill`.

When Câmara returns a `camara:<id>` identifier for a document with no recorded year, keep it for both bill detail and bill-scoped votes. Separate Câmara documents can share the same printed type and number.

A Senado record whose label is not a `TYPE NUMBER/YEAR` citation, such as a requerimento labeled `RQS 11A/2019`, keeps that label verbatim as its `identifier`. Select it by chamber and ID, and do not pass the label to `brparl_search_votes` as `bill`.

## Gates

- When bill coverage says `not_found_under_known_numbers`, limit the conclusion to `identifiers_tried`. An older bill may appear under a different citation in the other chamber.
- Before reporting that a vote passed or rejected a bill, check `item_voted` against `associated_bill`. A vote returned under a bill can decide a procedural request instead. If the roll search is empty, check the recorded bill steps for a decision before drawing a conclusion.

## Core chain

Use `brparl_get_bill` to identify the stage relevant to the question. Check `matched_by` when the chamber used a different number. If the stage’s history coverage is `ok`, follow its `next_history_offset` until it is null. If history is unavailable, report the gap. For signatories or related documents, follow the notice’s `list_offset` separately. `has_more` can remain true after the last history step. To identify destaques or amendments on a Câmara bill, use `related_type` with `DTQ` or `EMP` and keep each document’s `camara:<id>` when the year is missing. To find individual votes, search under the bill identifier from the relevant stage and open the vote in `brparl_get_vote` with the returned chamber and vote ID. For names across the entire roll, pass `next_offset` as `offset` with the same filters until it is null. If the member section is unavailable, report that gap. The published and counted tallies already cover their full rolls.
