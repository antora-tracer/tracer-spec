---
name: tspec-validate
description: >
  Validate the traceability graph with the antora-tracer CLI and report errors and warnings. Does not change state.
license: MIT
compatibility: antora-tracer
allowed-tools: Bash(antora-tracer:*, tspec:*)
---

Validate the traceability graph.

## Behavior

1. Resolve the graph source: when the project has an Antora playbook — the one `tspec.yml`'s `playbook` names, or `antora-playbook.yml` when it names none — harvest it so the graph spans every content source and is scoped by component and version; otherwise read `tspec.yml`'s `docsRoot` (default `docs`).
2. Run `antora-tracer validate -i <docsRoot> --config traceability.yml` for the local root, or `tspec check --all` for the graph-wide rules.
3. Run `tspec check --all` for the rules the pinned core leaves uncovered: a change in a state reachable from `accepted` addressing no role named by `validation.change.accepted.requiresRoles`, a trace link declared by an item that is not superseded to a superseded item that no successor carries, a design whose architecture impact is undeclared, and an approved requirement a use case leads to without a semantic association. `npm run validate` runs `antora-tracer validate`, `antora-tracer lint --max-warnings 0`, and this check.
4. Report the summary: items, relationships, and any errors or warnings from either command.
5. If there are errors, list each with its file and line, and suggest the fix.

## Notes

- `antora-tracer validate` checks roles, relations, and dangling references.
- The pinned `@antora-tracer/core` `^0.42.0` reads both declarations: `validate` enforces `validation.<role>.<status>.requiresRoles` for the declared state, and `lint` reports a status outside `workflow.<role>.states`. Run `tspec check --all` for the rules they leave uncovered; `npm run validate` runs `validate`, `lint --max-warnings 0`, and `tspec check --all`.
- Neither command changes item state.
