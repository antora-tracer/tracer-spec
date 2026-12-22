import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { load } from 'js-yaml'

// REQ-031 and REQ-032 are gates the `tspec-refine-feature` stage keeps, so the
// artifacts that carry them are the skill's prose and its eval suite. No run
// executes that suite here: `scripts/evaluate-skills.js` needs the `claude` CLI,
// and a stub would replay a scripted transcript rather than follow the skill.
// These cases pin the evidence and the transitions the gates rest on, and
// TST-070 records that boundary.
const root = fileURLToPath(new URL('..', import.meta.url))
const suite = JSON.parse(
  readFileSync(join(root, 'skills/tspec-refine-feature/evals/evals.json'), 'utf8')
)
const skill = readFileSync(join(root, 'skills/tspec-refine-feature/SKILL.md'), 'utf8')

// `templates/traceability.yml` carries `{{docsRoot}}` placeholders in unquoted
// scalars, which no YAML reader accepts, so they are neutralized before parsing.
const requirementWorkflow = (path) =>
  load(readFileSync(join(root, path), 'utf8').replace(/\{\{[^}]*\}\}/g, 'PLACEHOLDER'))
    .workflow.requirement

const caseNamed = (name) => {
  const found = suite.evals.find((evaluation) => evaluation.name === name)
  assert.ok(found, `the refine-feature suite has no case named ${JSON.stringify(name)}`)
  return found
}

const written = (evaluation) =>
  evaluation.expectations
    .filter((expectation) => expectation.type === 'new_file_contains')
    .map((expectation) => expectation.value)

test('the refine-feature suite names its skill and its fixtures resolve', () => {
  assert.equal(suite.skill_name, 'tspec-refine-feature')
  assert.ok(suite.evals.length > 0, 'the suite carries no cases')
  for (const evaluation of suite.evals) {
    // The runner refuses an absolute fixture path and a missing directory, so a
    // case that would fail before it ran is caught here instead.
    assert.ok(!evaluation.fixture.startsWith('/'), `${evaluation.name} names an absolute fixture`)
    const fixture = join(root, evaluation.fixture)
    assert.ok(existsSync(fixture) && statSync(fixture).isDirectory(), `${evaluation.name} fixture is missing: ${evaluation.fixture}`)
  }
})

test('a partial refinement is expected to stay draft', () => {
  // The state has to exist and has to lead somewhere: a graph whose `draft`
  // had no outgoing transition could not be saved and refined later.
  for (const path of ['traceability.yml', 'templates/traceability.yml']) {
    const { states, transitions } = requirementWorkflow(path)
    assert.ok(states.includes('draft'), `${path} does not declare the draft state`)
    assert.ok((transitions.draft ?? []).length > 0, `${path} gives draft no outgoing transition`)
  }
  const evaluation = caseNamed('approved partial feature remains draft')
  assert.ok(written(evaluation).includes('status=draft'), 'the case does not expect a draft item')
  // The permission to keep a partial refinement is the skill's to state, so the
  // clause that grants it is pinned beside the expectation that shows it.
  assert.match(skill, /retain approved partial items as drafts/, 'the skill does not permit a partial refinement to remain draft')
  // A partial refinement must not be approved to be kept, so expecting both
  // states in one case would leave the gate untested.
  assert.doesNotMatch(written(evaluation).join(' '), /status=approved/, 'the case approves a partial refinement')
})

test('approval is reached only through review, after the user confirms', () => {
  // `approved` must be unreachable without `reviewed`, and a direct draft ->
  // approved edge would let a refinement skip the confirmation gate.
  for (const path of ['traceability.yml', 'templates/traceability.yml']) {
    const { transitions } = requirementWorkflow(path)
    const reaching = Object.entries(transitions)
      .filter(([, targets]) => targets.includes('approved'))
      .map(([from]) => from)
    assert.deepEqual(reaching, ['reviewed'], `${path} reaches approved from ${reaching.join(', ')}`)
    assert.ok(transitions.draft.includes('reviewed'), `${path} does not declare draft -> reviewed`)
  }
  const evaluation = caseNamed('ticket update needs separate approval')
  assert.ok(written(evaluation).includes('status=approved'), 'the case does not expect an approved item')
  // The gate is the ordering the skill states: confirm, then advance.
  assert.match(skill, /Only after the user explicitly confirms/, 'the skill does not gate advancement on confirmation')
  assert.match(skill, /Do not infer estimatability/, 'the skill does not forbid inferring estimatability')
})
