# Open follow-ups

Handoff notes for work that lands outside this repository's graph items.
Not durable traceability items — handoff notes.

Recorded while closing `CHG-074` (the requirement level ladder).

## Core: both role-* gaps are closed in `0.44.0`

Core's `role-guidance-merge-and-metadata-report` is implemented (`584a8d3`)
and archived (`8e4288f`, example site refreshed in `19d0b80`). It is **not
released**: `../core` carries `0.44.0` with a clean tree, but its commits are
unpushed (`origin/main..HEAD` is three commits) and npm's `latest` is
`0.43.0`.

- `roleGuidance` merges through `extends` per role and per key, so a project that
  points one role at its own guidance page keeps the preset's `idPrefix`, and
  `idPrefix: ""` clears an inherited one. Clearing is also what silences core's
  `id-prefix-mismatch` lint rule for that role.
- `antora-tracer role-metadata <role> [--json]` reports a role's declared
  vocabulary for any declared role, whether or not it has a guidance page, and
  reads the same resolver as `role-guidance --json`, so the two cannot disagree.

**Corrected 2026-12-20: the follow-up this section used to record does not
exist.** `resolveLevels` (`src/change-status.js:43`) reads
`config.roleMetadata[role].levels`, and that `config` comes from core's
`ConfigLoader.getConfig()` through `loadGraph` (`src/change-status.js:258-270`)
— not from tracer-spec parsing `traceability.yml`, which it does only for
`docsRoot` (`src/docs-root.js`). Core's `mergeConfig` merges `roleMetadata` per
role and per key through `extends`, and that block is byte-identical in `0.43.0`
and `0.44.0`; `0.44.0` adds the same treatment for `roleGuidance`. A
preset-carried ladder is therefore already read, on the installed `0.43.0`, and
no re-pin is involved.

Measured on `0.43.0`, ladder carried by a preset and none in the project
config: `tspec levels requirement` reports `levels=platform,component`; with the
project declaring `[platform, component, software]` it reports all three; with
the project overriding only a different vocabulary key it keeps the preset's
`levels`. `role-metadata` reports the same `config.roleMetadata`, so the two
cannot disagree.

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

## This repository: two scaffold defects found during `CHG-074`, both fixed

Pre-existing and outside `CHG-074`'s scope; each one broke a fresh scaffold.
Measured in a scaffolded project before and after the fix.

- **`templates/antora-playbook.yml` shipped a dead UI bundle URL.**
  `opendevise/antora-ui-default` v2.1.2 `ui-bundle-2.1.2.zip` returns **404**, so
  `antora` stopped with `Failed to download UI bundle`. The template now names the
  bundle this project builds with, `antora-ui-conemso` v1.2.1, which returns 200.
- **The scaffolded `adr` guidance page declared no item template.**
  `templates/__DOCS__/…/guidance/adr.adoc` carried the retirement notice alone,
  so the `guidance-page` rule reported it; `REQ-129` requires every role guidance
  page to declare its template under an `== Item template` heading. The template
  page is now the project's own page, which retires the role to a decision
  template. `tspec check --all` in a scaffold went from two violations to one.

## This repository: a fresh scaffold's `npm run validate` is red by design

The remaining violation is not a defect and cannot be fixed in a template. In a
scaffolded project `tspec check --all` reports `empty-graph`, and
`antora-tracer lint --max-warnings 0` fails on core's six
`matrix-row-role-empty` warnings, because the project declares no items yet.
Approved requirements ask for exactly that: `REQ-218` reports a content root that
declares no items and exits nonzero, with the example "a project whose content
root holds prose but no items"; `REQ-231` and `REQ-243` report the empty graph
from `tspec check --all` whatever the graph source, naming the content source;
and `REQ-241` pins the scaffolded `validate` chain, `--max-warnings 0` included.
`test/tracker-scaffold.test.js` pins the scaffold at zero items, so the first
`npm run validate` is red until the project records its first item.

A green bootstrap is a change against those requirements, not a scaffold edit.

## Skills: the eval scenarios still name the default levels

The pages and the scaffold now speak of the ladder and of stage ownership;
`guidance/design.adoc` needed nothing — its only "component" mentions are the
architecture and Antora senses. The eval scenarios were left alone, deliberately.
`scripts/evaluate-skills.js` greps an expectation's literal `value` against the
files a run wrote, and the fixtures declare no ladder, so `level=software` and
`level=product` are what the default ladder produces:
`skills/tspec-refine-change/evals/evals.json`,
`skills/tspec-refine-feature/evals/evals.json`, and
`skills/tspec-explore/evals/evals.json`. A prompt is also the measured input of a
skill run, so rewording one is an eval revision to make with a run, not a
documentation edit.

## Historical items keep their fixed-level statements

Closed changes `CHG-036`, `CHG-038`, `CHG-047`, `CHG-048`, and `CHG-055` keep
their historical statements about the specifications they created; rewording
those would falsify what they did.
