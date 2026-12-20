# Open follow-ups

Handoff notes for work that lands outside this repository's graph items.
Not durable traceability items — handoff notes.

Recorded while closing `CHG-074` (the requirement level ladder).

## Core: the level ladder's counterpart is discharged

`CHG-074` deferred two things to "the core counterpart change": filtering core's
site matrices by level, and reporting coverage by the levels a project declares.
Both need a metadata-aware row filter, which core `0.43.0` shipped.

Core archived that change as `2026-12-20-metadata-aware-configuration`
(`9fa8507`), folded into four capabilities — `role-metadata`,
`validation-metadata-gates`, `item-metadata-filtering`, and `role-guidance` — and
the implementation is live rather than only specified: `src/RowFilter.ts:111`
evaluates `item.attributes?.[key] === expected`, and `roleMetadata` is
normalized, merged through `extends`, and validated in
`src/config/TraceabilityConfig.ts`.

Nothing is outstanding. A project writes `rowFilter: "level == 'platform'"` and
gets the per-level matrix and the coverage view from configuration, which is what
`CHG-074`'s Out-of-scope expected. There is no core openspec change to record or
archive.

## Core: two candidates considered, and why they are not follow-ups

- **A first-class level-driven coverage view.** Not needed: coverage by level is
  a configured matrix (`rowFilter` beside `coverageRelations`), and core staying
  domain-agnostic is the point of `2026-12-20-metadata-aware-configuration`.
- **Shipping the default ladder in a core preset.** Rejected by `DEC-034`: the
  workflow's vocabulary would live in a component that does not define the
  workflow. The default lives in this repository's `resolveLevels`
  (`src/change-status.js`). A *tracer-spec* preset could ship it — this project
  declares none, extending `minimal` only — but nothing requires it.

## This repository: two scaffold defects found during `CHG-074`, not fixed

Pre-existing, outside `CHG-074`'s scope, and each one breaks a fresh scaffold.

- **`templates/antora-playbook.yml` ships a dead UI bundle URL.**
  `opendevise/antora-ui-default` v2.1.2 `ui-bundle-2.1.2.zip` returns **404**,
  while this project's own bundle returns 200. A scaffolded project cannot build
  until the URL is corrected.
- **A fresh scaffold fails its own `npm run validate`.** `empty-graph` fires on a
  project that declares no items yet, and `guidance-page` fires on
  `guidance/adr.adoc` — the retirement notice for the retired `adr` role, which
  declares no `== Item template` heading. Both rules come from `ec2d709`, and the
  scaffold's `validate` chains `tspec check --all`.

## This repository: documentation still names the fixed levels

`CHG-074` scoped its rewording to the refinement skills, their commands, and the
scaffold's guidance. These still assert `product`, `component`, and `software`,
and each statement stays true under the default ladder:
`explanation/workflow.adoc`, `guidance/design.adoc`,
`how-to/drive-the-workflow.adoc`, `how-to/refine-a-change.adoc`,
`reference/roles.adoc` (the requirement-level paragraph),
`tutorial/getting-started.adoc`, and
`skills/tspec-refine-change/evals/evals.json`.

Closed changes `CHG-036`, `CHG-038`, `CHG-047`, `CHG-048`, and `CHG-055` keep
their historical statements about the specifications they created; rewording
those would falsify what they did.
