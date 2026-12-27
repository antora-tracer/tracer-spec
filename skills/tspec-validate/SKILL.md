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
2. Run `antora-tracer validate -i <docsRoot> --config traceability.yml` for the local root.
3. Run `antora-tracer lint -i <docsRoot> --config traceability.yml` for the authoring hygiene the structural check does not cover: it reports `role-guidance-page-missing` as an error, and no other command reports it. A project declares its own warning budget in `package.json`; report every finding, and leave the budget to that script.
4. Run `tspec check --all` for the rules the pinned core leaves uncovered: a change in a state reachable from `accepted` addressing no role named by `validation.change.accepted.requiresRoles`, a trace link declared by an item that is not superseded to a superseded item that no successor carries, a design whose architecture impact is undeclared, and an approved requirement a use case leads to without a semantic association.
5. Report the summary: items, relationships, and any errors or warnings from each command.
6. If there are errors, list each with its file and line, and suggest the fix.

## Notes

- `antora-tracer validate` checks roles, relations, and dangling references.
- The pinned `@antora-tracer/core` `^0.43.0` reads both declarations: `validate` enforces `validation.<role>.<status>.requiresRoles` for the declared state, and `lint` reports a status outside `workflow.<role>.states`. Run `tspec check --all` for the rules they leave uncovered. A scaffolded project's `npm run validate` chains the three commands, and the budget its `lint` step carries is that project's choice, not this stage's.
- No command here changes item state.
