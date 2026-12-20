---
name: tspec-write-item
description: >
  Write one traceability item of any declared role (change, requirement, decision, test, or a growth role) and wire its relations.
argument-hint: "<role> [<id>]"
license: MIT
compatibility: antora-tracer
allowed-tools: Bash(antora-tracer:*)
---

Write one item of any declared role.

## Behavior

1. Confirm the role is declared in `traceability.yml` and resolve its guidance page and ID prefix with `antora-tracer role-guidance <role> --config traceability.yml --content`. Declared roles include `change`, `requirement`, `decision`, `test`, `use_case`, `architecture`, `design`, and `design_spec`; `adr` is retired and holds one superseded item.
2. Resolve the AsciiDoc content root: read `tspec.yml` and use its `docsRoot` (default `docs`), called `<docsRoot>` below.
3. Generate the next ID with `antora-tracer next-id --prefix <PREFIX> <playbook>`, or `--config traceability.yml -i <docsRoot>` when the project has no playbook; prefixes come from role guidance and are not reserved. Never assign an ID by hand or by incrementing a known one. Pass the playbook or `--config` so the project configuration loads — a bare `-i <docsRoot>` scan reads configuration only from the working directory, can miss an `idAllocation.endpoint`, and silently returns a local ID. When the configuration sets `idAllocation.endpoint`, the command requests the identifier from a shared allocator so concurrent authors cannot claim the same ID, and fails closed if the allocator is unreachable. If a duplicate ID is reported by a later `validate`, the allocator is the remedy, not a retry.
4. Locate destination of the item:
  * if antora-tracer query by-role <role> --json -i <docsRoot> returns items, use the directory of their sourceFile; 
  * otherwise use the destination named in antora-tracer role-guidance <role> --config traceability.yml --content; 
  * otherwise default to <docsRoot>/modules/specs/partials/<role>/ and its listing page <docsRoot>/modules/specs/pages/<role>.adoc. Add include::partial$<role>/<file>.adoc[] to the listing page (blank line before it).
5. Write the item under the resolved location with the status and fields from that role's guidance, and place its include in the listing section the role uses:
  * `requirement` — one partial per level and functional area named `<level>-<area>.adoc`; the listing nests areas under container headings (`==` container, `===` area), so place a new area include under the container from the xref:architecture.adoc[Building Block View] that the item belongs to. Do not split one area across files.
  * `use_case`, `change` — one partial per item, appended under `== Items`.
  * `test` — one partial per item, appended directly under the page title with no section heading.
  * `decision` — one partial per item, under `== Accepted` or `== Proposed` matching the item's status.
  * `design` — one partial per item, under a `== CHG-NNN — <change>` section titled with the change it records.
  * `architecture` — one partial per item; the architecture page includes it from the relevant arc42 section.
  * `design_spec` — one partial per item; the design specifications page includes it.
6. Route a superseded item to `<docsRoot>/modules/specs/partials/<role>/superseded.adoc` instead of leaving it among the live items, and include that file from the listing page with `[opts=optional]`. Never keep a `status=superseded` item in a normal collection partial.
7. Add only configured relations to existing IDs. Use a configured reverse relation when the canonical edge points from another role.

## Roles, prefixes, initial status


| Role | Collection directory | Listing page | Prefix | Initial status |
|------|----------------------|--------------|--------|----------------|
| change | partials/changes/ | pages/changes.adoc | CHG | proposed |
| requirement | partials/requirements/ | pages/requirements.adoc | REQ | draft |
| decision | partials/decisions/ | pages/decisions.adoc | DEC | proposed |
| use_case | partials/use-cases/ | pages/use-cases.adoc | UC | none |
| architecture | partials/architecture/ | pages/architecture.adoc | ARC | accepted |
| design | partials/designs/ | pages/designs.adoc | DSN | proposed |
| design_spec | partials/design-specs/ | pages/design-specs.adoc | DSP | accepted |
| decision (`kind=architecture`) | partials/decisions/ | pages/decisions.adoc | DEC | proposed |
| test | partials/tests/ | pages/tests.adoc | TST | none |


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
