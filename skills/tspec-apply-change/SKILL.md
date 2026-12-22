---
name: tspec-apply-change
description: >
  Implement an accepted change: work through the task checklist, add test evidence, and advance the change state from accepted to implemented to verified.
argument-hint: "<change-id>"
license: MIT
compatibility: antora-tracer
allowed-tools: Bash(antora-tracer:*)
loads: stageSkills
---

Implement an accepted change.

## Preconditions

- The change is `accepted` (a human accepted it).
- `tspec/<change-id>/tasks.md` exists.

## Behavior

1. Read the task checklist, the change's durable DSN design item, linked architecture items and decisions, and the addressed requirements.
2. Implement each pending task, ticking `- [ ]` to `- [x]` as work completes.
3. For each requirement the change addresses, add verification: write a `test` item carrying `verifies=REQ-NNN` when a test exists, or note the verification.
4. If implementation materially changes the accepted approach, revise the DSN item with user review and record the ARC items that must be reconciled at archive.
5. Advance the change status: `accepted` → `implemented` once tasks are done, then → `verified` once verification evidence is in place.

## Rules

- Keep the design item and related ARC and decision items as durable graph records; only the task checklist is temporary.
- Do not modify requirements in place; if a requirement's meaning changes, supersede it.
- Do not mark the arc42 baseline as current until the implemented architecture has been reconciled during archive.

## Corrections

When the user corrects how this stage behaves, invoke `tspec-capture-feedback` before the stage finishes: it records the correction and its evidence in the feedback log, and it is the only writer of that log.

## Attached technique skills

When the project attaches technique skills to this stage under `stageSkills` in `tspec.yml`, load each attached skill the project holds before doing the stage's work.
An attached skill informs how the work is done: this stage keeps its own transitions, approval gates, and graph writes, and an attached skill that allocates an identifier, writes an item, or advances a status is out of contract. It is loaded for the technique, not for the graph.

## Next

`tspec-archive <change-id>` once verified.
