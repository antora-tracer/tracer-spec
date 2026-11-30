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

1. Resolve the graph source: when the project root has an Antora playbook (`antora-playbook.yml`), harvest it so the graph spans every content source and is scoped by component and version; otherwise read `tspec.yml`'s `docsRoot` (default `docs`).
2. Run `antora-tracer validate -i <docsRoot> --config traceability.yml` for the local root, or `tspec check --all` for the graph-wide rules.
3. Run `tspec check --all` for the rules core does not enforce: a `status` outside `workflow.<role>.states`, and a change past acceptance addressing no role named by `validation.change.accepted.requiresRoles`. `npm run validate` runs both.
4. Report the summary: items, relationships, and any errors or warnings from either command.
5. If there are errors, list each with its file and line, and suggest the fix.

## Notes

- `antora-tracer validate` checks roles, relations, and dangling references.
- It does not read `workflow.<role>.states` or `validation.<role>.<status>.requiresRoles`. Run `tspec check --all` for those declared rules; `npm run validate` runs both.
- Neither command changes item state.
