#!/usr/bin/env node
import { stdin as input } from "node:process";
import { Option, program } from "commander";
import {
  scaffold,
  installSkills,
  installCommands,
  installAgents,
  TOOLS,
  DEFAULT_TOOLS,
  parseTools,
  workflowRevision,
} from "../src/scaffold.js";

import { readTspecConfig, resolvePlaybook, resolvePlaybookContentRoot } from "../src/docs-root.js";

import {
  readChangeStatus,
  readChangeOverview,
  checkChangeReadiness,
  checkDesignSpecDrift,
  checkGraphRules,
  readCoverage,
  readDelivery,
  readLevels,
} from "../src/change-status.js";

const TOOL_IDS = Object.keys(TOOLS).join(", ");

/** Resolve the tool list from `--tools`, a picker, or the default. */
async function resolveTools(options) {
  if (options.tools !== undefined) return parseTools(options.tools);
  if (!input.isTTY) return DEFAULT_TOOLS;
  const choices = Object.entries(TOOLS).map(([value, { label, dir }]) => ({
    name: `${label} (${dir})`,
    value,
    checked: DEFAULT_TOOLS.includes(value),
  }));
  const { checkbox } = await import("@inquirer/prompts");
  return checkbox({
    message: "Select agent harnesses to install skills for",
    choices,
  });
}

async function resolveScope(options) {
  if (options.scope !== undefined) return options.scope;
  if (!input.isTTY) return "project";
  const { select } = await import("@inquirer/prompts");
  return select({
    message: "Where should workflow skills be installed?",
    choices: [
      { name: "Project (this repository)", value: "project" },
      { name: "User (available in all projects)", value: "user" },
    ],
    default: "project",
  });
}

function describeTools(ids, scope = "project") {
  return ids
    .map((id) => {
      const dir = scope === "user" ? `~/${TOOLS[id].userDir}` : TOOLS[id].dir;
      return `${TOOLS[id].label} (${dir})`;
    })
    .join(", ");
}

/** Install skills, commands, and agent definitions for the selected harnesses. */
function installHarness(tools, scope, options) {
  const shared = {
    scope,
    tools,
    force: options.force === true,
    link: options.link === true,
    dryRun: options.dryRun === true,
  };
  return {
    skills: installSkills(shared),
    commands: installCommands({ ...shared, directory: process.cwd() }),
    agents: installAgents(shared),
  };
}

/**
 * Every harness file a dry run considered, grouped by the class it falls in.
 *
 * The three classes are the whole point of a dry run: a file it would create, a
 * file that already matches the shipped source, and a file whose installed
 * content differs from it. Without the last one a project cannot tell that it
 * runs a stale workflow, because an installed skill is a copy.
 */
function printHarnessBuckets({ skills, commands, agents }) {
  const buckets = [skills, commands, agents];
  const classes = [
    ["Files that would be created", "created"],
    ["Files that already match the shipped source", "unchanged"],
    ["Files that differ from the shipped source", "differ"],
    ["Files skipped behind a symlinked directory", "skipped"],
  ];
  for (const [label, key] of classes) {
    const files = buckets.flatMap((bucket) => bucket?.[key] ?? []);
    if (files.length === 0) continue;
    console.log(`  ${label}:`);
    for (const file of files) console.log(`    - ${file}`);
  }
}

/** Print what a harness installation created, found current, or found stale. */
function reportHarnessInstall({ skills, commands, agents }, tools, scope) {
  const buckets = [skills, commands, agents];
  const filesOf = (key) => buckets.flatMap((bucket) => bucket?.[key] ?? []);

  if (tools.length > 0 && skills.created.length > 0) {
    console.log(`Installed skills for: ${describeTools(tools, scope)}`);
  }
  if (agents.created.length > 0) {
    console.log(`Installed ${agents.created.length} agent definition(s).`);
  }
  if (commands.created.length > 0) {
    console.log(
      `Installed ${commands.created.length} slash command(s) (tspec:...).`,
    );
  }
  const unchanged = filesOf("unchanged");
  if (unchanged.length > 0) {
    console.log(`${unchanged.length} harness file(s) already match the shipped source.`);
  }
  const differing = filesOf("differ");
  if (differing.length > 0) {
    console.log(`${differing.length} harness file(s) differ from the shipped source:`);
    for (const file of differing) console.log(`    - ${file}`);
  }
  const skipped = filesOf("skipped");
  if (skipped.length > 0) {
    console.log(`Skipped ${skipped.length} harness file(s) behind a symlinked directory.`);
  }
}

program
  .name("tspec")
  .description(
    "Tracer Spec Workflow - scaffold a project and install the workflow skills",
  )
  .version(workflowRevision());

