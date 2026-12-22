# Open follow-ups

Handoff notes for work that lands outside this repository's graph items.
Not durable traceability items — handoff notes.

Recorded while closing `CHG-074` (the requirement level ladder).

## Core: both role-* gaps are closed in `0.44.0`

Core's `role-guidance-merge-and-metadata-report` is implemented (`584a8d3`)
and archived (`8e4288f`, example site refreshed in `19d0b80`). It is **not
released**: `../core` carries `0.44.0` with a clean tree, there is no `v0.44.0`
tag (the newest is `v0.43.0`), and npm's `latest` is `0.43.0`.

**Corrected 2026-12-21: the commits are pushed.** This note earlier recorded
them as unpushed (`origin/main..HEAD` is three commits); measured again, the
push had already happened and `origin/main..HEAD` is empty. Only the release
half of the claim stands.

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

## Core: the criterion for splitting a long requirement, and the verdict on the rest

`openspec validate` flags any requirement whose prose exceeds 500 characters.
Measured 2026-12-21: **19 of core's 387 requirements**, spread over 15
capabilities, lengths 503–1042 with a median near 650. The count is what the
tool reports; an earlier hand-list of the offenders misread which capability each
INFO belonged to (grep context lines made neighbouring spec headers look like
owners), so re-derive the list from `openspec validate --all --json`.

The threshold is a hardcoded constant (`MAX_REQUIREMENT_TEXT_LENGTH = 500` in
`@fission-ai/openspec`'s `dist/core/validation/constants.js`), not a
`openspec/config.yaml` setting — the `rules:` block there is prompt hints, not
validator thresholds. It counts **only the requirement's own prose**, up to its
first scenario, so a requirement with fourteen scenarios is unremarkable while a
six-paragraph paragraph is not.

**The split criterion is not length.** It is whether the clauses will change
independently — different carriers with different reasons to be edited. A blanket
sweep is not worth it: each split costs an openspec change, an archive, up to six
new mirror items with `supersedes` edges, and the re-pointing of every
`addresses:`/`verifies:` link that named the predecessor. The only automated
guard is structural, so a sweep of 19 would add ~38 items and ~38 commits for a
style INFO while `validate` stays green either way.

Two were split on 2026-12-21 (`2026-12-21-split-gate-and-guidance-requirements`,
archived the same day, `REQ-481..REQ-486`): `validation-metadata-gates`'s
`requiresRelations` requirement into matching / load-time rejection / report, and
`role-guidance`'s CLI requirement into the command / the `--json` report / the
no-guidance case. Both bundles had clauses whose owners are different files
(`matchesRelationObligation` versus `TraceabilityConfig` versus the diagnostic;
the prose path versus the `--json` branch versus the not-found path), which is
what made them worth splitting.

The remaining 15 are single rules whose length is their examples and their
`SHALL NOT` carve-outs; their detail is already distributed across their
scenarios, and splitting the prose would duplicate the shared preamble into each
successor and read longer overall. Best done opportunistically: take one when the
next real change to that capability is already paying the change/archive/
re-point cost. `role-guidance` and `validation-metadata-gates` each keep one long
requirement after the split — `Default guidance ships with presets` (614) and the
`requiresRoles` one (`REQ-474`) — and neither is worth a change on its own.

## Historical items keep their fixed-level statements

Closed changes `CHG-036`, `CHG-038`, `CHG-047`, `CHG-048`, and `CHG-055` keep
their historical statements about the specifications they created; rewording
those would falsify what they did.

## Two design specifications still name requirements `CHG-107` superseded

`CHG-107` (the skills-improvement loop) superseded `REQ-022`, `REQ-024`,
`REQ-258`, `REQ-513`, and `REQ-520`. The third conformance review of that change
found two earlier design specifications naming one of them in the present tense.
Neither is `CHG-107`'s to fix, so they are recorded here:

- `DSN-060:5` (`designs/DSN-060-complete-the-site-reference.adoc`) says
  "`reference/skills.adoc` carries an operations table and configuration for
  `tspec-track`, and a purpose paragraph for the other eight, which REQ-022 asks
  to carry a trigger, arguments, operations, and configuration each." `REQ-022`
  is superseded by `REQ-522`.
- `DSN-068:3` (`designs/DSN-068-explore-coverage-branch.adoc`) says "`REQ-258`
  obliges the skills reference to state each skill entry's operations."
  `REQ-258` is superseded by `REQ-524`.

The relation half is already corrected: `06bbee0` rewired `DSN-060`'s `realizes`
from `REQ-258` to `REQ-524`, and `DSN-068` never carried the reference as a
relation — only its `Context` prose does. `antora-tracer validate` follows an
item's declared relations, not the prose of a design body, so both files stay
green either way; this is a reading defect, not a check failure.

Both files are the design record of a closed change (`DSN-060` of `CHG-073`,
`DSN-068` of `CHG-079`), which is why they are not reworded here: their `Context`
states what those changes knew, and the same argument that keeps the historical
items above keeps this prose. Fix each one only when a later change to the
documentation-site capability is already editing that file and paying the review
cost.
