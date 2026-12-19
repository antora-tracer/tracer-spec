import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

/**
 * The revision of the workflow that is running.
 *
 * A scaffold records it, so a project can tell which workflow it came from
 * without depending on the workflow as a package. The package declares a
 * version when it has one; this repository ships by git and declares none, so a
 * checkout is identified by its own commit — which names the source a scaffold
 * came from, where an empty value would name nothing.
 */
export function workflowRevision() {
  const pkg = JSON.parse(readFileSync(join(__dirname, "..", "package.json"), "utf8"));
  if (typeof pkg.version === "string" && pkg.version.trim() !== "") return pkg.version.trim();
  try {
    return execFileSync("git", ["-C", join(__dirname, ".."), "rev-parse", "--short", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "unknown";
  }
}

/**
 * True when a destination already holds the shipped source byte for byte.
 *
 * The read follows a symlink, so a `--link` destination counts as matching: it
 * resolves to the source itself. An unreadable destination is not a match, and
 * is reported as differing so the operator sees it.
 */
function sameContent(dest, source) {
  try {
    return readFileSync(dest, "utf8") === readFileSync(source, "utf8");
  } catch {
    return false;
  }
}

/** Normalize a project name into an Antora component / npm-safe slug. */
export function slugify(name) {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Turn a slug/raw name into a human-readable title. */
export function humanize(name) {
  return name
    .trim()
    .replace(/[-_]+/g, " ")
    .split(/\s+/)
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(" ");
}

/**
 * Scaffold a Tracer Spec Workflow project into the target directory and install
 * the workflow skills. Templates and skills ship alongside this module at the
 * package root (`templates/`, `skills/`).
 */
export function scaffold(opts = {}) {
  const target = resolve(opts.directory ?? process.cwd());
  const rawName = (opts.name ?? basename(target)).trim();
  const name = slugify(rawName);
  const title = humanize(rawName);
  // The AsciiDoc content root is configurable so a project can put its content
  // outside `docs/` (for example, `specs/` or `documentation/`). It is written
  // into `tspec.yml` as `docsRoot`, so the workflow skills and the `tspec` CLI
  // read one source of truth rather than a hardcoded `docs/`.
  const docsRoot = (opts.docsRoot ?? "docs").trim().replace(/^\/+|\/+$/g, "");
  // npm never ships a literal `.gitignore`, so the template is stored as
  // `gitignore` and renamed here.
  const write = (rel, content) => {
    const relMapped = rel === "gitignore" ? ".gitignore" : rel;
    const relOut = relMapped.split("__PROJECT__").join(name).split("__DOCS__").join(docsRoot);
    const dest = join(target, relOut);
    for (let parent = dirname(dest); parent !== target; parent = dirname(parent)) {
      if (lstatSync(parent, { throwIfNoEntry: false })?.isSymbolicLink()) {
        skipped.push(relOut);
        return;
      }
    }
    const existing = lstatSync(dest, { throwIfNoEntry: false });
    if (existing && !opts.force) {
      skipped.push(relOut);
      return;
    }
    if (!opts.dryRun) {
      mkdirSync(dirname(dest), { recursive: true });
      if (existing?.isSymbolicLink()) unlinkSync(dest);
      writeFileSync(dest, content, "utf8");
    }
    created.push(relOut);
  };

  const templatesDir = join(__dirname, "..", "templates");
  const revision = workflowRevision();

  const created = [];
  const skipped = [];

  const render = (content) =>
    content
      .replace(/\{\{name\}\}/g, name)
      .replace(/\{\{title\}\}/g, title)
      .replace(/\{\{docsRoot\}\}/g, docsRoot)
      .replace(/\{\{version\}\}/g, revision);


  const walk = (dir, base) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const src = join(dir, entry.name);
      const rel = base ? join(base, entry.name) : entry.name;
      if (entry.isDirectory()) {
        walk(src, rel);
      } else {
        write(rel, render(readFileSync(src, "utf8")));
      }
    }
  };

  walk(templatesDir, "");

  for (const script of ["update-ticket-refinement.js", "forgejo-issue.js"]) {
    write(join("scripts", script), readFileSync(join(__dirname, "..", "scripts", script), "utf8"));
  }

  // No second copy of the skills is written into the project: the harness
  // installers are the only place a skill lands, so every copy a scaffolded
  // project holds is one `tspec install` can refresh.
  return { name, title, docsRoot, version: revision, created, skipped };
}

/**
 * Agent harnesses and their skill directories at project and user scopes.
 */
export const TOOLS = {
  "oh-my-pi": {
    label: "Oh My Pi",
    dir: ".omp/skills",
    userDir: ".omp/agent/skills",
    agentDir: ".omp/agents",
    userAgentDir: ".omp/agent/agents",
    commands: { dir: ".omp/commands", name: (id) => `tspec-${id}.md` },
  },
  claude: {
    label: "Claude Code",
    dir: ".claude/skills",
    userDir: ".claude/skills",
    agentDir: ".claude/agents",
    userAgentDir: ".claude/agents",
    commands: { dir: ".claude/commands/tspec", name: (id) => `${id}.md` },
  },
  codex: {
    label: "Codex",
    dir: ".agents/skills",
    userDir: ".agents/skills",
    agentDir: ".codex/agents",
    userAgentDir: ".codex/agents",
  },
  pi: { label: "Pi", dir: ".pi/skills", userDir: ".agents/skills" },
  agents: { label: "Shared .agents", dir: ".agents/skills", userDir: ".agents/skills" },
};

export const DEFAULT_TOOLS = ["oh-my-pi", "claude", "agents"];

const TOOL_ALIASES = { omp: "oh-my-pi" };

/** Parse a `--tools` value into canonical tool ids. */
export function parseTools(input) {
  const raw = String(input ?? "").trim();
  if (!raw) return [];
  if (raw === "all") return Object.keys(TOOLS);
  if (raw === "none") return [];
  const ids = [];
  for (const part of raw.split(",")) {
    const token = part.trim();
    const id = TOOL_ALIASES[token] ?? token;
    if (!TOOLS[id]) {
      throw new Error(
        `Unknown tool '${token}'. Valid: ${Object.keys(TOOLS).join(", ")}, all, none`,
      );
    }
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

/**
 * True when any directory between `dest` and `target` is a symlink. Such a
 * destination would redirect writes onto files outside its harness directory,
 * so the installers skip it rather than write through it. This applies at every
 * scope: a symlinked user harness directory can point into a project tree.
 */
function hasSymlinkedParent(dest, target) {
  for (let parent = dirname(dest); parent !== target && parent !== dirname(parent); parent = dirname(parent)) {
    if (lstatSync(parent, { throwIfNoEntry: false })?.isSymbolicLink()) return true;
  }
  return false;
}

/**
 * Write one harness file to `dest`, replacing an existing symlink instead of
 * writing through it, so `--force` cannot clobber a file outside the project.
 */
function writeInstalled(dest, source, opts, present) {
  if (opts.link) {
    if (present) unlinkSync(dest);
    symlinkSync(source, dest, "file");
    return;
  }
  // Unlink any existing entry first: a symlink would be written through, and a
  // hardlink shares its inode, so writing would truncate the other reference.
  if (present) unlinkSync(dest);
  writeFileSync(dest, readFileSync(source, "utf8"), "utf8");
}

/**
 * Install skills into the selected harnesses' project or user directories.
 */
export function installSkills(opts = {}) {
  const target = resolve(opts.directory ?? (opts.scope === "user" ? homedir() : process.cwd()));
  const skillsDir = join(__dirname, "..", "skills");
  const created = [];
  const unchanged = [];
  const differ = [];
  const skipped = [];
  const dirs = [...new Set((opts.tools ?? []).map((id) => TOOLS[id][opts.scope === "user" ? "userDir" : "dir"]))];
  // Deduplicate tool IDs that resolve to the same skill destination.
  for (const dir of dirs) {
    for (const entry of readdirSync(skillsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const skillFile = join(skillsDir, entry.name, "SKILL.md");
      if (!existsSync(skillFile)) continue;
      const rel = join(dir, entry.name, "SKILL.md");
      const dest = join(target, rel);
      // lstatSync, not existsSync: a dangling symlink is present and must be
      // replaced rather than written through.
      const present = lstatSync(dest, { throwIfNoEntry: false }) !== undefined;
      if (present && !opts.force) {
        (sameContent(dest, skillFile) ? unchanged : differ).push(rel);
        continue;
      }
      if (!opts.dryRun) {
        if (hasSymlinkedParent(dest, target)) {
          skipped.push(rel);
          continue;
        }
        mkdirSync(dirname(dest), { recursive: true });
        writeInstalled(dest, skillFile, opts, present);
      }
      created.push(rel);
    }
  }
  return { created, unchanged, differ, skipped };
}

/**
 * Install shipped agent definitions into each selected harness's agent
 * directory. Sources live under `agents/<harness>/`; a harness without an
 * agent convention (`agentDir`) receives skills only.
 */
export function installAgents(opts = {}) {
  const target = resolve(opts.directory ?? (opts.scope === "user" ? homedir() : process.cwd()));
  const agentsDir = join(__dirname, "..", "agents");
  const created = [];
  const unchanged = [];
  const differ = [];
  const skipped = [];
  if (!existsSync(agentsDir)) return { created, unchanged, differ, skipped };
  for (const id of opts.tools ?? []) {
    const tool = TOOLS[id];
    if (!tool.agentDir) continue;
    const source = join(agentsDir, id);
    if (!existsSync(source)) continue;
    const dir = opts.scope === "user" ? tool.userAgentDir : tool.agentDir;
    for (const entry of readdirSync(source, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const rel = join(dir, entry.name);
      const dest = join(target, rel);
      const present = lstatSync(dest, { throwIfNoEntry: false }) !== undefined;
      if (present && !opts.force) {
        (sameContent(dest, join(source, entry.name)) ? unchanged : differ).push(rel);
        continue;
      }
      if (!opts.dryRun) {
        if (hasSymlinkedParent(dest, target)) {
          skipped.push(rel);
          continue;
        }
        mkdirSync(dirname(dest), { recursive: true });
        writeInstalled(dest, join(source, entry.name), opts, present);
      }
      created.push(rel);
    }
  }
  return { created, unchanged, differ, skipped };
}

/**
 * Install the `tspec:` slash commands for harnesses that support them.
 * Command files ship in `commands/`; each harness renames them per its own
 * convention (Claude: `tspec/<id>.md` → `/tspec:<id>`, Oh My Pi:
 * `tspec-<id>.md` → `/tspec-<id>`).
 */
export function installCommands(opts = {}) {
  const target = resolve(opts.directory ?? process.cwd());
  const commandsDir = join(__dirname, "..", "commands");
  const created = [];
  const unchanged = [];
  const differ = [];
  const skipped = [];
  if (!existsSync(commandsDir)) return { created, unchanged, differ, skipped };
  for (const id of opts.tools ?? []) {
    const tool = TOOLS[id];
    if (!tool.commands) continue;
    for (const entry of readdirSync(commandsDir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const base = entry.name.replace(/\.md$/, "");
      const rel = join(tool.commands.dir, tool.commands.name(base));
      const dest = join(target, rel);
      const present = lstatSync(dest, { throwIfNoEntry: false }) !== undefined;
      if (present && !opts.force) {
        (sameContent(dest, join(commandsDir, entry.name)) ? unchanged : differ).push(rel);
        continue;
      }
      if (!opts.dryRun) {
        // Slash commands always target the project root, regardless of skill
        // scope, so this guard is never scope-exempt.
        if (hasSymlinkedParent(dest, target)) {
          skipped.push(rel);
          continue;
        }
        mkdirSync(dirname(dest), { recursive: true });
        if (present) unlinkSync(dest);
        writeFileSync(dest, readFileSync(join(commandsDir, entry.name), "utf8"), "utf8");
      }
      created.push(rel);
    }
  }
  return { created, unchanged, differ, skipped };
}