program
  .command("init")
  .description(
    "Initialize a Tracer Spec Workflow project: scaffold structure and install skills",
  )
  .argument("[name]", "Project name (defaults to current directory name)")
  .option("--force", "Overwrite existing files")
  .option("--skip-skills", "Scaffold only: install no skill, command, or agent into any harness")
  .option("--link", "Link installed skills to the package source")
  .addOption(
    new Option("--scope <scope>", "Choose project or user skill installation").choices(["project", "user"]),
  )
  .option("--dry-run", "Preview actions without writing files")
  .option(
    "--docs-root <path>",
    "AsciiDoc content root, recorded as docsRoot in tspec.yml (default: the content source of the project playbook, else docs)",
  )
  .option(
    "--tools <ids>",
    `Agent harnesses to install skills for (comma-separated, 'all', 'none'). Valid: ${TOOL_IDS}`,
  )
  .action(async (name, options) => {
    const tools =
      options.skipSkills === true ? [] : await resolveTools(options);
    const scope = tools.length > 0 ? await resolveScope(options) : "project";

    // The playbook of the project decides where its content lives when the
    // command names no root, so the scaffold and the graph agree without an
    // operator keeping two values in step.
    const docsRoot =
      options.docsRoot ??
      resolvePlaybookContentRoot(process.cwd(), resolvePlaybook(process.cwd(), undefined));

    const result = scaffold({
      name,
      directory: process.cwd(),
      docsRoot,
      force: options.force === true,
      dryRun: options.dryRun === true,
    });

    const installed =
      tools.length > 0
        ? installHarness(tools, scope, options)
        : { skills: { created: [], skipped: [] }, commands: { created: [], skipped: [] }, agents: { created: [], skipped: [] } };

    if (options.dryRun === true) {
      console.log("[DRY RUN] Would initialize project:");
      console.log(`  Component name: ${result.name}`);
      console.log(`  Title: ${result.title}`);
      if (tools.length > 0) {
        console.log(`  Skills for: ${describeTools(tools, scope)}`);
      }
      console.log(`  Content root: ${result.docsRoot}`);
      console.log("  Scaffold files that would be created:");
      for (const f of result.created) {
        console.log(`    - ${f}`);
      }
      if (result.skipped.length > 0) {
        console.log("  Files the project already holds, to merge by hand:");
        for (const f of result.skipped) {
          console.log(`    - ${f}`);
        }
      }
      if (tools.length > 0) printHarnessBuckets(installed);
      return;
    }

    console.log(`Initialized Tracer Spec Workflow project '${result.name}'.`);
    console.log(`Created ${result.created.length} file(s).`);
    console.log(`Recorded workflow revision ${result.version} and content root ${result.docsRoot}.`);
    if (tools.length > 0) reportHarnessInstall(installed, tools, scope);
    if (result.skipped.length > 0) {
      console.log(
        `Left ${result.skipped.length} existing file(s) in place — merge each by hand (or use --force to overwrite):`,
      );
      for (const f of result.skipped) {
        console.log(`    - ${f}`);
      }
    }
    console.log("");
    console.log("Next steps:");
    console.log("  1. Install dependencies:  pnpm install");
    console.log('  2. Record a change:       tspec-new-change "your feature"');
    console.log("  3. Build docs:            pnpm run build");
    console.log("");
    console.log("pnpm run validate gates the content. On a graph with no items it reports");
    console.log("the empty graph and an empty matrix per declared role, and it goes green");
    console.log("once the graph holds an item of each role those matrices name.");
  });

program
  .command("install")
  .description(
    "Install the workflow skills, slash commands, and agent definitions into harnesses without scaffolding",
  )
  .option("--force", "Overwrite existing harness files")
  .option("--link", "Link installed harness files to the package source")
  .addOption(
    new Option("--scope <scope>", "Choose project or user installation").choices(["project", "user"]),
  )
  .option("--dry-run", "Preview actions without writing files")
  .option(
    "--tools <ids>",
    `Agent harnesses to install for (comma-separated, 'all', 'none'). Valid: ${TOOL_IDS}`,
  )
  .action(async (options) => {
    const tools = await resolveTools(options);
    if (tools.length === 0) {
      throw new Error(
        "No harness selected. Pass --tools <ids> (or 'all'); 'none' installs nothing.",
      );
    }
    const scope = await resolveScope(options);
    const installed = installHarness(tools, scope, options);

    if (options.dryRun === true) {
      console.log("[DRY RUN] Would install harness files:");
      console.log(`  Skills for: ${describeTools(tools, scope)}`);
      printHarnessBuckets(installed);
      return;
    }

    reportHarnessInstall(installed, tools, scope);
  });

program
  .command("status [changeId]")
  .description("Report a change's lifecycle status and readiness, or every unclosed change")
  .option("-c, --config <path>", "Traceability config path (default: traceability.yml)")
  .option("--docs <path>", "Read one AsciiDoc directory instead of the playbook")
  .option("--playbook <path>", "Antora playbook to harvest (default: antora-playbook.yml)")
  .option("--all", "Report every change that is neither closed nor rejected")
  .option("-t, --titles", "Append the change title to each reported line")
  .action(async (changeId, options) => {
    const wantsAll = options.all === true;
    if (wantsAll === Boolean(changeId)) {
      throw new Error("Pass one change ID, or --all to report every unclosed change");
    }
    // The flag wins, then `tspec.yml`, then the built-in default of no title.
    const titles =
      options.titles === true || readTspecConfig(process.cwd())?.status?.titles === true;
    const titleField = (row) => (titles ? ` title=${row.title}` : "");
    if (wantsAll) {
      const rows = await readChangeOverview(process.cwd(), options);
      for (const row of rows) {
        console.log(
          `${row.id} status=${row.status} actionable=${row.actionable} next=${row.next}${titleField(row)}`,
        );
      }
      return;
    }
    const result = await readChangeStatus(process.cwd(), changeId, options);
    console.log(
      `${result.id} status=${result.status} actionable=${result.actionable} finished=${result.finished}${titleField(result)}`,
    );
  });

