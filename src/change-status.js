import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { execFileSync } from "node:child_process";
import {
  ConfigLoader,
  RequirementsTraceabilityExtension,
  harvestFilesIntoGraph,
  harvestSiteFiles,
  itemBlockBoundsAtLine,
  playbookConfigPath,
} from "@antora-tracer/core";
import { fileURLToPath } from "node:url";
import { load as yamlLoad } from "js-yaml";
import { readTspecConfig, resolveContentRoot, resolvePlaybook } from "./docs-root.js";
import { TOOLS } from "./scaffold.js";

const SKIP_DIRS = new Set(["node_modules", "build", "public", ".git", ".pnpm-store"]);

/**
 * The workflow action that moves a change on from each lifecycle state.
 *
 * The mapping is a hint for a reader deciding what to do next; the skills stay
 * authoritative for how an action is performed. A state the table does not name
 * reports `?` rather than a guess, so a project that renames its lifecycle gets
 * an overview without guidance instead of wrong guidance.
 */
const NEXT_ACTION = {
  proposed: "refine-change",
  refined: "accept",
  accepted: "apply-change",
  implemented: "verify",
  verified: "archive",
};

/**
 * The ordered level ladder a role's requirements use, broad to narrow.
 *
 * The ladder is the project's own vocabulary, declared under
 * `roleMetadata.<role>.levels`. Core merges that key through `extends` per role
 * and per key, so a project overrides one role's levels without restating the
 * rest. A project that declares none gets the ladder the workflow already
 * assumes, so no existing project changes behavior.
 */
const DEFAULT_LEVELS = ["product", "component", "software"];

function resolveLevels(config, role = "requirement") {
  const declared = config?.roleMetadata?.[role.toLowerCase()]?.levels;
  const levels = (Array.isArray(declared) ? declared : declared === undefined ? [] : [declared])
    .map((level) => String(level).trim())
    .filter(Boolean);
  return levels.length > 0 ? levels : DEFAULT_LEVELS;
}

function collectAdocFiles(root) {
  const files = [];
  const walk = (directory, relative = "") => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) {
          walk(join(directory, entry.name), join(relative, entry.name));
        }
      } else if (entry.isFile() && entry.name.endsWith(".adoc")) {
        files.push({
          path: join(relative, entry.name),
          content: readFileSync(join(directory, entry.name), "utf8"),
        });
      }
    }
  };
  walk(root);
  return files;
}

function duplicateItemIds(parsed) {
  const seen = new Set();
  const duplicates = new Set();
  for (const item of parsed.result.items) {
    if (seen.has(item.id)) duplicates.add(item.id);
    else seen.add(item.id);
  }
  // The parser skips a same-file redefinition instead of returning it as a
  // second item, so it surfaces only as a `duplicate_id` error. That error
  // carries no structured id field, so read the id from the message's leading
  // clause, which is its stable part. Do not match the trailing sentence: it
  // already changed once (core 0.34.0 replaced "An item with this ID already
  // exists." with the two source locations), which silently stopped a
  // duplicated id from being rejected.
  for (const error of parsed.result.errors) {
    if (error.type !== "duplicate_id") continue;
    const match = /^Duplicate item ID: ([^\s.]+)\./.exec(error.message);
    if (match) duplicates.add(match[1]);
  }
  return duplicates;
}

function isActionable(item, graph) {
  const children = graph
    .getReverseRelationships(item.id, "refines")
    .map((relation) => graph.getItem(relation.fromId))
    .filter((child) => child?.role === "change");
  const childResults = children.map((child) => isActionable(child, graph));

  if (item.status === "closed" || item.status === "rejected") return false;
  if (children.length === 0) {
    return item.status === "refined" || item.status === "accepted";
  }
  return childResults.every(Boolean);
}
function assertAcyclicChangeRefinements(graph) {
  const visiting = new Set();
  const visited = new Set();
  const visit = (item) => {
    if (visiting.has(item.id)) {
      throw new Error(`Cycle in change refinement links at ${item.id}`);
    }
    if (visited.has(item.id)) return;
    visiting.add(item.id);
    for (const relation of graph.getReverseRelationships(item.id, "refines")) {
      const child = graph.getItem(relation.fromId);
      if (child?.role === "change") visit(child);
    }
    visiting.delete(item.id);
    visited.add(item.id);
  };
  for (const item of graph.getItemsByRole("change")) visit(item);
}

/**
 * The git worktree enclosing a path, or undefined when none does.
 */
function gitWorktreeOf(start) {
  let directory = resolve(start);
  for (;;) {
    if (existsSync(join(directory, ".git"))) return directory;
    const parent = resolve(directory, "..");
    if (parent === directory) return undefined;
    directory = parent;
  }
}

/**
 * Assert every harvested content source resolves to a commit.
 *
 * Antora 3.2's content aggregator reads a local source's working tree even when
 * the repository has no commit, where 3.1 resolved no files. The workflow's
 * "the graph matches a commit" guarantee — the `HEAD` baseline `tspec archive`
 * diffs against — must not rest on that incidental behaviour, so it is asserted
 * here: every source's worktree must have a resolvable `HEAD`.
 */
function assertSourcesAreCommitted(files, projectDirectory) {
  const roots = new Set();
  for (const file of files) {
    if (file.sourceRoot) roots.add(file.sourceRoot);
  }
  if (roots.size === 0) roots.add(resolve(projectDirectory));
  for (const root of roots) {
    const worktree = gitWorktreeOf(root);
    if (!worktree) {
      throw new Error(
        `Content source '${root}' is not inside a git worktree; the graph must match a commit.`,
      );
    }
    try {
      execFileSync("git", ["-C", worktree, "rev-parse", "--verify", "HEAD"], {
        stdio: "ignore",
      });
    } catch {
      throw new Error(
        `Content source '${root}' has no commit at HEAD. Commit the content before harvesting, so the graph matches a commit.`,
      );
    }
  }
}

/**
 * Build the graph from an Antora playbook's content sources.
 *
 * A playbook is the project's own description of where its content lives, so
 * harvesting it yields the graph the site publishes: every content source, with
 * each item scoped by component and version. That is the only way to hold two
 * same-ID items from different components, which the single-directory walk
 * reports as a duplicate. `harvestFilesIntoGraph` canonicalizes once after the
 * last file, so the graph is complete when this returns.
 *
 * The harvest is rejected unless every content source resolves to a commit (see
 * `assertSourcesAreCommitted`), and a harvest that yields no items is an error,
 * not an empty pass: reporting a graph of nothing would read as "no problems
 * found".
 */
async function loadGraphFromPlaybook(projectDirectory, playbookPath, configPath, allowEmpty = false) {
  const configLoader = new ConfigLoader();
  configLoader.load(configPath);
  const extension = new RequirementsTraceabilityExtension(configLoader);
  const files = await harvestSiteFiles(resolve(projectDirectory, playbookPath));
  assertSourcesAreCommitted(files, projectDirectory);
  const diagnostics = harvestFilesIntoGraph(extension, files);
  // Every source the harvest read is carried, not only the playbook: the
  // sources resolved to a commit, since `assertSourcesAreCommitted` ran, so the
  // empty result is a property of the content under them, and an operator has
  // to know which source to open.
  // A caller that reports rule violations reads the empty graph instead, so the
  // rule names the same sources; every other reader gets the error, because it
  // has no rule to report through and an empty graph would read as a clean one.
  const roots = [...new Set(files.map((file) => file.sourceRoot).filter(Boolean))];
  if (extension.getAllItems().length === 0 && !allowEmpty) {
    const where = roots.length > 0 ? roots.join(", ") : resolve(projectDirectory);
    throw new Error(
      `Playbook '${playbookPath}' harvested no items from ${where}. ` +
        "The content sources resolved to a commit, so no item is declared under them.",
    );
  }
  // The graph reports a duplicate per component version, which is the identity
  // a harvested graph uses. Scanning every item by bare ID would report the
  // same ID in two components as a duplicate — the false positive a playbook
  // exists to avoid.
  const duplicates = extension.graph.getDuplicateWarnings();
  if (duplicates.length > 0) {
    throw new Error(`Duplicate item ID in project graph: ${duplicates[0].message}`);
  }
  return {
    graph: extension.graph,
    config: configLoader.getConfig(),
    files,
    warnings: diagnostics.warnings,
    source: { kind: "playbook", path: playbookPath, roots },
    historyRelations: declaredHistoryRelations(configPath),
  };
}

