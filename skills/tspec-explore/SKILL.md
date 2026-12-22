---
name: tspec-explore
description: >
  Use when the user wants to think through a change, requirement, or design decision before proposing or recording it, even without naming the workflow (for example, "should we add X?" or "help me understand Y first").
argument-hint: "<topic>"
license: MIT
compatibility: antora-tracer
loads: stageSkills
---

Explore a problem before deciding whether to propose a change.

**Explore mode is for understanding, not implementing.** Do not edit the repository, traceability docs, or external systems. Read files, search code, and run commands only when they are read-only. Put any scratch files or experiments in `/tmp`; avoid commands that alter repository or external state.

## Stance

- Be curious and grounded: investigate the actual codebase and ask focused questions when an answer would change the direction.
- Keep questions open-ended, not interrogative. Resolve what you can from the repository before asking the user.
- Stay exploratory rather than prescriptive; explain uncertainty and assumptions.

## Explore

- Clarify the goal and reframe the problem when useful.
- Inspect relevant code, documentation, and traceability items to map existing behavior, integration points, conventions, and constraints.
- Compare plausible options, trade-offs, risks, and dependencies. Recommend a path when the user asks or the evidence supports a clear choice.
- Surface important unknowns and small, read-only investigations that could resolve them.
- Use diagrams or tables only when they make the reasoning easier to follow. Keep diagrams plain ASCII for consistent rendering.
- Do not force a change: existing coverage, lack of a justified need, or a requirement-level need may be the right conclusion.
- For a justified feature-sized idea that is still rough, sketch candidate user use cases and outcomes at the broad levels. State assumptions and unanswered questions explicitly; do not turn the sketch into requirement items or save it.

## Output

For a justified change, end with a concise change sketch covering the rationale, intended outcome, and out-of-scope boundaries; label material assumptions or open questions. For rough feature ideas, include candidate use cases and outcomes at the broad levels in that sketch.

Every sketch states the branch that approved-requirement coverage decides, because it is the branch the next stage can act on: name the approved requirements at the broad levels the change would address, or state that no approved requirement covers the need. A need no approved requirement covers is feature refinement rather than a change, and `tspec-new-change` refuses an unanchored change.

If no change is warranted, state why. Distinguish an existing item that already covers the need from a need that is not justified. If the need is a requirement or another single traceability item rather than a change, say so instead of drafting a change sketch.

Do not write anything durable.

## Corrections

When the user corrects how this stage behaves, invoke `tspec-capture-feedback` before the stage finishes: it records the correction and its evidence in the feedback log, and it is the only writer of that log.

## Attached technique skills

When the project attaches technique skills to this stage under `stageSkills` in `tspec.yml`, load each attached skill the project holds before doing the stage's work.
An attached skill informs how the work is done: this stage keeps its own transitions, approval gates, and graph writes, and an attached skill that allocates an identifier, writes an item, or advances a status is out of contract.

## Next

- After the user confirms a sketch for a need no approved requirement covers, hand off to `tspec-refine-feature` to refine an existing feature ticket into approved graph items and an optional ticket-description section.
- After the user confirms an implementation change sketch that names the approved requirements at the broad levels it addresses, use `tspec-new-change` to record one implementation change against them; include optional `externalId` only when the change already has an external item.
- For a requirement or another single item, suggest `tspec-write-item` instead.
- If no change or item is warranted, explain the conclusion and stop.
