# Refinement-time rules

Handoff note for work that lands outside `src/change-status.js`.
Not a durable traceability item — a handoff note.

## Landed

- **R2** — every requirement the design of a change realizes is named by at least
  one task line of `tspec/<change-id>/tasks.md`.
- **R3** — every `REQ` or `DSN` identifier a task line names resolves in the graph.

Both live in `checkChangeReadiness` (`src/change-status.js`) and are reported by
`tspec check <change-id>` with a nonzero exit, beside the design-before-tasks
result. Recorded by `CHG-071` (`REQ-246`, `REQ-247`, `REQ-248`, `REQ-249`,
`DSN-057`) and pinned by `TST-055`; `skills/tspec-refine-change` states the
citation rule they enforce.

## Open — lands in `antora-tracer/core`

- **R1** — every `refines` edge whose source is a `level=software` requirement
  targets a requirement whose status is `approved`.

Home: `lib/src/LintRules.js`, a graph-scope rule at `warning` severity, beside the
twelve rules the engine ships. Verified unimplemented against core 0.42:
`LintRules.js` names twelve rules and never mentions `refines`.

Decidable: role, level, and status are graph attributes.

Legal-but-unintended, so a warning rather than an error: a software requirement
may refine a draft requirement while the parent is still being written, and the
divergence is worth surfacing rather than blocking.

Copy `matrix-row-role-empty` for the shape:
`{ name, severity, scope, check({ graph, configLoader }) }`.

The rule reaches this repository only through an engine release; this repository
consumes the engine as a pinned dependency.
