---
name: tspec-capture-feedback
description: >
  Use when a user corrects how a workflow stage behaves, or when the recorded corrections need reporting — as candidate scenarios for a skill, or as corrections that name no shipped skill.
argument-hint: "[<stage-skill>]"
license: MIT
compatibility: antora-tracer
allowed-tools: Read, Write, Edit
---

Record what a user corrected as a feedback entry, and report the entries that justify a change to a shipped skill.

## The log

`evals/feedback/entries.jsonl` holds one JSON object per line:

* `id` — the entry's name, `fb-<n>`, with `<n>` one past the highest number the log holds.
* `skill` — the shipped workflow skill the correction applies to, or `null` when the correction names no shipped skill.
* `correction` — the corrected behaviour, in the user's words.
* `evidence` — what the agent did and what the user expected instead: the prompt or operation, the observed behaviour, and the expected behaviour.
* `recordedAt` — the capture date, `YYYY-MM-DD`.

## Process

1. Read the session for corrections the user made about how a workflow stage behaved — that is, statements that the behaviour the stage prescribes is wrong. A change of scope, a new requirement, a question, or a clarification is not a correction; neither is a correction the user withdrew.
2. Decide the shipped workflow skill each correction applies to: `tspec-explore`, `tspec-refine-feature`, `tspec-new-change`, `tspec-refine-change`, `tspec-apply-change`, `tspec-archive`, `tspec-validate`, `tspec-write-item`, `tspec-track`, or `tspec-capture-feedback`. A correction that applies to no shipped workflow skill takes `"skill": null` and is reported apart as unmatched.
3. Append one line per correction to `evals/feedback/entries.jsonl`, carrying the fields above. Create the file when it does not exist.
4. Group the log by `skill`. For each entry, decide whether an earlier entry for the same skill records the same correction: their `correction` text matches after case folding and whitespace normalization, or one entry's `id` appears in the other's text. Report every matching entry as a candidate scenario for that skill, using the words `candidate scenario`; report the entries that name no shipped workflow skill as unmatched, using the word `unmatched`; and say plainly when no entry recurs.
5. Report every entry you wrote by `id`, with its skill and the number of entries that skill now holds. Report no candidate when none recurs.
6. When the maintainer selects an entry to act on, append one case to `skills/<skill>/evals/evals.json`: its `prompt` carries the correction, its `feedback` field names the entry's `id`, and its `expectations` lists expectation objects the runner declares — each carrying `configuration`, `type`, and `text`, and `value` where the type takes one — following the shape of the cases that file already holds. Leave `expectations` empty when no declared expectation covers the correction: that makes the case a review case whose transcript is the evidence. Report the case you added. The maintainer may select any entry — one the recurrence report named as a candidate, or any other they name. A selection needs no recurrence, so never refuse to append because the entry is the only one for its skill, and never write an expectation as a bare string.

## Rules

- This skill writes the feedback log, and a skill's evaluation suite only when the maintainer selects an entry. A skill's text stays the maintainer's act alone: `REQ-506` gates it behind their approval.
- One line per correction, appended. Never rewrite, reorder, or delete a line.
- Keep the user's words in `correction`. Do not restate the correction as a requirement, a decision, or a task.
- A correction about this skill's own behaviour is a feedback entry like any other.
- Never infer a correction the user did not make, and never record the stage's own self-assessment as a feedback entry.
- When the log already holds the same correction for that skill, record the new entry anyway: the repeat is what makes it a candidate scenario.

## Handoff

Each stage skill that loads `stageSkills` hands a correction to this skill before it finishes, and a user may invoke it directly at the end of a session. It writes the log, and the scenario of an entry the maintainer selects; it never edits a skill's text.
