---
name: tspec-archive
description: >
  Close a verified change: run validation, verify conformance with a cold reviewer, delete the temporary tspec directory, and advance the change from verified to closed.
argument-hint: "<change-id>"
license: MIT
compatibility: antora-tracer
allowed-tools: Bash(antora-tracer:*, git:*)
loads: stageSkills
---

Archive (close) a verified change.

## Behavior

1. Resolve the graph source: prefer the project's Antora playbook — the one `tspec.yml`'s `playbook` names, or `antora-playbook.yml` when it names none — so the graph spans every content source; fall back to `tspec.yml`'s `docsRoot` (default `docs`) when there is no playbook.
2. Run `antora-tracer validate -i <docsRoot> --config traceability.yml` and fix any validation errors before continuing. Use `<docsRoot>` for the baseline diff below, which compares files, not the playbook.
3. Read the change's durable DSN design and its linked ARC, design specification, and decision items.
4. If the design records architecture impact, reconcile the arc42 baseline and affected ARC items with the implemented system. **Supersede** a replaced ARC item — create a new ARC item with its own identifier and a `supersedes` link to the old one — rather than editing the old item into a new meaning. Update only the baseline prose and any item whose description is no longer accurate. Preserve the design and decision links. Reconcile the design specifications the change updates the same way: a body that still describes its module is edited only through a change that records the edit, and a materially replaced module gets a new `DSP` item declaring `supersedes` on the old one.
5. Show the exact baseline and graph-item changes and ask for approval before writing:

  a. Capture a baseline of the committed graph: `git worktree add --detach .tspec-baseline HEAD`
  b. Compute the delta of your edits: `antora-tracer diff --from .tspec-baseline/<docsRoot> --to <docsRoot>`
  c. Show that delta to the user and ask for approval. `added`, `removed`, and `modified` rows are the graph items being changed; a `modified` row lists the fields that differ (`title`, `content`, `role`, `status`, `tags`, `attributes`), and relation changes appear as their own `Kind | Relationship` table below the item rows. A `Baselined items edited in place` section names any item that was in a baselined state (`workflow.<role>.baselined`) and had its body changed without a superseding successor — treat each as a change of meaning to rework into a supersession, not a silent edit.
  d. Remove the baseline: `git worktree remove --force .tspec-baseline`
  e. Save only approved updates, then rerun `antora-tracer validate -i <docsRoot> --config traceability.yml`.

  The baseline is `HEAD`, not the working tree, so the delta covers every uncommitted change in the repository — anything else a contributor or agent left uncommitted appears in it too. Present the rows for this change, and say so if the delta contains a modification the change did not make, rather than approving it silently.
  If the working tree is clean before step 4 runs, every row is this change's.
  Commit or stash unrelated work before archiving when that matters.
6. Spawn the shipped `tspec-conformance-reviewer` agent (a fresh subagent with no prior context) to verify the change against its addressed requirements, DSN design, recorded decisions, affected ARC items, and the design specifications the change updates. The review emits a per-requirement SATISFIED/NOT verdict, a per-specification CURRENT/STALE verdict, and checks the baseline against the implemented system. Install it with `tspec install`; if the harness has no agent convention, spawn a fresh subagent with the same read-only instructions.
7. If any requirement is NOT satisfied, a design specification the change updates is STALE, or the architecture baseline is stale, stop and report — do not delete `tspec/` or advance state.
8. Delete `tspec/<change-id>/` — the temporary tasks are consumed. Durable DSN, DSP, ARC, and decision items remain in the graph.
9. Advance the change status `verified` → `closed`.

## Rules

- Never archive an unverified change.
- Architecture baseline updates require user approval and must preserve historical ARC identity and links.
- The conformance verification is read-only and independent of the proposing and implementing agent; never close on a NOT-satisfied verdict, a STALE design specification, or a stale architecture baseline.
- The durable residue of the change (its items and relations) stays in the graph; only `tspec/` is removed.

## Corrections

When the user corrects how this stage behaves, invoke `tspec-capture-feedback` before the stage finishes: it records the correction and its evidence in the feedback log, and it is the only writer of that log.

## Attached technique skills

When the project attaches technique skills to this stage under `stageSkills` in `tspec.yml`, load each attached skill the project holds before doing the stage's work.
An attached skill informs how the work is done: this stage keeps its own transitions, approval gates, and graph writes, and an attached skill that allocates an identifier, writes an item, or advances a status is out of contract.
