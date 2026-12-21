import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const cli = fileURLToPath(new URL('../bin/tspec.js', import.meta.url))

const config = `extends: minimal
roles:
  - change
relations:
  requirement:
    requirement:
      refines:
        reverse: refined_by
`

function project (t, { stageSkills, skills = {} }) {
  const directory = mkdtempSync(join(tmpdir(), 'tracer-stage-skills-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  mkdirSync(join(directory, 'docs'), { recursive: true })
  writeFileSync(join(directory, 'traceability.yml'), config)
  writeFileSync(
    join(directory, 'docs/requirements.adoc'),
    '[#REQ-ONE, item, role=requirement, status=draft, level=software, title="REQ-ONE"]\n--\nThe system SHALL behave.\n--\n'
  )
  writeFileSync(
    join(directory, 'tspec.yml'),
    `docsRoot: docs\n${stageSkills === undefined ? '' : `\nstageSkills:\n${stageSkills}\n`}`
  )
  for (const [name, stage] of Object.entries(skills)) {
    const dir = join(directory, '.omp/skills', name)
    mkdirSync(dir, { recursive: true })
    const frontmatter = stage ? `name: ${name}\nstage: ${stage}` : `name: ${name}`
    writeFileSync(join(dir, 'SKILL.md'), `---\n${frontmatter}\n---\n\nThe technique.\n`)
  }
  return directory
}

function check (directory) {
  return spawnSync(process.execPath, [cli, 'check', '--all'], { cwd: directory, encoding: 'utf8' })
}

test('check accepts a stage mapping the project resolves', (t) => {
  const directory = project(t, {
    stageSkills: '  tspec-apply-change: [tdd-workflow]',
    // The stage skill and the attached skill are both held; only the attached
    // one stamps its stage.
    skills: { 'tspec-apply-change': undefined, 'tdd-workflow': 'tspec-apply-change' }
  })
  const result = check(directory)

  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), 'graph rules=ok')
})

test('check accepts a project that attaches nothing', (t) => {
  const directory = project(t, { stageSkills: undefined, skills: {} })
  const result = check(directory)

  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), 'graph rules=ok')
})

test('check reports an attached name no project harness directory holds', (t) => {
  const directory = project(t, {
    stageSkills: '  tspec-apply-change: [tdd-workflow]',
    skills: { 'tspec-apply-change': 'tspec-apply-change' }
  })
  const result = check(directory)

  assert.notEqual(result.status, 0)
  assert.match(
    result.stderr,
    /Error: tspec-apply-change\/tdd-workflow is attached to a stage, but no project harness directory holds a skill of that name \(probed \.omp\/skills, \.claude\/skills, \.agents\/skills, \.pi\/skills\) \[stage-skill\]/
  )
})

test('check reports an attached skill that declares another stage', (t) => {
  const directory = project(t, {
    stageSkills: '  tspec-apply-change: [tdd-workflow]',
    skills: { 'tspec-apply-change': 'tspec-apply-change', 'tdd-workflow': 'tspec-archive' }
  })
  const result = check(directory)

  assert.notEqual(result.status, 0)
  assert.match(
    result.stderr,
    /Error: tspec-apply-change\/tdd-workflow is attached to stage 'tspec-apply-change', but the skill the project holds declares stage 'tspec-archive' \[stage-skill\]/
  )
})

test('check reports a stage key that no shipped stage skill reads', (t) => {
  const directory = project(t, {
    stageSkills: '  tspec-apply-changes: [tdd-workflow]',
    skills: { 'tdd-workflow': 'tspec-apply-changes' }
  })
  const result = check(directory)

  assert.notEqual(result.status, 0)
  assert.match(
    result.stderr,
    /Error: tspec-apply-changes names no stage skill: no shipped skill that loads the stageSkills mapping has that name, so the stage loads nothing \[stage-skill\]/
  )
})

test('check reports a stage key that names a shipped command skill', (t) => {
  // The key names a skill the package ships and the project holds, so a probe of
  // either directory would accept it; the load declaration in the packaged skill
  // is what says no stage reads this key.
  const directory = project(t, {
    stageSkills: '  tspec-write-item: [tdd-workflow]',
    skills: { 'tspec-write-item': undefined, 'tdd-workflow': 'tspec-write-item' }
  })
  const result = check(directory)

  assert.notEqual(result.status, 0)
  assert.match(
    result.stderr,
    /Error: tspec-write-item names no stage skill: no shipped skill that loads the stageSkills mapping has that name, so the stage loads nothing \[stage-skill\]/
  )
})

test('check reports a stage skill the project does not hold', (t) => {
  const directory = project(t, {
    stageSkills: '  tspec-refine-feature: [tdd-workflow]',
    skills: { 'tdd-workflow': undefined }
  })
  const result = check(directory)

  assert.notEqual(result.status, 0)
  assert.match(
    result.stderr,
    /Error: tspec-refine-feature names no workflow skill the project holds, so the stage loads nothing \(probed \.omp\/skills, \.claude\/skills, \.agents\/skills, \.pi\/skills\) \[stage-skill\]/
  )
})

test('check reports a stage key that names a technique skill the project holds', (t) => {
  // The skill is held, so the directory probe alone would accept the key; the
  // packaged stage set is what says no stage loads it.
  const directory = project(t, {
    stageSkills: '  tdd-workflow: [tdd-workflow]',
    skills: { 'tdd-workflow': undefined }
  })
  const result = check(directory)

  assert.notEqual(result.status, 0)
  assert.match(
    result.stderr,
    /Error: tdd-workflow names no stage skill: no shipped skill that loads the stageSkills mapping has that name, so the stage loads nothing \[stage-skill\]/
  )
})
