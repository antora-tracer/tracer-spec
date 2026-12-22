---
name: tspec-new-change
description: >
  Use when a user wants a new implementation change recorded from the current conversation or confirms a change sketch, whether or not it has an external ticket; not when the request is only a rough feature idea needing exploration.
argument-hint: "<change idea>"
license: MIT
compatibility: antora-tracer
allowed-tools: Bash(antora-tracer:*)
loads: stageSkills
---

Record one independently deliverable implementation change.

## Process

1. Read tspec-write-item skill instructions and follow it.
2. Read the conversation, relevant antora-tracer graph context. Gather rationale, observable outcome, out-of-scope boundaries, applicable approved requirements at the broad levels, and an `externalId` only when already known. Do not repeat information already given or read a tracker to fill gaps.
3. Keep the change to one independently deliverable slice. If purpose, outcome, exclusions, or applicable approved requirement links are unclear, ask. Do not split an umbrella request automatically. If no applicable approved requirement at the broad levels exists, stop and ask for it and for its trace disposition: the use case whose flow realizes, is constrained by, is governed by, or relies on the requirement, or the architecture, decision, or external structure that handles it. Do not create an unanchored change.
4. Prepare one proposed change item with `addresses=REQ-NNN` links to only applicable approved requirements. Include `externalId=<existing-id>` only if the change is associated with an existing external item. 
5. Show the complete proposed change item and any decision items, IDs, requirement links, and destinations. Ask before writing. Record every choice as a `decision` item, carrying `kind=architecture` for a costly-to-reverse architecture choice and `kind=business` for a domain or workflow choice; unresolved material choices are resolved during change design refinement, not chosen or placeholder-recorded here.
When the change concerns relations between parts, a workflow, or a lifecycle, show the proposed structure as an ASCII diagram in the proposal, before the item is written.
The proposal is chat text rather than a file, so it carries an ASCII sketch; a recorded design carries a rendered diagram instead.
6. Propose to hand the change off to a cold agent for review.
7. After approval, write only the previewed item(s), then propose to validate: `antora-tracer validate -i <docsRoot> --config traceability.yml`, where `<docsRoot>` is `tspec.yml`'s `docsRoot` (default `docs`), or the project's playbook when it has one. Fix validation errors before reporting the identifier and path. Fix validation errors before reporting the identifier and path.

## Fallback change format

```asciidoc
[#CHG-NNN, item, role=change, status=proposed, addresses=REQ-NNN, title="..."]
--
Rationale:: Why this independently deliverable change is needed.
Outcome:: What observable result it produces.
Out-of-scope:: What it excludes.
--
```

An item's relation list is appended at the end of its body when the component sets `asciidoc.attributes.traceability-links`, so `tracer:links[]` is placement rather than a switch: write it only to put the list elsewhere, or `tracer:outgoing[]` / `tracer:incoming[]` to render one direction.
A body with nothing else to say keeps the macro, because an item block with no content line is dropped at parse time.

Add `externalId=<existing-id>` to the header only when applicable.

## Rules

- `externalId` is optional shared scalar metadata, not a graph relation. Its presence never authorizes tracker access.
- Do not create, import, read, or update external tickets here. `tspec-track` remains the explicit workflow for supported ticket operations.
- Do not create detailed requirements or `tspec/<change-id>/tasks.md`; use `tspec-refine-change` after this proposed change is saved.
- Do not create requirements or decisions merely to complete a template.

## Corrections

When the user corrects how this stage behaves, invoke `tspec-capture-feedback` before the stage finishes: it records the correction and its evidence in the feedback log, and it is the only writer of that log.

## Attached technique skills

When the project attaches technique skills to this stage under `stageSkills` in `tspec.yml`, load each attached skill the project holds before doing the stage's work.
An attached skill informs how the work is done: this stage keeps its own transitions, approval gates, and graph writes, and an attached skill that allocates an identifier, writes an item, or advances a status is out of contract.

## Next

Refine this one change with `tspec-refine-change <change-id>`. The existing human acceptance and apply/archive lifecycle still applies.
