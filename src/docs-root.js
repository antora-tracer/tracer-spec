import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { load as yamlLoad } from "js-yaml";

/** The playbook a project harvests when it configures none. */
export const DEFAULT_PLAYBOOK = "antora-playbook.yml";

/**
 * Read `tspec.yml`, or `undefined` when it is absent or unreadable.
 *
 * A malformed config is ignored rather than fatal: every reader here has a
 * default that still resolves, so a broken file degrades to the default instead
 * of stopping a command.
 */
export function readTspecConfig(projectDirectory) {
  try {
    const config = yamlLoad(
      readFileSync(resolve(projectDirectory, "tspec.yml"), "utf8"),
    );
    return config && typeof config === "object" ? config : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Resolve the AsciiDoc content root.
 *
 * The workflow skills and the `tspec` CLI read one source of truth — `tspec.yml`'s
 * `docsRoot` — instead of hardcoding `docs/`, so a project can keep its content
 * outside `docs/` and can be told apart from a checkout with no config. An
 * explicit `--docs` flag always wins.
 */
export function resolveDocsRoot(projectDirectory, explicit) {
  if (explicit) return explicit;
  const root = readTspecConfig(projectDirectory)?.docsRoot;
  if (typeof root === "string" && root.trim() !== "") return root.trim();
  return "docs";
}

/**
 * Resolve the playbook a graph-reading command harvests.
 *
 * Precedence: the path the command names, then the one the project configures,
 * then the default playbook when the project root holds it. `undefined` means
 * the project has no playbook and the caller walks a directory instead.
 */
export function resolvePlaybook(projectDirectory, explicit) {
  if (typeof explicit === "string" && explicit.trim() !== "") return explicit.trim();
  const configured = readTspecConfig(projectDirectory)?.playbook;
  if (typeof configured === "string" && configured.trim() !== "") return configured.trim();
  return existsSync(resolve(projectDirectory, DEFAULT_PLAYBOOK)) ? DEFAULT_PLAYBOOK : undefined;
}

/**
 * The content root a playbook declares: the `start_path` of its first content
 * source. A playbook the reader cannot parse yields `undefined`, so the caller
 * keeps the configured root rather than losing one.
 */
export function resolvePlaybookContentRoot(projectDirectory, playbookPath) {
  if (!playbookPath) return undefined;
  try {
    const playbook = yamlLoad(
      readFileSync(resolve(projectDirectory, playbookPath), "utf8"),
    );
    const startPath = playbook?.content?.sources?.[0]?.start_path;
    if (typeof startPath === "string" && startPath.trim() !== "") return startPath.trim();
  } catch {
    // An unreadable playbook keeps the configured root.
  }
  return undefined;
}

/**
 * The content root the workflow reads: the `start_path` of a playbook that
 * resolves, otherwise `tspec.yml`'s `docsRoot`, otherwise `docs`.
 *
 * One resolved playbook supplies the content root, so the stored value cannot
 * disagree with the playbook the graph is harvested from.
 */
export function resolveContentRoot(projectDirectory, options = {}) {
  if (options.docs) return options.docs;
  const fromPlaybook = resolvePlaybookContentRoot(
    projectDirectory,
    resolvePlaybook(projectDirectory, options.playbook),
  );
  if (fromPlaybook) return fromPlaybook;
  return resolveDocsRoot(projectDirectory, options.docs);
}
