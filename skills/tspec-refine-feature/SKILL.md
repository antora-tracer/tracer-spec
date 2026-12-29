---
name: tspec-refine-feature
description: >
  Use when an existing feature ticket needs scope, use cases, requirements, readiness, or a TSPEC refinement summary.
argument-hint: "<feature-ticket-id>"
license: MIT
compatibility: antora-tracer
allowed-tools: Bash(antora-tracer:*, gh:*, curl:*, node:*)
loads: stageSkills
---

Refine one existing feature ticket into durable use cases and requirements at the levels feature refinement owns; keep the graph canonical and the tracker limited to an approved summary section.

## Process

1. Read the graph (prefer the project's Antora playbook; otherwise `tspec.yml`'s `docsRoot`), then `traceability.yml` and `tspec.yml`. Get ticket title/body with `tspec-track --read <feature-ticket-id>`. If `tracker.provider: none`, use only ticket text supplied by the user and prepare a manual section instead. Never infer ticket contents or contact an unconfigured provider.
2. Work interactively with the user to define candidate use cases, actors/goals/triggers/observable flows, and testable requirements. Resolve what can be read from the repo; label assumptions and keep unanswered questions visible. Use the existing `use_case` and `requirement` roles. Run `tspec levels requirement` and take the ladder it reports: the `level` attribute on role `requirement` is one of its `feature-refinement` levels. BDD examples stay as prose inside requirements, not separate scenario artifacts.
3. Plan all IDs, titles, item paths, `externalId=<id>` headers for externally linked items, and graph links before writing: each use case `leads_to` its derived requirement; a more detailed requirement `refines` its broader requirement. Follow role guidance and collection pages. Show the complete proposed graph with content, relations, paths, readiness, assumptions, and unanswered questions. Ask explicit approval to save these graph items; do not write until approved.
4. Write only the approved items as partials under `<docsRoot>/modules/specs/partials/<role>/`, where `<docsRoot>` is `tspec.yml`'s `docsRoot` (default `docs`). Append each requirement to the grouped partial for its level and functional area, and add an include to `pages/requirements.adoc` only when the group file is new. The requirements listing nests areas under container headings, so a new area goes under the container from the xref:architecture.adoc[Building Block View] that the requirement belongs to. Write each use case as its own partial under `partials/use-cases/` and include it from `pages/use-cases.adoc` under `== Items`. For every functional area that receives a requirement led to by a new use case, render that use case in the area on `pages/requirements.adoc` with a `tracer:embed[UC-NNN]` line; the use case partial stays included once, from `pages/use-cases.adoc`. A superseded item moves to `partials/<role>/superseded.adoc` rather than staying among the live items. Unresolved questions are recorded on the relevant draft items or as explicit refinement notes; partial approved work remains `status=draft`. Run `antora-tracer validate -i docs --config traceability.yml`; resolve validation errors before preparing any ticket section. The graph is canonical and stays saved if a later tracker update fails.
5. Ask whether the user considers the feature complete and estimatable. Only after the user explicitly confirms both and reviews the requirements, advance every eligible requirement through the configured `draft -> reviewed -> approved` transitions, leaving `reviewed` as the record of that review so approval never skips it. Do not infer estimatability, set estimates, or prioritize work. If gaps remain, report `needs refinement` and the specific open questions; keep affected requirements draft. Report readiness as `estimatable` only after that user confirmation.
6. Prepare a concise exact ticket section headed `## TSPEC refinement` for Markdown, or an equivalent ADF level-2 heading. Include summary, readiness (`estimatable` or `needs refinement`) and gaps, plus each graph item's ID, title, and repository-relative path. Show the complete section and ask for separate explicit approval to update the ticket.
7. With provider configured, after approval invoke `tspec-track --update-refinement <feature-ticket-id>`. It must re-read and abort/re-preview if the body changed since preview. If the body is unchanged and safe, only the unique section is replaced; on failure, report that the graph remains canonical and provide the exact section for retry. With provider `none`, do not invoke a provider: return the approved section for the user to paste manually.

## Review before proposing

Before showing the proposed graph at step 3, run one pass over the whole candidate graph and report only failures, one line each as `check — item IDs — evidence`; an empty result is stated as "no findings".

- [ ] Every new requirement is reached by a use case through `leads_to`
- [ ] Every new use case leads to at least one requirement, or names its blocking open question
- [ ] No two requirements state the same obligation at the same level
- [ ] No two use cases share an actor and goal
- [ ] Every new requirement carries a level `tspec levels requirement` reports under `feature-refinement`
- [ ] Each `refines` child is narrower than its parent
- [ ] No requirement contradicts another requirement or a use-case postcondition
- [ ] Every goal in the feature ticket has a use case
- [ ] No `<placeholder>` or literal `REQ-NNN` remains in a new item

Per-item writing rules (specific actor, one SHALL, the `Solution prescription` checklist) live in the role guidance; this pass covers only cross-item findings.

## Readiness and safety

- Each planned requirement states one SHALL: one obligation, one observable behaviour. Split obligations that sit at the same level; when they sit at different levels, make the broader one the parent and `refines` it from the child.
- Before writing a requirement item, check its obligation against the role guidance's `Solution prescription` section (`antora-tracer role-guidance requirement --config traceability.yml --content`). A flagged mechanism is not a reason to drop the requirement: restate it as the observable outcome and record the mechanism as a `decision` item.
- An incomplete but user-approved graph is useful: retain approved partial items as drafts and questions, rather than refusing to save the partial refinement.
- Never update the ticket before graph validation or without the separate approval for its exact section. Graph-item approval is not ticket-update approval.
- Ticket description summarizes graph references; it does not replace the graph or carry a second full copy of the requirements.
- Never create a feature ticket, set estimates, or change backlog/status state.

## Corrections

When the user corrects how this stage behaves, invoke `tspec-capture-feedback` before the stage finishes: it records the correction and its evidence in the feedback log, and it is the only writer of that log.

## Attached technique skills

When the project attaches technique skills to this stage under `stageSkills` in `tspec.yml`, load each attached skill the project holds before doing the stage's work.
An attached skill informs how the work is done: this stage keeps its own transitions, approval gates, and graph writes, and an attached skill that allocates an identifier, writes an item, or advances a status is out of contract.
