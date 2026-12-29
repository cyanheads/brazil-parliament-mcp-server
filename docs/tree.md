# brazil-parliament-mcp-server - Directory Structure

Generated on: 2026-12-29 04:08:36

```text
brazil-parliament-mcp-server/
├── .claude-plugin/
│   └── plugin.json
├── .codex-plugin/
│   ├── mcp.json
│   └── plugin.json
├── .github/
│   ├── ISSUE_TEMPLATE/
│   │   ├── bug_report.yml
│   │   ├── config.yml
│   │   └── feature_request.yml
│   ├── workflows/
│   │   └── codeql.yml
│   ├── CODE_OF_CONDUCT.md
│   ├── CONTRIBUTING.md
│   ├── FUNDING.yml
│   └── SECURITY.md
├── .vscode/
│   ├── extensions.json
│   └── settings.json
├── changelog/
│   ├── 0.1.x/
│   ├── 0.2.x/
│   ├── 0.3.x/
│   └── template.md
├── docs/
│   └── design.md
├── framework-skills/
│   ├── add-app-tool/
│   │   └── SKILL.md
│   ├── add-prompt/
│   │   └── SKILL.md
│   ├── add-resource/
│   │   └── SKILL.md
│   ├── add-service/
│   │   └── SKILL.md
│   ├── add-skill/
│   │   └── SKILL.md
│   ├── add-test/
│   │   └── SKILL.md
│   ├── add-tool/
│   │   └── SKILL.md
│   ├── api-auth/
│   │   └── SKILL.md
│   ├── api-canvas/
│   │   └── SKILL.md
│   ├── api-config/
│   │   └── SKILL.md
│   ├── api-context/
│   │   └── SKILL.md
│   ├── api-errors/
│   │   └── SKILL.md
│   ├── api-linter/
│   │   └── SKILL.md
│   ├── api-mirror/
│   │   └── SKILL.md
│   ├── api-services/
│   │   ├── references/
│   │   │   ├── graph.md
│   │   │   ├── llm.md
│   │   │   └── speech.md
│   │   └── SKILL.md
│   ├── api-telemetry/
│   │   └── SKILL.md
│   ├── api-testing/
│   │   └── SKILL.md
│   ├── api-utils/
│   │   ├── references/
│   │   │   ├── formatting.md
│   │   │   ├── parsing.md
│   │   │   └── security.md
│   │   └── SKILL.md
│   ├── api-workers/
│   │   └── SKILL.md
│   ├── code-simplifier/
│   │   └── SKILL.md
│   ├── design-mcp-server/
│   │   └── SKILL.md
│   ├── field-test/
│   │   └── SKILL.md
│   ├── git-wrapup/
│   │   └── SKILL.md
│   ├── maintenance/
│   │   └── SKILL.md
│   ├── orchestrations/
│   │   ├── workflows/
│   │   │   ├── field-test-fix.md
│   │   │   ├── fix-wrapup-release.md
│   │   │   ├── greenfield-build.md
│   │   │   └── maintenance-release.md
│   │   └── SKILL.md
│   ├── polish-docs-meta/
│   │   ├── references/
│   │   │   ├── agent-protocol.md
│   │   │   ├── package-meta.md
│   │   │   ├── readme.md
│   │   │   └── server-json.md
│   │   └── SKILL.md
│   ├── release-and-publish/
│   │   └── SKILL.md
│   ├── release-pr-review/
│   │   └── SKILL.md
│   ├── report-issue-framework/
│   │   └── SKILL.md
│   ├── report-issue-local/
│   │   └── SKILL.md
│   ├── security-pass/
│   │   └── SKILL.md
│   ├── setup/
│   │   └── SKILL.md
│   ├── techniques/
│   │   ├── references/
│   │   │   └── outline-on-overflow.md
│   │   └── SKILL.md
│   └── tool-defs-analysis/
│       └── SKILL.md
├── scripts/
│   ├── build-changelog.ts
│   ├── build.ts
│   ├── check-dependency-specifiers.ts
│   ├── check-docs-sync.ts
│   ├── check-framework-antipatterns.ts
│   ├── check-skill-versions.ts
│   ├── check-skills-sync.ts
│   ├── clean-mcpb.ts
│   ├── clean.ts
│   ├── devcheck.ts
│   ├── install-otel.ts
│   ├── lint-mcp.ts
│   ├── lint-packaging.ts
│   ├── list-skills.ts
│   ├── release-github.ts
│   └── tree.ts
├── skills/
│   └── brazil-parliament-guide/
│       └── SKILL.md
├── src/
│   ├── mcp-server/
│   │   └── tools/
│   │       ├── definitions/
│   │       │   ├── get-bill.tool.ts
│   │       │   ├── get-member.tool.ts
│   │       │   ├── get-vote.tool.ts
│   │       │   ├── list-reference.tool.ts
│   │       │   ├── search-bills.tool.ts
│   │       │   ├── search-expenses.tool.ts
│   │       │   ├── search-members.tool.ts
│   │       │   ├── search-speeches.tool.ts
│   │       │   └── search-votes.tool.ts
│   │       └── shared/
│   │           ├── input-format.ts
│   │           ├── page.ts
│   │           └── source-credit.ts
│   ├── services/
│   │   ├── bills/
│   │   │   ├── bill-record.ts
│   │   │   ├── bill-stage.ts
│   │   │   ├── get-bill.ts
│   │   │   ├── resolve-bill.ts
│   │   │   └── search-bills.ts
│   │   ├── expenses/
│   │   │   ├── camara-expenses.ts
│   │   │   ├── ceaps.ts
│   │   │   ├── expense-row.ts
│   │   │   └── quota-ledger.ts
│   │   ├── members/
│   │   │   ├── member-detail.ts
│   │   │   └── member-search.ts
│   │   ├── reference/
│   │   │   ├── reference-service.ts
│   │   │   └── vote-positions.ts
│   │   ├── shared/
│   │   │   ├── camara-pages.ts
│   │   │   ├── parliament-wire.ts
│   │   │   ├── projection-cache.ts
│   │   │   ├── request-queue.ts
│   │   │   └── roster-page.ts
│   │   ├── speeches/
│   │   │   ├── search-speeches.ts
│   │   │   └── speech-list.ts
│   │   ├── votes/
│   │   │   ├── camara-vote-search.ts
│   │   │   ├── search-votes.ts
│   │   │   ├── vote-detail.ts
│   │   │   ├── vote-records.ts
│   │   │   └── vote-row.ts
│   │   └── parliament-client.ts
│   └── index.ts
├── tests/
│   ├── bills/
│   │   ├── fixtures/
│   │   │   ├── senado-relatoria-8441243.json
│   │   │   └── senado-relatoria-8783695.json
│   │   ├── bill-contract.test.ts
│   │   ├── bill-search-inputs.test.ts
│   │   ├── bill-selectors.test.ts
│   │   └── stage-fixtures.ts
│   ├── expenses/
│   │   ├── fixtures/
│   │   │   └── ceaps-2025-sample.json
│   │   ├── camara-history.test.ts
│   │   ├── failure-logging.test.ts
│   │   ├── search-expenses.test.ts
│   │   └── senate-wide-expenses.test.ts
│   ├── members/
│   │   ├── contract-fixtures.ts
│   │   ├── member-contract.test.ts
│   │   ├── reference-contract.test.ts
│   │   └── senado-member-captures.ts
│   ├── services/
│   │   ├── camara-pages.test.ts
│   │   ├── domain-validation-contract.test.ts
│   │   ├── page-format.test.ts
│   │   ├── parliament-redirects.test.ts
│   │   ├── parliament-requests.test.ts
│   │   ├── parliament-wire.test.ts
│   │   └── tool-wire.ts
│   ├── speeches/
│   │   ├── fixtures/
│   │   │   ├── camara-deputado-160527-discursos-2023.json
│   │   │   ├── senado-plenario-20250501-20250531.json
│   │   │   ├── senado-texto-integral-513519.txt
│   │   │   ├── senado-texto-integral-514043.txt
│   │   │   ├── senado-texto-integral-514171.txt
│   │   │   └── senado-texto-integral-514177.txt
│   │   ├── member-speech-captures.ts
│   │   └── search-speeches.test.ts
│   └── votes/
│       ├── fixtures/
│       │   ├── camara-votacoes-2025-10-23-24.json
│       │   ├── senado-colegiados.json
│       │   ├── senado-orientacao-bancada-20241212.json
│       │   ├── senado-reuniao-13252.json
│       │   ├── senado-votacao-442701.json
│       │   ├── senado-votacao-comissao-cpipandemia-2021.json
│       │   ├── senado-votacao-comissao-plc-38-2017.json
│       │   └── senado-votacao-comissao-plp-68-2024.json
│       ├── camara-date-votes.test.ts
│       ├── vote-detail.test.ts
│       └── vote-search.test.ts
├── .dockerignore
├── .env.example
├── .gitattributes
├── .gitignore
├── .mcpbignore
├── AGENTS.md
├── biome.json
├── bun.lock
├── bunfig.toml
├── CHANGELOG.md
├── CLAUDE.md
├── devcheck.config.json
├── Dockerfile
├── LICENSE
├── manifest.json
├── mcp.json
├── package.json
├── plugin.json
├── README.md
├── server.json
├── tsconfig.build.json
├── tsconfig.json
├── tsconfig.scripts.json
└── vitest.config.ts
```

_Note: This tree excludes files and directories matched by .gitignore and default patterns._