/**
 * Build the graph for a workflow command.
 *
 * The source is chosen so the graph is the one the project publishes:
 *
 * 1. An explicit `--docs` path keeps the local walk, so a caller can still
 *    point at one directory.
 * 2. Otherwise, an Antora playbook at `options.playbook` (default
 *    `antora-playbook.yml`) is harvested, which spans every content source.
 * 3. Otherwise, the local walk over the configured `docsRoot` runs, so a
 *    project with no playbook still works.
 *
 * The parsed files and the parser's warnings come back with the graph: a rule
 * whose subject the parser dropped cannot read the graph for it — the item is
 * exactly what is missing — so it reads the file and the parser's own report.
 */
async function loadGraph(projectDirectory, options = {}) {
  // An explicit `--docs` path keeps the local walk and bypasses the playbook.
  const playbookPath =
    options.docs === undefined ? resolvePlaybook(projectDirectory, options.playbook) : undefined;

  // The traceability model comes from the playbook that resolves when the
  // command names none, which is the precedence the core CLI applies.
  const declared = playbookPath
    ? await playbookConfigPath(resolve(projectDirectory, playbookPath)).catch(() => undefined)
    : undefined;
  const configPath = resolve(projectDirectory, options.config ?? declared ?? "traceability.yml");

  if (playbookPath) {
    return loadGraphFromPlaybook(projectDirectory, playbookPath, configPath, options.allowEmpty === true);
  }

  const configLoader = new ConfigLoader();
  configLoader.load(configPath);
  const extension = new RequirementsTraceabilityExtension(configLoader);
  const docsRoot = resolveContentRoot(projectDirectory, options);
  const files = collectAdocFiles(resolve(projectDirectory, docsRoot));
  const parsed = extension.processFiles(files);
  const duplicateIds = duplicateItemIds(parsed);
  if (duplicateIds.size > 0) {
    throw new Error(`Duplicate item ID in project graph: ${duplicateIds.values().next().value}`);
  }
  return {
    graph: extension.graph,
    config: configLoader.getConfig(),
    files,
    warnings: parsed.result.warnings,
    source: { kind: "directory", path: docsRoot },
    historyRelations: declaredHistoryRelations(configPath),
  };
}

/**
 * Relation macros a document spells as `name:PREFIX-ID[]`: backticked in prose,
 * bare inside a template's source block.
 *
 * The colon, the ID shape, and the trailing brackets keep ordinary prose from
 * reading as a declaration.
 */
function macrosIn(text) {
  // A relation is named in the reference table's first cell in the form the
  // items state it: the header attribute `addresses=REQ-001`, or the link macro
  // `addresses:REQ-001[]` a table written before the migration spells.
  const found = [];
  for (const match of text.matchAll(
    /`?([a-z_]+):([A-Z]+)-[A-Z0-9]+\[\]`?|`?([a-z_]+)=([A-Z]+)-[A-Z0-9]+`?/g,
  )) {
    const [, macroName, macroPrefix, attributeName, attributePrefix] = match;
    found.push({ name: macroName ?? attributeName, prefix: macroPrefix ?? attributePrefix });
  }
  return found;
}

/**
 * States a reference page documents, per role.
 *
 * The state table mixes names with explanation and lists two roles in one row,
 * so the backticked lowercase identifiers of a row's second cell are read as
 * the documented states. Names the configuration declares as relations are
 * excluded: the `design_spec` row names `supersedes` beside its two states.
 */
function documentedStates(text, excluded = new Set()) {
  const states = new Map();
  const header = "| Role | States or status convention";
  let inTable = false;
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!inTable) {
      if (trimmed === header) inTable = true;
      continue;
    }
    if (trimmed === "|===") break;
    if (!trimmed.startsWith("|")) continue;
    const cells = trimmed.slice(1).split("|").map((cell) => cell.trim());
    if (cells.length < 2) continue;
    const names = [...cells[1].matchAll(/`([a-z_]+)`/g)]
      .map((match) => match[1])
      .filter((name) => !excluded.has(name));
    for (const role of cells[0].split(",").map((entry) => entry.trim()).filter(Boolean)) {
      states.set(role, names);
    }
  }
  return states;
}

/**
 * The relations `traceability.yml` declares, keyed by name pair and role pair.
 *
 * A declaration and a table row are compared at relation level rather than by
 * name, because one primary name can be declared for several role pairs and a
 * row may spell the configured reverse direction.
 */
function declaredRelations(relations = {}) {
  const declared = new Map();
  for (const [source, targets] of Object.entries(relations)) {
    for (const [target, types] of Object.entries(targets)) {
      for (const [primary, definition] of Object.entries(types)) {
        const relation = { name: primary, reverse: definition?.reverse, source, target };
        declared.set(relationKey(relation), relation);
      }
    }
  }
  return declared;
}

/**
 * Identify a relation by what a declaration and a table row must both carry:
 * its two names and its two roles, each compared as a set, so a row that writes
 * the configured reverse spelling documents the same relation.
 */
function relationKey({ name, reverse, source, target }) {
  const names = [name, reverse].filter(Boolean).sort();
  return `${names.join("/")}:${[source, target].sort().join(",")}`;
}

/**
 * `historyRelations` as the project declares it.
 *
 * The names are read from the file rather than from the loaded configuration:
 * the core carries the keys a release knows and drops one it does not when the
 * configuration extends a preset, which every project extending `minimal`
 * does. A name no `relations` entry declares is ignored here; the core rejects
 * it once its own reader ships.
 */
function declaredHistoryRelations(configPath) {
  const declared = yamlLoad(readFileSync(configPath, "utf8"))?.historyRelations;
  return Array.isArray(declared) ? declared.map((name) => String(name).toLowerCase()) : [];
}

/**
 * The relation types that record what a past change did rather than what is
 * true now, so a link of one of them is history rather than a stale claim when
 * the item it names is retired.
 *
 * `historyRelations` names them in either spelling; the graph stores the
 * declared primary, so a configured reverse name resolves to its primary
 * through the declared relations. The supersession pair is always history, as
 * the core classifies it, and a name no `relations` entry declares adds
 * nothing.
 */
function historyRelationTypes(relations = {}, configured = []) {
  const history = new Set(["supersedes", "superseded_by"]);
  const named = new Set(
    (Array.isArray(configured) ? configured : []).map((name) => String(name).toLowerCase()),
  );
  if (named.size === 0) return history;
  for (const { name, reverse } of declaredRelations(relations).values()) {
    if (named.has(name) || (reverse && named.has(reverse))) history.add(name);
  }
  return history;
}

/**
 * The role each declared ID prefix belongs to, so a table row's target prefix
 * is read as the role the relation points at.
 */
function rolePrefixes(roleGuidance = {}) {
  const prefixes = new Map();
  for (const [role, entry] of Object.entries(roleGuidance)) {
    if (entry?.idPrefix) prefixes.set(entry.idPrefix, role);
  }
  return prefixes;
}

/**
 * The relations a reference page's relation table documents.
 *
 * A row names a macro, its reverse, the roles that author it, and the target's
 * ID prefix, so one row can document several relations: every authoring role
 * pairs with the role the prefix belongs to. A prefix no role declares stays as
 * written, so the row cannot match a declaration by accident.
 */
