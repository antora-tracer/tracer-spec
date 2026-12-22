---
name: tspec-refine-change
description: >
  Use when one independently deliverable implementation change needs bounded scope, detailed requirements, test examples, or an estimatability decision.
argument-hint: "<change-id>"
license: MIT
compatibility: antora-tracer
allowed-tools: Bash(antora-tracer:*)
loads: stageSkills
---

Refine exactly one implementation change into a bounded, estimatable slice and testable requirements at the level change refinement owns.

## Process

0. Read tspec-write-item skill and follow the instructions.
1. Work with the user to define rationale, outcome, bounded scope, and exclusions. Link only applicable approved requirements at the broad levels with `addresses=REQ-NNN`.
2. Plan testable requirements at the level `tspec levels requirement` reports as `change-refinement`, each refining its applicable approved requirement with `refines`. Read the arc42 baseline, the design specifications, and the linked architecture and decision items, then create one durable DSN design item before the temporary task list. Record material alternatives and trade-offs, and declare exactly one form of architecture impact: an `affects=ARC-NNN` link to each architecture item the change touches, or the `architecture=none` attribute on the design header when it touches none. Link the requirements the design realizes with `realizes=REQ-NNN`, and each decision it rests on with `references=DEC-NNN`. Name each module design specification the change alters with `updates=DSP-NNN`.
When the design's approach turns on relations between parts — an ordered pipeline, a branch or guard sequence, a state transition, or a hand-off between components — state them as a diagram instead of prose.
Keep the source in `<docsRoot>/modules/specs/examples/diagrams/<DSN-id>-<slug>.puml` and include it from the design body inside a `[plantuml]` block, as `DSN-003-install-write-path.puml` and `ARC-002-stage-flow.puml` show.
Leave a design whose approach is three mechanical steps or a comparison of options as prose; a picture that restates the text earns nothing.
If a costly-to-reverse architecture choice remains unresolved, ask the user to select an option; do not finalize the design or create tasks until the user decides. Record the selected choice as a `decision` item with `kind=architecture`, linked to the change, relevant requirements, and affected architecture items. Keep domain and workflow choices as `decision` items with `kind=business`; record no decision for routine or implementation-detail choices.
3. Show the proposed requirements, complete design item, and any decision items with IDs, relations, and paths. Ask before saving. Save only the approved items to the resolved location.
4. Ask whether the user considers the slice estimatable. Mark the change `refined` only when the user confirms the scope and testable requirements are complete enough to estimate; otherwise keep its prior status, report gaps, and create no checklist.
5. Only after marking an estimatable change `refined`, create `tspec/<change-id>/tasks.md` from the accepted requirements and durable design. Tasks remain temporary; the design remains in the graph after archive.
   Every task line names the requirement or the design it serves — `REQ-NNN` or `DSN-NNN` — so the checklist can be read against the graph. A line that serves no single requirement cites the design.
   Verify the ordering rule holds: `tspec check <change-id>` must report `check=ok design=DSN-NNN`. A nonzero result means the checklist exists without a recorded design, or a requirement the design realizes is named by no task, or a task names an identifier the graph does not hold; resolve it before proceeding, since `validate` cannot see task files and will not catch any of the three.

## Review before proposing

Before showing the proposed items at step 3, run one pass over the whole candidate set and report only failures, one line each as `check — item IDs — evidence`; an empty result is stated as "no findings".

- [ ] No two new requirements state the same obligation at the same level
- [ ] No new requirement contradicts another requirement, the addressed requirement it refines, or the DSN design
- [ ] Every design whose approach turns on relations between parts carries a diagram of them
- [ ] Each `refines` child is narrower than the addressed requirement it refines, not a restatement of it
- [ ] Every addressed requirement carries a trace disposition: a use case that realizes, is constrained by, is governed by, or relies on it, or the architecture, decision, or external structure that handles it
- [ ] Every page a documentation item `documents=` from an addressed requirement is rechecked, or the change states that no page is affected
- [ ] No `<placeholder>` or literal `REQ-NNN` remains in a new item

The decidable checks live in the tooling, not here: `tspec check <change-id>` reports a missing design, a requirement the design realizes that no task names, and a task naming an identifier the graph does not hold (step 5).
The one rule still to be written lives in the pinned engine, tracked in `plans/refinement-lint-rules.md`. Per-requirement satisfaction against the implementation is the archive-time `tspec-conformance-reviewer`'s job, not this pass.

## Rules

- Handle one change per invocation. Never refine siblings or use ticket status as the change's readiness signal.
- Create/refine only the level `tspec levels requirement` reports as `change-refinement`; the broader levels belong to feature refinement.
- Each planned requirement states one SHALL: one obligation, one observable behaviour. Split obligations that sit at the same level; when they sit at different levels, refine the broader approved requirement instead of restating it.
- Before writing a requirement item, check its obligation against the role guidance's `Solution prescription` section (`antora-tracer role-guidance requirement --config traceability.yml --content`). A flagged mechanism is not a reason to drop the requirement: restate it as the observable outcome and record the mechanism as a `decision` item.
- Create each requirement you own `draft`, move it to `reviewed` once the refinement the user reviewed is recorded, and to `approved` on approval; never write it `approved` outright.
- Do not create external tickets, update ticket descriptions/status/estimates, or require epics/stories.
- Keep behavior scenarios in requirement prose; use distinct test items only when requested.

## Corrections

When the user corrects how this stage behaves, invoke `tspec-capture-feedback` before the stage finishes: it records the correction and its evidence in the feedback log, and it is the only writer of that log.

## Attached technique skills

When the project attaches technique skills to this stage under `stageSkills` in `tspec.yml`, load each attached skill the project holds before doing the stage's work.
An attached skill informs how the work is done: this stage keeps its own transitions, approval gates, and graph writes, and an attached skill that allocates an identifier, writes an item, or advances a status is out of contract.
