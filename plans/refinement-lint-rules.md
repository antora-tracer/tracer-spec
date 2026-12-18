# Refinement-time rules for software requirements

Design discussion captured for follow-up in `antora-tracer/core` and
`tracer-spec/bin` + `tracer-spec/src`.
Not a durable traceability item — a handoff note.

## Problem

`tspec-refine-change` creates software requirements, a DSN design, and a
temporary task list. Three cross-item invariants over that set are enforced
only by prose in the skill, or not at all:

- a `refines` edge that targets a requirement that is not `approved`;
- a software requirement with no task covering it;
- a task that traces to no requirement or design.

The archive-time `tspec-conformance-reviewer` cannot cover them. It runs after
implementation exists, its read set is the change's **`addresses`d**
requirements (new software requirements arrive via `refines`, so they may not
be in it), and its only semantic check is intra-item atomicity.

## Grounded facts (verified in `@antora-tracer/core` and this repo)

- The lint catalogue is 12 rules in `@antora-tracer/core/lib/src/LintRules.js`,
  all structural or hygiene: `id-padding-drift`, `relation-type-casing`,
  `status-outside-workflow`, `coverage-relation-undeclared`,
  `label-undeclared-relation`, `role-guidance-page-missing`,
  `validation-status-unreachable`, `matrix-row-role-empty`,
  `id-prefix-mismatch`, `role-no-relations`, `relation-type-unused`,
  `multiple-partial-includers`. None inspects a relation's *target*.
- `validate` reports dangling references, invalid relations, duplicate IDs,
  cycles, and config-declared `validation.<role>.<status>.requiresRoles` gates
  (`TraceabilityGraph.js:628`). It never reads `tspec/<change>/tasks.md`.
- `tspec check <change-id>` (`bin/tspec.js:237`) → `checkChangeReadiness`
  (`src/change-status.js:410`) is the only code that reads the task file, and it
  asserts one thing: `designs.length > 0`.
- `tspec check --all` → `checkGraphRules` (`src/change-status.js:267`) runs the
  cross-file rules.
- The skill already states that `validate` cannot see task files. That
  asymmetry — graph sees items but not tasks, the task checker sees tasks but
  only checks for a design — is where the coverage gap lives.

## Rule candidates

| # | Rule | Home | Decidable |
|---|------|------|-----------|
| R1 | Every `refines` edge whose source is a `software` requirement targets an `approved` product/component requirement | `LintRules.js`, `scope: "graph"`, severity warning | yes — role and status are graph attributes |
| R2 | Every accepted software requirement of a change has at least one task line in `tspec/<change-id>/tasks.md` | `checkChangeReadiness` (`src/change-status.js:410`), extends `tspec check <change-id>` | yes |
| R3 | Every task in `tspec/<change-id>/tasks.md` names a REQ or DSN ID that exists in the graph | same home as R2 | yes |

R1 is legal-but-unintended, so warning severity fits. R2 and R3 gate the
`refined` transition, so they should fail `tspec check <change-id>` with a
nonzero exit, matching the existing design-before-tasks behavior.

## Options considered

| # | Option | Verdict |
|---|--------|---------|
| 1 | Prose only, in the skill | status quo; this is the gap being closed |
| 2 | R1 as a lint rule; R2/R3 folded into `tspec check <change-id>` | cheap, decidable, no drift; needs a core release plus a `bin/tspec.js` change |
| 3 | Make R1 a config `requiresRoles` gate | wrong tool — gates are per `<role>.<status>`, not per relation target |
| 4 | A feature/change-scoped conformance reviewer that runs early | heavier: new agent mode, and still after-the-fact versus a cheap graph rule |

## Where the work lands

- **`antora-tracer/core`**: add R1 to `LintRules.js`; nothing else changes.
- **`tracer-spec` (this repo)**: extend `checkChangeReadiness` with R2/R3 and
  report their findings from `tspec check <change-id>`; document the checks in
  `docs/modules/specs/pages/guidance/` alongside the refine-change guidance.

## Open questions

1. Does R2 count tasks as covered by ID mention, or require a structured
   task-to-requirement field? The current `tasks.md` is free Markdown; a
   structured field is a bigger, separate change.
2. Should an uncovered software requirement block `refined`, or warn? Blocking
   matches the design-before-tasks gate; warning risks the same silent drift
   this note exists to remove.
