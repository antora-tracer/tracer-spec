---
name: tspec-write-item
description: >
  Write one traceability item of any declared role (change, requirement, decision, test, or a growth role) and wire its relations.
argument-hint: "<role> [<id>]"
license: MIT
compatibility: antora-tracer
requires: [write-item]
allowed-tools: Bash(antora-tracer:*)
---

Write one item of any declared role.

## Procedure

The antora-tracer `write-item` skill owns the procedure: it resolves the role's
guidance, allocates the ID, runs the read-only review, and writes only after the
user's explicit confirmation. Load it and follow it. This skill adds where the
item and its include go in a Tracer Spec project, and nothing else.

Install it before the first item: `antora-tracer skills install <harness>`
installs the core skills into `~/.agents/skills/`, `~/.claude/skills/`, or
`~/.codex/skills/` (`pi install npm:@antora-tracer/core` loads them from the
package instead). When a harness directory holds no copy, read
`node_modules/@antora-tracer/core/skills/write-item/SKILL.md` directly.
`tspec check --all` reports a `requires` name that resolves in neither place.

Read the role's prefix and initial status from the same command that resolves
its guidance — `antora-tracer role-guidance <role> --config traceability.yml --json`
reports `idPrefix` and the role's `metadata`. A role whose metadata declares no
`initialStatus` carries no status attribute. Declared roles include `change`,
`requirement`, `decision`, `test`, `use_case`, `architecture`, `design`, and
`design_spec`; `adr` is retired and holds one superseded item.

## Placement

1. Resolve the AsciiDoc content root: read `tspec.yml` and use its `docsRoot`
   (default `docs`), called `<docsRoot>` below.
2. Locate the destination of the item:
  * if `antora-tracer query by-role <role> --json -i <docsRoot>` returns items, use the directory of their sourceFile;
  * otherwise use the destination named in `antora-tracer role-guidance <role> --config traceability.yml --content`;
  * otherwise default to `<docsRoot>/modules/specs/partials/<role>/` and its listing page `<docsRoot>/modules/specs/pages/<role>.adoc`. Add `include::partial$<role>/<file>.adoc[]` to the listing page (blank line before it).
3. Place its include in the listing section the role uses:
  * `requirement` — one partial per level and functional area named `<level>-<area>.adoc`; the listing nests areas under container headings (`==` container, `===` area), so place a new area include under the container from the xref:architecture.adoc[Building Block View] that the item belongs to. Do not split one area across files.
  * `use_case`, `change` — one partial per item, appended under `== Items`.
  * `test` — one partial per item, appended directly under the page title with no section heading.
  * `decision` — one partial per item, under `== Accepted` or `== Proposed` matching the item's status.
  * `design` — one partial per item, under a `== CHG-NNN — <change>` section titled with the change it records.
  * `architecture` — one partial per item; the architecture page includes it from the relevant arc42 section.
  * `design_spec` — one partial per item; the design specifications page includes it.
4. Route a superseded item to `<docsRoot>/modules/specs/partials/<role>/superseded.adoc` instead of leaving it among the live items, and include that file from the listing page with `[opts=optional]`. Never keep a `status=superseded` item in a normal collection partial.
5. Add only configured relations to existing IDs. Use a configured reverse relation when the canonical edge points from another role.

## Roles and destinations

| Role | Collection directory | Listing page |
|------|----------------------|--------------|
| change | partials/changes/ | pages/changes.adoc |
| requirement | partials/requirements/ | pages/requirements.adoc |
| decision | partials/decisions/ | pages/decisions.adoc |
| use_case | partials/use-cases/ | pages/use-cases.adoc |
| architecture | partials/architecture/ | pages/architecture.adoc |
| design | partials/designs/ | pages/designs.adoc |
| design_spec | partials/design-specs/ | pages/design-specs.adoc |
| test | partials/tests/ | pages/tests.adoc |

A decision with `kind=architecture` is still a `decision`: it goes in
`partials/decisions/` with its own prefix.

## Relations

- use_case → requirement: `leads_to=REQ-NNN`
- change → requirement: `addresses=REQ-NNN`
- change → decision or design: `records=<ID>`
- change → architecture: `updates=ARC-NNN`
- architecture → architecture: `composes=ARC-NNN`; architecture → requirement: `realizes=REQ-NNN`
- architecture → decision and change → design reverse links: `decided_by=DEC-NNN`, `recorded_by=CHG-NNN`
- design → requirement, architecture, or decision: `realizes=REQ-NNN`, `affects=ARC-NNN`, `references=DEC-NNN`
- decision → requirement, architecture, or the retired adr: `leads_to=REQ-NNN`, `decides=ARC-NNN`, `supersedes=ADR-NNN`
- change → design_spec, and design → design_spec: `updates=DSP-NNN`
- design_spec → requirement: `realizes=REQ-NNN`; design_spec → design_spec: `supersedes=DSP-OLD`
- decision → requirement or architecture: `leads_to=REQ-NNN`, `decides=ARC-NNN`; decision → change reverse link: `recorded_by=CHG-NNN`
- decision → decision: `supersedes=DEC-NNN`
- requirement → requirement: `refines=REQ-PARENT`, `supersedes=REQ-OLD`
- test → requirement: `verifies=REQ-NNN`

Use only relations enabled by the project's `traceability.yml`; configured reverse names may also be authored.

## Item format

```asciidoc
[#<ID>, item, role=<role>, status=<state>, <relation>=<ID>, title="..."]
--
<body>
--
```

An item's relation list is appended at the end of its body when the component sets `asciidoc.attributes.traceability-links`, so `tracer:links[]` is placement rather than a switch: write it only to put the list elsewhere, or `tracer:outgoing[]` / `tracer:incoming[]` to render one direction.
A body with nothing else to say keeps the macro, because an item block with no content line is dropped at parse time.

## Guidelines

- One sentence per line.
- A `requirement` item states one SHALL: one obligation, one observable behaviour. Split obligations that sit at the same level into separate items; when they sit at different levels, state the broader one in a parent requirement and `refines` it. A prohibition is its own item. See the role guidance's Atomicity section.
- Check the obligation against the role guidance's `Solution prescription` section before writing: restate a flagged mechanism as the observable outcome and record the mechanism as a `decision` item.
