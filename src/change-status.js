import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import {
  ConfigLoader,
  RequirementsTraceabilityExtension,
  harvestFilesIntoGraph,
  harvestSiteFiles,
} from "@antora-tracer/core";
import { resolveDocsRoot } from "./docs-root.js";

const SKIP_DIRS = new Set(["node_modules", "build", "public", ".git", ".pnpm-store"]);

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
async function loadGraphFromPlaybook(projectDirectory, playbookPath, configPath) {
  const configLoader = new ConfigLoader();
  configLoader.load(configPath);
  const extension = new RequirementsTraceabilityExtension(configLoader);
  const files = await harvestSiteFiles(resolve(projectDirectory, playbookPath));
  assertSourcesAreCommitted(files, projectDirectory);
  harvestFilesIntoGraph(extension, files);
  if (extension.getAllItems().length === 0) {
    throw new Error(
      `Playbook '${playbookPath}' harvested no items. ` +
        "Check that its content sources match a commit and that the content defines items.",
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
  return { graph: extension.graph, config: configLoader.getConfig() };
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
 */
async function loadGraph(projectDirectory, options = {}) {
  const configPath = resolve(projectDirectory, options.config ?? "traceability.yml");

  if (options.docs === undefined) {
    const playbookPath = options.playbook ?? "antora-playbook.yml";
    if (existsSync(resolve(projectDirectory, playbookPath))) {
      return loadGraphFromPlaybook(projectDirectory, playbookPath, configPath);
    }
  }

  const configLoader = new ConfigLoader();
  configLoader.load(configPath);
  const extension = new RequirementsTraceabilityExtension(configLoader);
  const docsRoot = resolveDocsRoot(projectDirectory, options.docs);
  const parsed = extension.processFiles(collectAdocFiles(resolve(projectDirectory, docsRoot)));
  const duplicateIds = duplicateItemIds(parsed);
  if (duplicateIds.size > 0) {
    throw new Error(`Duplicate item ID in project graph: ${duplicateIds.values().next().value}`);
  }
  return { graph: extension.graph, config: configLoader.getConfig() };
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
 * Check the rules `antora-tracer validate` does not enforce.
 *
 * Core parses and validates the graph's roles, relations, and dangling
 * references, but reads neither `workflow.<role>.states` nor
 * `validation.<role>.<status>.requiresRoles`. Both are declared in
 * `traceability.yml` and would otherwise be inert, so this reports them from
 * the same graph core produces. Read-only; the caller decides what to do.
 */
export async function checkGraphRules(projectDirectory, options = {}) {
  const { graph, config } = await loadGraph(projectDirectory, options);
  const violations = [];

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
  };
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

  return {
    id: changeId,
    checked: true,
    tasksFile: `tspec/${changeId}/tasks.md`,
    designs,
    satisfied: designs.length > 0,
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