function documentedRelations(text, prefixes) {
  const documented = new Map();
  const header = "| Macro | Asserts | Authored at | Coverage | On supersession";
  let inTable = false;
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!inTable) {
      if (trimmed === header) inTable = true;
      continue;
    }
    if (trimmed === "|===") break;
    if (!trimmed.startsWith("|")) continue;
    const cells = trimmed.slice(1).split("|").map((cell) => cell.trim());
    if (cells.length < 3) continue;
    const [macro] = macrosIn(cells[0]);
    if (!macro) continue;
    const reverse = /\s\/\s*`?([a-z_]+)`?/.exec(cells[0])?.[1];
    const target = prefixes.get(macro.prefix) ?? macro.prefix;
    for (const source of cells[2].split(",").map((role) => role.trim()).filter(Boolean)) {
      const relation = { name: macro.name, reverse, source, target };
      documented.set(relationKey(relation), relation);
    }
  }
  return documented;
}

/**
 * Expand a set of states through a role's declared transitions.
 *
 * `validation.<role>.<status>.requiresRoles` names the state a rule starts at,
 * but the rule binds every state reachable from it: a change that slipped past
 * `accepted` into `verified` is still bound by the acceptance requirement.
 */
function reachableStates(start, transitions = {}) {
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length > 0) {
    for (const next of transitions[queue.shift()] ?? []) {
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return seen;
}

/**
 * The change states a project's declared lifecycle cannot leave.
 *
 * A state with no outgoing transition cannot move, which is how the change
 * overview leaves the archive out of its queue and how the delivery report
 * reads the abandoned states without naming `rejected`.
 */
function terminalStates(config) {
  const states = config.workflow?.change?.states ?? [];
  const transitions = config.workflow?.change?.transitions ?? {};
  return new Set(
    states.filter((state) => Array.isArray(transitions[state]) && transitions[state].length === 0),
  );
}

/**
 * Check the rules `antora-tracer validate` does not enforce.
 *
 * Core parses and validates the graph's roles, relations, and dangling
 * references, but reads neither `workflow.<role>.states` nor
 * `validation.<role>.<status>.requiresRoles`. Both are declared in
 * `traceability.yml` and would otherwise be inert, so this reports them from
 * the same graph core produces. Read-only; the caller decides what to do.
 */
export async function checkGraphRules(projectDirectory, options = {}) {
  const { graph, config, files, warnings, source, historyRelations } = await loadGraph(
    projectDirectory,
    {
      ...options,
      allowEmpty: true,
    },
  );
  const docsRoot = resolveContentRoot(projectDirectory, options);
  const violations = [];

  // Every rule below reads parsed items, so a content root that declares none
  // passes all of them and the command reports a clean graph. The graph source
  // is named because a reader has to open it to find out why it is empty.
  const graphSource = source?.path ?? docsRoot;
  if (graph.getAllItems().length === 0) {
    const roots = source?.roots ?? [];
    const from =
      roots.length > 0
        ? `; its content sources resolved to a commit: ${roots.join(", ")}`
        : "";
    violations.push({
      rule: "empty-graph",
      id: graphSource,
      message: `the graph source '${graphSource}' declares no items${from}`,
    });

    // The block form an earlier release shipped declares an item through `id`
    // and `role` attributes, and the parser locates an item only in the
    // anchor-block form, so such a corpus parses to zero items and raises
    // nothing at all. Naming each block is what tells it apart from a root that
    // holds prose only.
    const legacyDeclaration = /^\s*\[item\s*,[^\]]*\bid\s*=[^\]]*\brole\s*=/;
    for (const file of files ?? []) {
      for (const line of String(file.content ?? "").split("\n")) {
        if (!legacyDeclaration.test(line)) continue;
        violations.push({
          rule: "unrecognized-declaration",
          id: file.path,
          message: `declares an item in a form the workflow does not recognize: ${line.trim()}`,
        });
      }
    }
  }

  for (const item of graph.getAllItems()) {
    const states = config.workflow?.[item.role]?.states;
    if (!states) continue;
    if (!states.includes(item.status)) {
      violations.push({
        rule: "status-state",
        id: item.id,
        message: item.status
          ? `status '${item.status}' is not a declared state for role '${item.role}' (${states.join(", ")})`
          : `role '${item.role}' declares states (${states.join(", ")}) but the item carries no status`,
      });
    }
  }

  // A requirement's `level` is item metadata nothing reads: `validate` accepts
  // any value, no lint rule names it, and the ladder itself lives in skill
  // prose, so a misspelled level is silent and a project whose tiers are named
  // differently cannot use the skills unmodified. REQ-253 and REQ-256 state the
  // two obligations, and both read the ladder the project declares.
  const levels = resolveLevels(config, "requirement");
  const levelIndex = new Map(levels.map((level, index) => [level, index]));
  const itemsById = new Map(graph.getAllItems().map((item) => [item.id, item]));

  for (const item of graph.getItemsByRole("requirement")) {
    const level = item.attributes?.level;
    // A requirement that carries no level is a different defect, and one no
    // rule here states: the ladder says which values are legal, not that the
    // attribute is required.
    if (level === undefined || level === "") continue;
    if (levelIndex.has(level)) continue;
    violations.push({
      rule: "undeclared-level",
      id: item.id,
      message: `level '${level}' is not one the project declares for role 'requirement' (${levels.join(", ")})`,
    });
  }

  // The direction is the whole question: a `refines` link runs from the narrower
  // requirement to the broader one, so a link that points down the ladder is the
  // defect. An obligation that stands on its own carries no link at all, and
  // nothing here can tell it from a missing parent, so it is not reported
  // (DEC-036). A reverse-authored link is not read separately: core flips it to
  // its primary direction and type when it canonicalizes the graph.
  for (const relation of graph.getAllRelationships()) {
    if (relation.type !== "refines") continue;
    const declaring = itemsById.get(relation.fromId);
    const target = itemsById.get(relation.targetId);
    if (declaring?.role !== "requirement" || target?.role !== "requirement") continue;
    const declaringIndex = levelIndex.get(declaring.attributes?.level);
    const targetIndex = levelIndex.get(target.attributes?.level);
    // An undeclared or absent level is the rule above's finding, not this one.
    if (declaringIndex === undefined || targetIndex === undefined) continue;
    if (targetIndex <= declaringIndex) continue;
    violations.push({
      rule: "refines-narrower",
      id: declaring.id,
      message: `refines '${target.id}', whose level '${target.attributes.level}' is narrower than its own '${declaring.attributes.level}'`,
    });
  }

  const requiredRoles = config.validation?.change?.accepted?.requiresRoles;
  if (requiredRoles?.length) {
    const bound = reachableStates("accepted", config.workflow?.change?.transitions);
    const label = requiredRoles.join(" or ");
    for (const change of graph.getItemsByRole("change")) {
      if (!bound.has(change.status)) continue;
      const addressed = graph
        .getRelationships(change.id, "addresses")
        .some((relation) => requiredRoles.includes(graph.getItem(relation.targetId)?.role));
      if (!addressed) {
        violations.push({
          rule: "accepted-requires-role",
          id: change.id,
          message: `status '${change.status}' requires an addressed ${label}, but it addresses none`,
        });
      }
    }
  }

  // A design declares its architecture impact one way or the other: an
  // `affects` link to the architecture items it changes, or the
  // `architecture=none` header attribute when it changes none. REQ-092 and
  // REQ-093 state both obligations, and the `Architecture impact` paragraph
  // that carries them is prose, which nothing here reads.
  const designStates = config.workflow?.design?.states ?? [];
  for (const design of graph.getItemsByRole("design")) {
    // An undeclared status is the `status-state` rule's finding, not this one.
    if (designStates.length > 0 && !designStates.includes(design.status)) continue;
    const affected = graph.getRelationships(design.id, "affects").length > 0;
    const declaredNone = design.attributes?.architecture === "none";
    if (affected === declaredNone) {
      violations.push({
        rule: "design-architecture-impact",
        id: design.id,
        message: affected
          ? "declares affected architecture items and the 'architecture=none' attribute, but exactly one is required"
          : "declares neither affected architecture items nor the 'architecture=none' attribute",
      });
    }
  }

  // `traceability.yml` and the prose pages restate the same facts, and nothing
  // in the graph reads prose, so a change on either side leaves the two
  // silently disagreeing. Both rules read the page a project would keep the fact
  // in and do nothing when that page does not exist.
  const referencePage = join(docsRoot, "modules/specs/pages/reference/roles.adoc");
  if (existsSync(resolve(projectDirectory, referencePage))) {
    const declared = declaredRelations(config.relations);
    const documented = documentedRelations(
      readFileSync(resolve(projectDirectory, referencePage), "utf8"),
      rolePrefixes(config.roleGuidance),
    );
    for (const relation of declared.values()) {
      if (documented.has(relationKey(relation))) continue;
      violations.push({
        rule: "relations-documented",
        id: relation.name,
        message: `relation '${relation.name}' from '${relation.source}' to '${relation.target}' is declared in traceability.yml but the relation table in ${referencePage} does not document it`,
      });
    }
    for (const [key, relation] of documented) {
      if (declared.has(key)) continue;
      violations.push({
        rule: "relations-documented",
        id: relation.name,
        message: `relation '${relation.name}' from '${relation.source}' to '${relation.target}' is documented in ${referencePage} but traceability.yml declares no such relation`,
      });
    }
  }

  // Every page under the guidance directory is the project's authoring prose for
  // a role, so every one of them declares the role's item template. The
  // directory rather than the configuration names them: a page the
  // configuration does not name is still prose the project keeps.
  const guidanceDirectory = join(docsRoot, "modules/specs/pages/guidance");
  if (existsSync(resolve(projectDirectory, guidanceDirectory))) {
    const namedPages = new Map();
    for (const [role, entry] of Object.entries(config.roleGuidance ?? {})) {
      if (!entry?.page) continue;
      // A preset resolves its own bundled guidance page to a path inside the
      // dependency, which is not this project's guidance to keep.
      const pagePath = resolve(projectDirectory, entry.page);
      if (pagePath.split(sep).includes("node_modules")) continue;
      namedPages.set(pagePath, role);
    }
    for (const name of readdirSync(resolve(projectDirectory, guidanceDirectory)).sort()) {
      if (!name.endsWith(".adoc")) continue;
      const page = join(guidanceDirectory, name);
      if (/^== Item template$/m.test(readFileSync(resolve(projectDirectory, page), "utf8"))) continue;
      violations.push({
        rule: "guidance-page",
        id: namedPages.get(resolve(projectDirectory, page)) ?? page,
        message: `guidance page '${page}' declares no '== Item template' heading`,
      });
    }
  }

  // A functional link declared by a live item to a superseded item is stale
  // until a successor of the superseded item carries it. The stored direction
  // of a relation follows the configuration, not the item that authored the
  // macro, so the declaring item is resolved from the graph: within the
  // relation's file, the item whose block starts last at or before its line.
  const history = historyRelationTypes(config.relations, historyRelations);
  const supersededIds = new Set();
  const successorsOf = new Map();
  for (const relation of graph.getAllRelationships()) {
    if (relation.type !== "supersedes") continue;
    supersededIds.add(relation.targetId);
    const successors = successorsOf.get(relation.targetId) ?? new Set();
    successors.add(relation.fromId);
    successorsOf.set(relation.targetId, successors);
  }

  if (supersededIds.size > 0) {
    const itemsByFile = new Map();
    for (const item of graph.getAllItems()) {
      const items = itemsByFile.get(item.sourceFile) ?? [];
      items.push(item);
      itemsByFile.set(item.sourceFile, items);
    }
    for (const items of itemsByFile.values()) {
      items.sort((a, b) => (a.sourceLine ?? 0) - (b.sourceLine ?? 0));
    }

    // Every functional link, indexed from both endpoints: a successor carries
    // the link when it holds the same relation type to the same other item.
    const linksByItem = new Map();
    for (const relation of graph.getAllRelationships()) {
      if (history.has(relation.type)) continue;
      for (const [id, other] of [
        [relation.fromId, relation.targetId],
        [relation.targetId, relation.fromId],
      ]) {
        const links = linksByItem.get(id) ?? [];
        links.push({ type: relation.type, other });
        linksByItem.set(id, links);
      }
    }

    const supersessionClosure = (id) => {
      const closure = new Set();
      const queue = [...(successorsOf.get(id) ?? [])];
      while (queue.length > 0) {
        const successor = queue.pop();
        if (closure.has(successor)) continue;
        closure.add(successor);
        queue.push(...(successorsOf.get(successor) ?? []));
      }
      return closure;
    };

    const declaringItem = (relation) => {
      let declaring;
      for (const item of itemsByFile.get(relation.sourceFile) ?? []) {
        if (item.sourceLine > relation.line) break;
        declaring = item;
      }
      return declaring;
    };

    for (const relation of graph.getAllRelationships()) {
      if (history.has(relation.type)) continue;
      const superseded = [relation.fromId, relation.targetId].find((id) => supersededIds.has(id));
      if (!superseded) continue;
      const other = superseded === relation.fromId ? relation.targetId : relation.fromId;
      const declaring = declaringItem(relation);
      // A replaced item's own retained record is history, not a live link. The
      // declaring item is one of the relation's endpoints, so this also covers
      // a pair whose two endpoints are both retired.
      if (!declaring || supersededIds.has(declaring.id)) continue;
      const carried = [...supersessionClosure(superseded)].some((successor) =>
        (linksByItem.get(successor) ?? []).some((link) => link.type === relation.type && link.other === other),
      );
      if (carried) continue;
      violations.push({
        rule: "stale-link",
        id: declaring.id,
        message: `link '${relation.type}' to '${superseded}' is stale: '${superseded}' is superseded and no successor carries the link`,
      });
    }
  }

  // A use case's provenance link says where a requirement came from; the
  // semantic associations declared beside it say how the requirement
  // participates in the behaviour. A reached requirement without one is
  // unclassified rather than exempt.
  const useCaseRelations = config.relations?.use_case?.requirement ?? {};
  const associationNames = Object.keys(useCaseRelations).filter((name) => name !== "leads_to");
  const associationTypes = new Set();
  for (const name of associationNames) {
    associationTypes.add(name);
    const reverse = useCaseRelations[name]?.reverse;
    if (reverse) associationTypes.add(reverse);
  }
  const provenanceTypes = new Set(["leads_to"]);
  if (useCaseRelations.leads_to?.reverse) provenanceTypes.add(useCaseRelations.leads_to.reverse);

  if (associationTypes.size > 0) {
    const associated = new Set();
    for (const relation of graph.getAllRelationships()) {
      if (!associationTypes.has(relation.type)) continue;
      associated.add(`${relation.fromId}|${relation.targetId}`);
      associated.add(`${relation.targetId}|${relation.fromId}`);
    }
    const itemsById = new Map(graph.getAllItems().map((item) => [item.id, item]));
    const baselined = config.workflow?.requirement?.baselined ?? [];
    for (const relation of graph.getAllRelationships()) {
      if (!provenanceTypes.has(relation.type)) continue;
      const source = itemsById.get(relation.fromId);
      const target = itemsById.get(relation.targetId);
      if (!source || !target) continue;
      const useCase = source.role === "use_case" ? source : target.role === "use_case" ? target : undefined;
      const requirement = source.role === "requirement" ? source : target.role === "requirement" ? target : undefined;
      if (!useCase || !requirement) continue;
      if (!baselined.includes(requirement.status)) continue;
      if (associated.has(`${useCase.id}|${requirement.id}`)) continue;
      violations.push({
        rule: "use-case-association",
        id: useCase.id,
        message: `leads to '${requirement.id}' without a semantic association: add ${associationNames.join(", ")}`,
      });
    }
  }

  // The roles reference restates `workflow.<role>.states` in prose, and no rule
  // reads prose, so the two drift apart silently.
  const statesReference = join(docsRoot, "modules/specs/pages/reference/roles.adoc");
  if (existsSync(resolve(projectDirectory, statesReference))) {
    const relationNames = new Set(
      [...declaredRelations(config.relations).values()].flatMap(({ name, reverse }) =>
        reverse ? [name, reverse] : [name],
      ),
    );
    const documented = documentedStates(
      readFileSync(resolve(projectDirectory, statesReference), "utf8"),
      relationNames,
    );
    const roles = new Set([...Object.keys(config.workflow ?? {}), ...documented.keys()]);
    for (const role of roles) {
      const declared = config.workflow?.[role]?.states ?? [];
      const names = documented.get(role) ?? [];
      for (const name of names) {
        if (!declared.includes(name)) {
          violations.push({
            rule: "states-documented",
            id: name,
            message: `state '${name}' is documented for role '${role}' in ${statesReference} but workflow.${role}.states does not declare it`,
          });
        }
      }
      for (const state of declared) {
        if (!names.includes(state)) {
          violations.push({
            rule: "states-documented",
            id: state,
            message: `state '${state}' is declared in workflow.${role}.states but ${statesReference} does not document it for role '${role}'`,
          });
        }
      }
    }
  }

  // A requirement is baselined at `approved`, so a transition it names outlives
  // the configuration that declared it: a later lifecycle edit leaves the
  // requirement asserting a transition nothing declares. `states-documented`
  // compares the role reference with the configuration and `status-state`
  // compares an item's status with it; neither reads what a requirement says the
  // configuration declares.
  //
  // A transition is read only from two backticked state names joined by an
  // arrow, the form the requirement guidance uses. Plain prose names states
  // alone ("the `draft` or `approved` state"), so matching a lone name would
  // report every requirement that mentions a state.
  const requirementTransitions = config.workflow?.requirement?.transitions;
  if (requirementTransitions) {
    const arrowedTransition = /`([a-z_]+)`\s*(?:→|->)\s*`([a-z_]+)`/g;
    for (const item of graph.getItemsByRole("requirement")) {
      if (item.status !== "approved") continue;
      for (const [, from, to] of String(item.content ?? "").matchAll(arrowedTransition)) {
        if ((requirementTransitions[from] ?? []).includes(to)) continue;
        violations.push({
          rule: "transition-declared",
          id: item.id,
          message: `names the transition '${from}' -> '${to}', which workflow.requirement.transitions does not declare`,
        });
      }
    }
  }

  // An item header the parser dropped loses the item: core locates the block
  // after a header and skips the item with only a non-fatal warning when no
  // content block follows, so the graph never holds it and every other rule
  // here — each of which reads parsed items — cannot see it. The graph is the
  // wrong reader for this defect, so the rule reads the files the command
  // loaded and asks the parser's own bounds accessor which headers kept none.
  // Two components can share a source-relative path, so a path maps to every
  // file that holds it: the warning came from the file without bounds, and
  // asking each of them keeps the report on the right component.
  const parsedFiles = new Map();
  for (const file of files ?? []) {
    const candidates = parsedFiles.get(file.path) ?? [];
    candidates.push(file);
    parsedFiles.set(file.path, candidates);
  }
  // The header line is read for the identifier and role the dropped item cannot
  // supply, so the reader splits the header's attributes the way core's own
  // parser does — on commas outside quotes, then at the `=` that ends the key —
  // and accepts the forms it accepts: spaces around `=`, a quoted value, or a
  // bare one. A `role=` inside another attribute's quoted value is prose, not a
  // header attribute, which a scan of the whole line would mistake for one.
  const headerAttribute = (header, name) => {
    const open = header.indexOf("[");
    const close = header.lastIndexOf("]");
    if (open === -1) return undefined;
    // A header the parser could not close has no `]` to end at, and its
    // attributes are still readable up to the line's end.
    const end = close > open ? close : header.length;
    const parts = [];
    let current = "";
    let quote = "";
    let escaped = false;
    for (const char of header.slice(open + 1, end)) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (quote) {
        if (char === quote) quote = "";
      } else if (char === '"' || char === "'") {
        quote = char;
      } else if (char === ",") {
        parts.push(current);
        current = "";
        continue;
      }
      current += char;
    }
    parts.push(current);
    for (const part of parts) {
      const match = /^\s*([a-zA-Z][a-zA-Z0-9_-]*)\s*=\s*(.+?)\s*$/.exec(part);
      if (!match || match[1].toLowerCase() !== name) continue;
      const value = match[2];
      const quoted =
        (value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"));
      return (quoted ? value.slice(1, -1) : value).trim() || undefined;
    }
    return undefined;
  };
  // A header inside a verbatim fence is example code, and core warns about a
  // header it cannot close before it skips that fence, so the rule skips those
  // lines itself. `findVerbatimRanges` is core's definition of the fence and the
  // package does not export it; this mirror follows core's scan and goes when
  // core exports it.
  const verbatimRanges = (content) => {
    const ranges = [];
    const fence = /(?:^|\n)(----|\.\.\.\.)[ \t]*\r?\n/g;
    let match;
    while ((match = fence.exec(content)) !== null) {
      const marker = match[1] === "----" ? "----" : "\\.\\.\\.\\.";
      const close = new RegExp(`\\r?\\n${marker}[ \\t]*(?:\\r?\\n|$)`, "g");
      close.lastIndex = match.index + match[0].length;
      const end = close.exec(content);
      if (!end) {
        ranges.push({ start: match.index, end: content.length });
        break;
      }
      ranges.push({ start: match.index, end: end.index + end[0].length });
      fence.lastIndex = end.index + end[0].length;
    }
    return ranges;
  };
  const fenceRanges = new Map();
  const inVerbatim = (file, line) => {
    if (!fenceRanges.has(file.path)) fenceRanges.set(file.path, verbatimRanges(String(file.content)));
    let offset = 0;
    for (let index = 1; index < line; index++) {
      const next = String(file.content).indexOf("\n", offset);
      if (next === -1) return false;
      offset = next + 1;
    }
    return fenceRanges.get(file.path).some((range) => offset >= range.start && offset < range.end);
  };
  const reported = new Set();
  for (const warning of warnings ?? []) {
    if (warning.type !== "invalid_attribute" || !Number.isFinite(warning.line)) continue;
    for (const file of parsedFiles.get(warning.file) ?? []) {
      if (inVerbatim(file, warning.line)) continue;
      // Every `invalid_attribute` warning the core this repository pins can raise
      // already means the item is gone, so the bounds question is a guard rather
      // than a filter: it withholds a report for any warning class whose header
      // kept a block.
      if (itemBlockBoundsAtLine(file.content, warning.line)) continue;
      const path = relative(projectDirectory, join(file.sourceRoot ?? docsRoot, file.path));
      const key = `${path}\0${warning.line}`;
      if (reported.has(key)) continue;
      // A sibling component may share this path and have no header on that line,
      // or no line at all, so the candidate must show the header the warning
      // named before it can be blamed for it.
      const header = String(file.content).split("\n")[warning.line - 1] ?? "";
      if (!/^[ \t]*\[/.test(header)) continue;
      reported.add(key);
      const id = /^[ \t]*\[(?:\.[A-Za-z0-9_-]+)*#([^,\]]*)/.exec(header)?.[1]?.trim();
      const role = headerAttribute(header, "role");
      violations.push({
        rule: "item-header-dropped",
        id: id || "(no identifier)",
        message:
          `item header at ${path}:${warning.line} (role '${role ?? "(none)"}') never reaches the graph: ` +
          `the parser dropped it, reporting "${String(warning.message).trim()}", so write the item's lines ` +
          "between its '--' delimiters, or tracer:links[] when it links nothing",
      });
    }
  }

  // A requirement states one obligation so a single verdict decides it. A body
  // that states several SHALLs is not by itself wrong — "and" can join two
  // aspects of one outcome — so the count is a ratchet rather than a verdict:
  // every live offender must be named in `atomicityReview` before the graph
  // passes, and a name that is no longer an offender must come out, so the
  // reviewed set lives where a check reads it instead of in prose that rots
  // when the graph moves. A project that declares no list gets no report, the
  // same opt-in shape `stageSkills` has. REQ-303 states the obligation.
  const atomicityReview = readTspecConfig(projectDirectory)?.atomicityReview;
  if (Array.isArray(atomicityReview)) {
    const contentByPath = new Map();
    for (const file of files ?? []) {
      contentByPath.set(
        resolve(file.sourceRoot ?? docsRoot, file.path),
        String(file.content ?? ""),
      );
    }
    const liveRequirements = graph
      .getItemsByRole("requirement")
      .filter((item) => item.status !== "superseded");
    const offenders = new Set();
    for (const item of liveRequirements) {
      const content = item.sourceFile
        ? contentByPath.get(resolve(item.sourceRoot ?? docsRoot, item.sourceFile))
        : undefined;
      // `itemBlockBoundsAtLine` reads the block the parser read, so a header it
      // dropped yields no body here rather than a neighbouring item's body.
      const body = content ? itemBlockBoundsAtLine(content, item.sourceLine)?.bodyText : undefined;
      // An `Example:` paragraph illustrates the obligation, so a SHALL in one
      // talks about the rule rather than stating a second obligation. Counting
      // the whole body would make a one-obligation item an offender that no
      // reviewed set can honestly name, so the count reads the text outside
      // every such paragraph — the labelled line and the lines it runs on, up
      // to the blank line that ends it.
      const normative = [];
      let inExample = false;
      for (const line of (body ?? "").split("\n")) {
        if (/^\s*Example:/.test(line)) {
          inExample = true;
        } else if (inExample && line.trim() !== "") {
          continue;
        } else {
          inExample = false;
          normative.push(line);
        }
      }
      if ((normative.join("\n").match(/\bSHALL\b/g) ?? []).length > 1) offenders.add(item.id);
    }
    const liveIds = new Set(liveRequirements.map((item) => item.id));
    const acknowledged = new Set(
      atomicityReview.map((id) => String(id).trim()).filter(Boolean),
    );
    for (const id of offenders) {
      if (acknowledged.has(id)) continue;
      violations.push({
        rule: "requirement-atomicity",
        id,
        message:
          "states more than one obligation; split it into atomic successors, or name it in 'atomicityReview' in tspec.yml to record the decision to leave it unsplit",
      });
    }
    for (const id of acknowledged) {
      if (!liveIds.has(id)) {
        violations.push({
          rule: "requirement-atomicity",
          id,
          message:
            "'atomicityReview' names it, but the graph holds no live requirement with that id; remove the name",
        });
      } else if (!offenders.has(id)) {
        violations.push({
          rule: "requirement-atomicity",
          id,
          message: "'atomicityReview' names it, but its body states one obligation; remove the name",
        });
      }
    }
  }

  // A project attaches its own technique skills to a workflow stage, and the
  // stage skills are the only readers of that mapping: a name the project does
  // not hold, a skill that declares another stage, a stage key that names no
  // stage skill, and a stage skill the project does not hold are all silent
  // otherwise. REQ-261, REQ-262, and REQ-263 state the first three obligations
  // (DEC-040), and REQ-296 states which keys can be a stage at all.
  // The project-scope harness directories a project's skills live in, taken
  // from the table the installers write through; harnesses can share a path.
  const harnessDirs = [...new Set(Object.values(TOOLS).map((tool) => tool.dir))];
  const probed = harnessDirs.join(", ");
  const skillFile = (name) =>
    harnessDirs
      .map((dir) => resolve(projectDirectory, dir, name, "SKILL.md"))
      .find((path) => existsSync(path));

  const stageSkills = readTspecConfig(projectDirectory)?.stageSkills;
  if (stageSkills && typeof stageSkills === "object" && !Array.isArray(stageSkills)) {
    // A stage key names a shipped skill that owns the stage, so the packaged
    // stage set is one question and the project's directories are the other: a
    // key naming a technique skill the project holds, or a packaged command
    // skill that loads no mapping, reads nothing (REQ-296). An unreadable
    // packaged directory drops the first question rather than reporting every
    // key, so the probe alone decides.
    const stageSkillNames = packageStageSkillNames();
    for (const [stage, attached] of Object.entries(stageSkills)) {
      const key = typeof stage === "string" ? stage.trim() : "";
      if (key && stageSkillNames && !stageSkillNames.has(key)) {
        violations.push({
          rule: "stage-skill",
          id: key,
          message:
            "names no stage skill: no shipped skill that loads the stageSkills mapping has that name, so the stage loads nothing",
        });
      } else if (key && !skillFile(key)) {
        violations.push({
          rule: "stage-skill",
          id: key,
          message: `names no workflow skill the project holds, so the stage loads nothing (probed ${probed})`,
        });
      }
      for (const name of Array.isArray(attached) ? attached : [attached]) {
        const skill = typeof name === "string" ? name.trim() : "";
        if (!skill) continue;
        const path = skillFile(skill);
        if (!path) {
          violations.push({
            rule: "stage-skill",
            id: `${key}/${skill}`,
            message: `is attached to a stage, but no project harness directory holds a skill of that name (probed ${probed})`,
          });
          continue;
        }
        // A skill that declares no stage is not a finding: the mapping is what
        // the project states, and the stamp is what the check compares to it.
        const declared = skillStageAttribute(path);
        if (declared && declared !== key) {
          violations.push({
            rule: "stage-skill",
            id: `${key}/${skill}`,
            message: `is attached to stage '${key}', but the skill the project holds declares stage '${declared}'`,
          });
        }
      }
    }
  }

  // A skill a project holds can name a prerequisite it needs at hand
  // (`requires:` in its frontmatter, an array of skill names). The workflow
  // ships one such skill: `tspec-write-item` follows the antora-tracer
  // `write-item` skill, which lives in the package the workflow depends on.
  // Nothing else reads the declaration, so a prerequisite the project cannot
  // reach stays silent until the skill runs and finds the gap. A name
  // resolves in a project harness directory or in the `skills/` directory of
  // the @antora-tracer/core package the project installed.
  const heldSkills = new Map();
  for (const dir of harnessDirs) {
    let entries;
    try {
      entries = readdirSync(resolve(projectDirectory, dir));
    } catch {
      continue;
    }
    for (const entry of entries) {
      const path = resolve(projectDirectory, dir, entry, "SKILL.md");
      if (existsSync(path)) heldSkills.set(entry, path);
    }
  }
  for (const [name, path] of heldSkills) {
    const declared = skillFrontmatter(path)?.requires;
    if (declared === undefined || declared === null) continue;
    for (const dependency of Array.isArray(declared) ? declared : [declared]) {
      const required = typeof dependency === "string" ? dependency.trim() : "";
      if (!required || skillFile(required)) continue;
      if (packageSkillFile(projectDirectory, required)) continue;
      violations.push({
        rule: "skill-requires",
        id: `${name}/${required}`,
        message: `requires a skill the project does not hold: no harness directory (probed ${probed}) holds it, and the installed @antora-tracer/core package does not ship it`,
      });
    }
  }

  return { violations };
}

/**
 * Report a design specification its module has moved past.
 *
 * `antora-tracer diff` sees a baselined item whose body changed in place, so a
 * specification whose body is untouched while the module moves under it is
 * invisible to it. A specification names its module in a `describes` header
 * attribute; drift is the module's newest commit postdating every commit that
 * touched the specification or an item whose `updates` link names it, so a
 * change that alters the module clears the report either by updating the
 * specification or by declaring the link. A specification with no `describes`
 * attribute is skipped, so a project that has not adopted the mapping is not
 * flooded.
 */
export async function checkDesignSpecDrift(projectDirectory, options = {}) {
  const { graph } = await loadGraph(projectDirectory, { ...options, allowEmpty: true });
  const docsRoot = resolveContentRoot(projectDirectory, options);
  const docsRelative = relative(projectDirectory, docsRoot);
  const violations = [];

  // An item's `sourceFile` is relative to its content source root, which a
  // playbook may set to something other than `docsRoot`, while git resolves a
  // path from the repository root. Try the item's own root, then the
  // configured one, then the bare path, which is what a module path already is.
  const itemPath = (item) => {
    const file = item?.sourceFile;
    if (!file) return undefined;
    const candidates = [
      item.sourceRoot && join(relative(projectDirectory, item.sourceRoot), file),
      join(docsRelative, file),
      file,
    ].filter(Boolean);
    return candidates.find((candidate) => existsSync(resolve(projectDirectory, candidate))) ?? file;
  };

  const commitTime = (path) => {
    if (!path) return undefined;
    try {
      const stamp = execFileSync("git", ["log", "-1", "--format=%ct", "--", path], {
        cwd: projectDirectory,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
      return stamp ? Number(stamp) : undefined;
    } catch {
      return undefined;
    }
  };

  const itemsById = new Map(graph.getAllItems().map((item) => [item.id, item]));
  const updatedBy = new Map();
  for (const relation of graph.getAllRelationships()) {
    if (relation.type !== "updates") continue;
    const declaredBy = updatedBy.get(relation.targetId) ?? [];
    declaredBy.push(relation.fromId);
    updatedBy.set(relation.targetId, declaredBy);
  }

  for (const specification of graph.getItemsByRole("design_spec")) {
    if (specification.status !== "accepted") continue;
    const modules = String(specification.attributes?.describes ?? "")
      .split(/[;,]/)
      .map((path) => path.trim())
      .filter(Boolean);
    if (modules.length === 0) continue;
    const reviewed = [
      specification,
      ...(updatedBy.get(specification.id) ?? []).map((id) => itemsById.get(id)),
    ]
      .map(itemPath)
      .map(commitTime)
      .filter((time) => time !== undefined);
    if (reviewed.length === 0) continue;
    const reviewedAt = Math.max(...reviewed);
    for (const module of modules) {
      const moduleTime = commitTime(module);
      if (moduleTime === undefined || moduleTime <= reviewedAt) continue;
      violations.push({
        rule: "design-spec-drift",
        id: specification.id,
        message: `describes '${module}', which changed after the specification was last updated`,
      });
    }
  }

  return { violations };
}

/**
 * Resolve one item by ID, rejecting an ID that names more than one item.
 *
 * A harvested graph may hold the same ID in several components, and the
 * workflow commands take a bare ID. Resolving silently to one of them would
 * report the wrong item's status, so an ambiguous ID is an error that names the
 * components, not a "not found".
 */
function resolveOne(graph, id) {
  const matches = graph.getAllItems().filter((item) => item.id === id);
  if (matches.length > 1) {
    const scopes = matches.map((item) => item.component ?? "(unscoped)").join(", ");
    throw new Error(`Item ID '${id}' is ambiguous across components: ${scopes}`);
  }
  return matches[0];
}

/**
 * The title to display, with the stored ID prefix removed.
 *
 * The parser stores a title ID-prefixed, as `<ID> — <title>`, so a line that
 * already prints the ID would repeat it. An item the parser stored under its
 * bare ID is returned unchanged.
 */
function displayTitle(item) {
  const stored = item.title ?? item.id;
  const prefix = `${item.id} — `;
  return stored.startsWith(prefix) ? stored.slice(prefix.length) : stored;
}

export async function readChangeStatus(projectDirectory, changeId, options = {}) {
  const { graph } = await loadGraph(projectDirectory, options);
  assertAcyclicChangeRefinements(graph);
  const item = resolveOne(graph, changeId);
  if (item?.role !== "change") throw new Error(`Change not found: ${changeId}`);

  return {
    id: item.id,
    status: item.status ?? "unknown",
    actionable: isActionable(item, graph),
    finished: item.status === "closed",
    title: displayTitle(item),
  };
}

/**
 * Report every change that can still move, with its next workflow action.
 *
 * Closed and rejected changes are the archive rather than a queue, so they are
 * left out; the terminal states are read from `workflow.change.transitions`,
 * where a state with no outgoing transition cannot move. Rows follow the
 * declared lifecycle order, then ID, so a reader scans the queue in the order
 * work advances.
 */
export async function readChangeOverview(projectDirectory, options = {}) {
  const { graph, config } = await loadGraph(projectDirectory, options);
  assertAcyclicChangeRefinements(graph);

  const states = config.workflow?.change?.states ?? [];
  const terminal = terminalStates(config);
  const order = new Map(states.map((state, index) => [state, index]));

  return graph
    .getAllItems()
    .filter((item) => item.role === "change" && !terminal.has(item.status))
    .sort((a, b) => {
      const left = order.get(a.status) ?? states.length;
      const right = order.get(b.status) ?? states.length;
      return left === right ? a.id.localeCompare(b.id) : left - right;
    })
    .map((item) => ({
      id: item.id,
      status: item.status ?? "unknown",
      actionable: isActionable(item, graph),
      next: NEXT_ACTION[item.status] ?? "?",
      title: displayTitle(item),
    }));
}

/**
 * Check that a change with a temporary task checklist records a durable design.
 *
 * Tasks live under `tspec/<change-id>/tasks.md`, which the graph never sees, so
 * the ordering rule "design before tasks" can only be checked by looking at the
 * filesystem and the graph together. The check is read-only and reports rather
 * than fixes: creating the missing design is the author's call.
 */
export async function checkChangeReadiness(projectDirectory, changeId, options = {}) {
  const tasksFile = resolve(projectDirectory, "tspec", changeId, "tasks.md");
  if (!existsSync(tasksFile)) {
    return { id: changeId, checked: false, reason: `No task checklist at tspec/${changeId}/tasks.md` };
  }

  const { graph } = await loadGraph(projectDirectory, options);
  const item = resolveOne(graph, changeId);
  if (item?.role !== "change") throw new Error(`Change not found: ${changeId}`);

  // A design records its change through `records:DSN-NNN[]` on the change or the
  // derived `recorded_by` on the design, so read the change's own relations and
  // filter by the target's role rather than trusting one direction.
  const designs = graph
    .getRelationships(changeId, "records")
    .map((relation) => graph.getItem(relation.targetId))
    .filter((target) => target?.role === "design")
    .map((design) => design.id);

  // The graph and the checklist are read together nowhere else. A requirement
  // a design realizes but no task names is a slice of the change nobody planned
  // to build; an identifier a task names that the graph does not hold is a task
  // pointing at nothing. Neither is visible to a rule that reads the graph
  // alone, because the checklist is a file.
  const taskLines = readFileSync(tasksFile, "utf8")
    .split("\n")
    .filter((line) => /^\s*[-*] \[[ xX]\]/.test(line));
  const named = new Set();
  for (const line of taskLines) {
    for (const match of line.matchAll(/\b(REQ|DSN)-(\d+)\b/g)) named.add(`${match[1]}-${match[2]}`);
  }

  // The requirements a design realizes are read from the design's own edges, so
  // a change whose design realizes several requirements is checked against all
  // of them.
  const realized = new Set();
  for (const designId of designs) {
    for (const relation of graph.getRelationships(designId, "realizes")) {
      const target = graph.getItem(relation.targetId);
      if (target?.role === "requirement") realized.add(target.id);
    }
  }
  const unplanned = [...realized].filter((id) => !named.has(id)).sort();
  const unknown = [...named].filter((id) => !graph.getItem(id)).sort();

  return {
    id: changeId,
    checked: true,
    tasksFile: `tspec/${changeId}/tasks.md`,
    designs,
    satisfied: designs.length > 0 && unplanned.length === 0 && unknown.length === 0,
    unplanned,
    unknown,
  };
}

/**
 * Report how many current requirements a test item verifies.
 *
 * A test declares `verifies:REQ-NNN[]`, which the graph stores with the
 * requirement as source (`requirement.test.verified_by`), so the edge is read
 * from the requirement's own relationships rather than its incoming ones —
 * reading the reverse direction reports zero coverage. Superseded requirements
 * are excluded from the total and reported separately, since a requirement kept
 * only for audit is not expected to have a test.
 */
export async function readCoverage(projectDirectory, options = {}) {
  const { graph } = await loadGraph(projectDirectory, options);
  const current = graph.getCurrentItemsByRole("requirement");
  const covered = current.filter((requirement) =>
    graph.getRelationships(requirement.id).some((relation) => relation.type === "verified_by"),
  );
  const coveredIds = new Set(covered.map((requirement) => requirement.id));

  return {
    total: current.length,
    covered: covered.length,
    uncovered: current.filter((requirement) => !coveredIds.has(requirement.id)).map((r) => r.id),
  };
}

/**
 * Report the delivery verdict of each approved requirement.
 *
 * Delivery is a graph fact read from both directions of the change-to-requirement
 * traffic: the change's own `addresses` edge, and the `records` edge from a
 * change to each design whose `realizes` names the requirement. A change claims
 * the requirement only while its status is one the project declares under
 * `workflow.change.delivered` (`DEC-041`).
 *
 * One of four verdicts is selected in guard order: `delivered` for a claim,
 * `inherited` when a broader approved requirement it refines is delivered, so a
 * narrowed requirement whose parent shipped is not reported unclaimed,
 * `in-progress` while a change that neither delivers nor is terminal reaches it
 * (`DEC-042`), and `unclaimed` otherwise: the graph holds no change that claims
 * delivery or is building it, which is what the report exists to name, and the
 * reader decides whether the claim or the requirement is the thing missing.
 *
 * A change is terminal while its status has no outgoing transition in the
 * project's `workflow.change.transitions`, which reads the lifecycle the project
 * declares rather than a state name, so a rejected attempt claims nothing and
 * leaves its requirement unclaimed.
 */
export async function readDelivery(projectDirectory, requirementId, options = {}) {
  const { graph, config } = await loadGraph(projectDirectory, options);
  const declared = config.workflow?.change?.delivered;
  const delivering = new Set(
    (Array.isArray(declared) ? declared : declared === undefined ? [] : [declared]).map((state) => String(state)),
  );
  if (delivering.size === 0) {
    throw new Error(
      "The project declares no delivering change state: add workflow.change.delivered to its traceability configuration.",
    );
  }
  const terminal = terminalStates(config);

  // A change reaches a requirement either directly or through a design it
  // records. The design edge is read from the requirement's own reverse
  // relations, and the change that records the design from the design's, which
  // is the direction the configuration stores both in.
  const reachingChanges = (requirement) => {
    const changes = [];
    for (const relation of graph.getReverseRelationships(requirement.id, "addresses")) {
      const change = graph.getItem(relation.fromId);
      if (change?.role === "change") changes.push(change);
    }
    for (const relation of graph.getReverseRelationships(requirement.id, "realizes")) {
      const design = graph.getItem(relation.fromId);
      if (design?.role !== "design") continue;
      for (const edge of graph.getReverseRelationships(design.id, "records")) {
        const change = graph.getItem(edge.fromId);
        if (change?.role === "change") changes.push(change);
      }
    }
    return changes;
  };

  const delivered = (requirement) =>
    reachingChanges(requirement).some((change) => delivering.has(String(change.status)));
  // A change that can still move is building the requirement; one whose
  // lifecycle has ended without delivering claims nothing (`DEC-042`).
  const building = (requirement) =>
    reachingChanges(requirement).some(
      (change) => !delivering.has(String(change.status)) && !terminal.has(String(change.status)),
    );

  const verdict = (requirement) => {
    if (delivered(requirement)) return "delivered";
    const broader = graph
      .getRelationships(requirement.id, "refines")
      .map((relation) => graph.getItem(relation.targetId))
      .filter((parent) => parent?.role === "requirement" && parent.status === "approved");
    if (broader.some(delivered)) return "inherited";
    if (building(requirement)) return "in-progress";
    return "unclaimed";
  };

  if (requirementId !== undefined) {
    const item = resolveOne(graph, requirementId);
    if (item?.role !== "requirement" || item.status !== "approved") {
      throw new Error(`${requirementId} resolves to no approved requirement`);
    }
    return { id: item.id, verdict: verdict(item) };
  }

  const approved = graph
    .getCurrentItemsByRole("requirement")
    .filter((requirement) => requirement.status === "approved");
  const byVerdict = { delivered: [], inherited: [], "in-progress": [], unclaimed: [] };
  for (const requirement of approved) byVerdict[verdict(requirement)].push(requirement.id);
  return {
    total: approved.length,
    delivered: byVerdict.delivered.length,
    inherited: byVerdict.inherited.length,
    inProgress: byVerdict["in-progress"].length,
    unclaimed: byVerdict.unclaimed.sort(),
  };
}

/**
 * The level ladder a project declares for a role, in declared order.
 *
 * A skill resolves the level an item carries from this rather than from a fixed
 * name, so a project whose tiers are named differently can use the skills
 * unmodified. A project that declares no ladder reports the default the
 * workflow assumes.
 */
export async function readLevels(projectDirectory, role = "requirement", options = {}) {
  const name = String(role).toLowerCase();
  const { config } = await loadGraph(projectDirectory, { ...options, allowEmpty: true });
  if (!config.roles?.includes(name)) {
    throw new Error(`Unknown role: ${role}. Declared roles: ${(config.roles ?? []).join(", ")}`);
  }
  const levels = resolveLevels(config, name);
  // Each declared level belongs to exactly one refinement stage: the narrowest
  // to change refinement, every broader level to feature refinement. The
  // assignment is derived here rather than restated in each skill, so a project
  // that declares a longer ladder moves both stages with one declaration.
  return {
    role: name,
    levels,
    changeRefinement: levels[levels.length - 1],
    featureRefinement: levels.slice(0, -1),
  };
}

/**
 * The names of the shipped skills that load the `stageSkills` mapping, or
 * `undefined` when the packaged directory cannot be read.
 *
 * A stage key names one of these: a stage skill declares the load obligation in
 * its frontmatter (`loads: stageSkills`), so the key set is the packaged skills
 * that declare it rather than every skill the package ships — a command skill
 * such as `tspec-write-item` reads no mapping, so no stage loads it.
 * `undefined` drops the packaged half of the `stage-skill` rule rather than
 * reporting every stage key, so a package that vendors its executable without
 * its skills directory degrades to the project probe alone.
 */
function packageStageSkillNames() {
  const directory = fileURLToPath(new URL("../skills", import.meta.url));
  let entries;
  try {
    entries = readdirSync(directory);
  } catch {
    return undefined;
  }
  const stages = new Set();
  for (const entry of entries) {
    const path = resolve(directory, entry, "SKILL.md");
    if (existsSync(path) && skillFrontmatter(path)?.loads === "stageSkills") stages.add(entry);
  }
  return stages;
}

/**
 * The YAML frontmatter a skill declares, or `undefined`.
 *
 * Only the leading block is read: the contract fields live in frontmatter, so a
 * `stage:` or `loads:` line in a skill's instructions is prose. An unreadable
 * or absent declaration yields `undefined` rather than a finding.
 */
function skillFrontmatter(skillFile) {
  const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(readFileSync(skillFile, "utf8"))?.[1];
  if (block === undefined) return undefined;
  try {
    const parsed = yamlLoad(block);
    return parsed && typeof parsed === "object" ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The `stage` attribute a skill's frontmatter declares, or `undefined`.
 */
function skillStageAttribute(skillFile) {
  const stage = skillFrontmatter(skillFile)?.stage;
  return typeof stage === "string" && stage.trim() !== "" ? stage.trim() : undefined;
}

/**
 * The file a skill the installed @antora-tracer/core package ships, or
 * `undefined`.
 *
 * A prerequisite a project installs into no harness directory is still at
 * hand when the package that ships it is present: an agent reads the file by
 * path. The probe is the project's own `node_modules`, so a project that
 * vendored the executable without the package's skills directory is reported.
 */
function packageSkillFile(projectDirectory, name) {
  const path = resolve(
    projectDirectory,
    "node_modules/@antora-tracer/core/skills",
    name,
    "SKILL.md",
  );
  return existsSync(path) ? path : undefined;
}
