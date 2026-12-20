import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

// An item states its relations as attributes on its header line. Either other
// spelling inside the block body is inert — an attribute line there is not a
// header attribute, and a link macro there is read as prose — so a template a
// writer copies would produce an item with no relations at all. These are the
// templates a writer copies, so the position is what this file pins.

const RELATION_ATTRIBUTE = /^([a-z_]+)=([A-Z]+-[A-Z0-9]+(?:[ \t]+[A-Z]+-[A-Z0-9]+)*)$/;
const RELATION_MACRO = /^([a-z_]+):([A-Z]+-[A-Z0-9]+)\[\]$/;

const relationInBody = (line) => RELATION_ATTRIBUTE.test(line) || RELATION_MACRO.test(line);
const ITEM_HEADER = /^\[#[^,\]]+,\s*item,/;
const REPO = join(import.meta.dirname, "..");

// The documentation item's body is the macro alone, because a block with no
// content line is dropped at parse time -- `antora-tracer validate` reports
// "has no content block (missing delimiter)" and the item leaves the graph.
// Every other template relies on the component attribute appending the list,
// so teaching the macro there would show a writer a line that renders nothing.
const LINKS_MARKER = /^tracer:links\[\]$/;
const DOCUMENTATION_TEMPLATE = "docs/modules/specs/pages/guidance/documentation.adoc";

function blocks(text) {
  const lines = text.split("\n");
  const found = [];
  for (let i = 0; i < lines.length; i++) {
    if (!ITEM_HEADER.test(lines[i]) || lines[i + 1]?.trim() !== "--") continue;
    const body = [];
    let j = i + 2;
    while (j < lines.length && lines[j].trim() !== "--") body.push(lines[j++]);
    found.push({ header: lines[i], body });
  }
  return found;
}

function templateFiles() {
  const pages = (directory) =>
    readdirSync(join(REPO, directory))
      .filter((name) => name.endsWith(".adoc"))
      .map((name) => join(directory, name));
  return [
    ...pages("docs/modules/specs/pages/guidance"),
    ...pages("templates/__DOCS__/modules/specs/pages/guidance"),
    ...pages("templates/__DOCS__/modules/specs/pages"),
    // The skills' item-format blocks are templates a writer copies too.
    join("skills", "tspec-new-change", "SKILL.md"),
    join("skills", "tspec-write-item", "SKILL.md"),
  ];
}

test("no item template states a relation inside the block body", () => {
  const offenders = [];
  for (const file of templateFiles()) {
    for (const block of blocks(readFileSync(join(REPO, file), "utf8"))) {
      for (const line of block.body) {
        if (relationInBody(line.trim())) offenders.push(`${file}: ${line.trim()}`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});

test("only the documentation template carries the links macro", () => {
  const carrying = templateFiles().filter((file) =>
    blocks(readFileSync(join(REPO, file), "utf8")).some((block) =>
      block.body.some((line) => LINKS_MARKER.test(line.trim())),
    ),
  );
  assert.deepEqual(carrying, [DOCUMENTATION_TEMPLATE]);
});

test("the templates pin relations on the header line", () => {
  const headers = templateFiles().flatMap((file) =>
    blocks(readFileSync(join(REPO, file), "utf8"))
      .map((block) => block.header)
      .filter((header) => /[a-z_]+=[A-Z]+-[A-Z0-9]+/.test(header)),
  );
  // `adr`, `architecture`, `change`, `decision`, `design`, `design-spec`,
  // `documentation`, and `use-case` each declare at least one relation.
  assert.ok(headers.length >= 8, `expected at least 8 templates with a header relation, found ${headers.length}`);
});
