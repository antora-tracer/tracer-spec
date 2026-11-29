---
name: tspec-validate
description: >
  Validate the traceability graph with the antora-tracer CLI and report errors and warnings. Does not change state.
license: MIT
compatibility: antora-tracer
allowed-tools: Bash(antora-tracer:*)
---

Validate the traceability graph.

## Behavior

1. Resolve the AsciiDoc content root: read `tspec.yml` at the project root and use its `docsRoot` (default `docs`).
2. Run `antora-tracer validate -i <docsRoot> --config traceability.yml`.
3. Report the summary: items, relationships, and any errors or warnings.
4. If there are errors, list each with its file and line, and suggest the fix.

## Notes

- Validation checks roles, relations, statuses, and dangling references.
- The `accepted`-requires-`requirement` rule is workflow discipline: `validation.change.accepted.requiresRoles` is declared but not enforced by the pinned core, so an accepted change with no addressed requirement still validates.
- It never changes item state.