program
  .command("check [changeId]")
  .description("Check a change against the graph rules that span files and items")
  .option("-c, --config <path>", "Traceability config path (default: traceability.yml)")
  .option("--docs <path>", "Read one AsciiDoc directory instead of the playbook")
  .option("--playbook <path>", "Antora playbook to harvest (default: antora-playbook.yml)")
  .option("--all", "Check the graph-wide rules: the declared workflow and validation rules, trace links to superseded items, and design specifications their module has moved past")
  .action(async (changeId, options) => {
    if (options.all) {
      const graphRules = await checkGraphRules(process.cwd(), options);
      const driftRules = await checkDesignSpecDrift(process.cwd(), options);
      const violations = [...graphRules.violations, ...driftRules.violations];
      if (violations.length === 0) {
        console.log("graph rules=ok");
        return;
      }
      for (const violation of violations) {
        console.error(`Error: ${violation.id} ${violation.message} [${violation.rule}]`);
      }
      console.error(`graph rules=${violations.length} violation(s)`);
      process.exit(1);
    }
    if (!changeId) {
      console.error("Error: pass a change id or --all.");
      process.exit(1);
    }
    const result = await checkChangeReadiness(process.cwd(), changeId, options);
    if (!result.checked) {
      console.log(`${result.id} check=skipped (${result.reason})`);
      return;
    }
    if (result.satisfied) {
      console.log(`${result.id} check=ok design=${result.designs.join(",")}`);
      return;
    }
    if (result.designs.length === 0) {
      console.error(
        `Error: ${result.id} has ${result.tasksFile} but the graph records no design item for it.`,
      );
    }
    for (const id of result.unplanned) {
      console.error(
        `Error: ${result.id} realizes ${id}, which no task in ${result.tasksFile} names.`,
      );
    }
    for (const id of result.unknown) {
      console.error(
        `Error: ${result.id} names ${id} in ${result.tasksFile}, which the graph does not hold.`,
      );
    }
    process.exit(1);
  });

program
  .command("coverage")
  .description("Report how many current requirements a test item verifies")
  .option("-c, --config <path>", "Traceability config path (default: traceability.yml)")
  .option("--docs <path>", "Read one AsciiDoc directory instead of the playbook")
  .option("--playbook <path>", "Antora playbook to harvest (default: antora-playbook.yml)")
  .option("--list", "List every uncovered requirement ID")
  .action(async (options) => {
    const result = await readCoverage(process.cwd(), options);
    const pct = result.total === 0 ? 0 : ((result.covered / result.total) * 100).toFixed(1);
    console.log(
      `requirements=${result.total} covered=${result.covered} uncovered=${result.uncovered.length} coverage=${pct}%`,
    );
    if (options.list && result.uncovered.length > 0) {
      console.log(result.uncovered.join("\n"));
    }
  });

program
  .command("delivery [requirementId]")
  .description("Report whether the graph holds a delivered claim for each approved requirement")
  .option("-c, --config <path>", "Traceability config path (default: traceability.yml)")
  .option("--docs <path>", "Read one AsciiDoc directory instead of the playbook")
  .option("--playbook <path>", "Antora playbook to harvest (default: antora-playbook.yml)")
  .action(async (requirementId, options) => {
    const result = await readDelivery(process.cwd(), requirementId, options);
    if (result.id !== undefined) {
      console.log(`${result.id} ${result.verdict}`);
      return;
    }
    console.log(
      `requirements=${result.total} delivered=${result.delivered} inherited=${result.inherited} in-progress=${result.inProgress} unclaimed=${result.unclaimed.length}`,
    );
    if (result.unclaimed.length > 0) {
      console.log(result.unclaimed.join("\n"));
    }
  });

program
  .command("levels [role]")
  .description("Report the level ladder a project declares for a role, and the refinement stage that owns each level")
  .option("-c, --config <path>", "Traceability config path (default: traceability.yml)")
  .option("--docs <path>", "Read one AsciiDoc directory instead of the playbook")
  .option("--playbook <path>", "Antora playbook to harvest (default: antora-playbook.yml)")
  .option("--json", "Output the resolved ladder as a JSON object")
  .action(async (role, options) => {
    const result = await readLevels(process.cwd(), role ?? "requirement", options);
    if (options.json) {
      console.log(JSON.stringify(result, null, 2));
      return;
    }
    console.log(
      `role=${result.role} levels=${result.levels.join(",")} ` +
        `change-refinement=${result.changeRefinement} feature-refinement=${result.featureRefinement.join(",")}`,
    );
  });

try {
  await program.parseAsync(process.argv);
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(1);
}
