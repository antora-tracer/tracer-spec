import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { load as yamlLoad } from "js-yaml";

/**
 * Resolve the AsciiDoc content root.
 *
 * The workflow skills and the `tspec` CLI read one source of truth — `tspec.yml`'s
 * `docsRoot` — instead of hardcoding `docs/`, so a project can keep its content
 * outside `docs/` and can be told apart from a checkout with no config. An
 * explicit `--docs` flag always wins; a malformed or unreadable config is
 * ignored rather than failing the command, because the default still resolves.
 */
export function resolveDocsRoot(projectDirectory, explicit) {
  if (explicit) return explicit;
  try {
    const config = yamlLoad(
      readFileSync(resolve(projectDirectory, "tspec.yml"), "utf8"),
    );
    const root = config?.docsRoot;
    if (typeof root === "string" && root.trim() !== "") return root.trim();
  } catch {
    // No tspec.yml, or it is not valid YAML: fall through to the default.
  }
  return "docs";
}
