# AGENTS.md

This project uses the **Tracer Spec Workflow** (spec-driven development on
Antora Tracer). Durable artifacts are traceable Antora/AsciiDoc items written
as partials under `docs/modules/specs/partials/` and included by their role's
listing page, validated with `antora-tracer`.

## Durable Artifacts Directory

Durable artifacts (requirements, changes, architecture items, change designs, decisions, and ADRs) are written to
`docs/modules/specs/partials/<role>/` and included by `docs/modules/specs/pages/<role>.adoc`.

The AsciiDoc content root is `docs`, recorded as `docsRoot` in `tspec.yml`. The workflow skills and the `tspec` CLI read it from there; to relocate the content, change `docsRoot` in `tspec.yml` and `content.sources[].start_path` in `antora-playbook.yml` together.

## Skills

`tspec init` installs the workflow skills into your agent harness
directories (`.omp/skills/`, `.claude/skills/`, `.agents/skills/`).
Re-run `tspec install --tools <ids>` to add or refresh harness files without
re-scaffolding the project; `tspec init --tools <ids>` does the same but also
writes scaffold files. The skills:

| Skill | Purpose |
|-------|---------|
| `tspec-explore` | Explore a feature idea and shape its change sketch |
| `tspec-refine-feature` | Refine an existing feature ticket into use cases and requirements at the levels feature refinement owns |
| `tspec-new-change` | Record a context-first implementation change against approved requirements |
| `tspec-refine-change` | Refine a change into requirements at the level change refinement owns, durable design, and tasks |
| `tspec-track` | Read an existing ticket or update its user-approved refinement section |
| `tspec-apply-change` | Implement the change's refined tasks and advance state |
| `tspec-archive` | Validate and close a verified change |
| `tspec-validate` | Validate the traceability graph |
| `tspec-write-item` | Write one item of any declared role |
| `tspec-capture-feedback` | Record what a user corrected, and report the corrections that justify a skill change |

A skill that needs another one at hand declares it in its frontmatter
(`requires`); `tspec check --all` reports a name that resolves in neither a
project harness directory nor the `skills/` directory of the installed
`@antora-tracer/core` package.

## Workflow

```
tspec-explore → tspec-refine-feature → tspec-new-change → tspec-refine-change → tspec-apply-change → tspec-archive
```

Related graph items may share optional `externalId=<id>` metadata when associated with the same external item. `tspec-new-change` records one CHG against applicable approved requirements at the broad levels, but does not author detailed requirements, design items, or tasks; `tspec-refine-change` creates the durable DSN design before its temporary checklist.

- The graph is the source of truth for specifications. It includes the arc42-aligned architecture baseline, stable architecture items, per-change design items, requirements, decisions, and ADRs. The external feature ticket remains authoritative for backlog position, status, and estimate.
  Durable items are partials under `docs/modules/specs/partials/<role>/`; temporary tasks go in `tspec/<change-id>/`.
- `tspec-track --read <feature-ticket-id>` reads an existing ticket.
  `--update-refinement` requires approval of the exact section preview and
  changes only the unique `TSPEC refinement` section, preserving all other
  ticket content. The workflow does not create/import tickets or update status,
  backlog position, or estimates.
- Take role names, relation types, and ID prefixes from `traceability.yml`
  (or its `extends:` preset) — never invent them.
- Allocate every identifier with `antora-tracer next-id --prefix <PREFIX> <playbook>`
  (or `--config traceability.yml -i docs` when there is no playbook); never
  assign one by hand or by incrementing a known ID. Pass the playbook or
  `--config` so the project configuration loads: a bare `-i docs` scan reads
  configuration only from the working directory, can miss an
  `idAllocation.endpoint`, and silently returns a local ID. When
  `traceability.yml` sets `idAllocation.endpoint`, `next-id` requests the ID
  from the shared allocator and fails closed if it is unreachable. Configure
  the allocator when more than one author or agent may write items at the same
  time, or two authors can compute the same next ID and one will overwrite the
  other.

## Git authoring conventions

Commit-message, pull-request, release-note, and repository-work conventions
live in the `git-authoring` skill
(`.agents/skills/git-authoring/SKILL.md`). Load it before writing a commit
message, choosing which files to stage, writing a pull request, writing a
release note, reviewing a pull request, or doing branch, rebase, or conflict
work.

These invariants hold whether or not that skill is loaded:

- **Never infer execution.** A request for a message, commands, file selection,
  PR content, a review, or repository work stays read-only. Stage, commit,
  push, merge, tag, or publish only when the user asks for that action.
- **Never commit or push directly on `main`.** Start from the requested base
  (normally `origin/develop`) and use `feature/<name>` or `bugfix/<name>`; stage
  only task files.
- **Fetch and rebase before pushing**, with the branch checked out:
  `git fetch origin`, then `git rebase origin/<base>`. If the branch is already
  on origin, push with `git push --force-with-lease --force-if-includes`, never
  a plain `--force`. A rejected push is reported to the user, not retried with
  other force options.
- **Never bypass a hook.** No `--no-verify`; never disable, move, or delete a
  hook. A failing hook is a finding: report its output verbatim and stop.
- **No attribution trailers by default.** No `Co-authored-by:`,
  `Signed-off-by:`, `Reviewed-by:`, or agent/model identity, in commits or pull
  requests, unless the user asked for it in the session. Never pass `--author`,
  `-c user.name`, or `-c user.email`.
