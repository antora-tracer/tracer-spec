import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const cli = fileURLToPath(new URL('../bin/tspec.js', import.meta.url))

const baseConfig = `extends: minimal
roles:
  - change
relations:
  requirement:
    requirement:
      refines:
        reverse: refined_by
`

const declaredConfig = `${baseConfig}roleMetadata:
  requirement:
    levels:
      - platform
      - subsystem
`

function project (t, items, config = baseConfig) {
  const directory = mkdtempSync(join(tmpdir(), 'tracer-levels-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  mkdirSync(join(directory, 'docs'), { recursive: true })
  writeFileSync(join(directory, 'traceability.yml'), config)
  writeFileSync(join(directory, 'docs/requirements.adoc'), items)
  return directory
}

function requirement (id, level, link = '') {
  return `[#${id}, item, role=requirement, status=draft, level=${level}${link}, title="${id}"]\n--\nThe system SHALL behave.\n--\n`
}

function run (directory, ...args) {
  return spawnSync(process.execPath, [cli, ...args], { cwd: directory, encoding: 'utf8' })
}

test('levels reports the default ladder and the stage that owns each level', (t) => {
  const directory = project(t, requirement('REQ-ONE', 'component'))
  const result = run(directory, 'levels', 'requirement')

  assert.equal(result.status, 0, result.stderr)
  assert.equal(
    result.stdout.trim(),
    'role=requirement levels=product,component,software change-refinement=software feature-refinement=product,component'
  )
})

test('levels reports a declared ladder in declared order', (t) => {
  const directory = project(t, requirement('REQ-ONE', 'platform'), declaredConfig)
  const result = run(directory, 'levels', 'requirement')

  assert.equal(result.status, 0, result.stderr)
  assert.equal(
    result.stdout.trim(),
    'role=requirement levels=platform,subsystem change-refinement=subsystem feature-refinement=platform'
  )
})

test('levels reports the resolved ladder as JSON', (t) => {
  const directory = project(t, requirement('REQ-ONE', 'platform'), declaredConfig)
  const result = run(directory, 'levels', 'requirement', '--json')

  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(JSON.parse(result.stdout), {
    role: 'requirement',
    levels: ['platform', 'subsystem'],
    changeRefinement: 'subsystem',
    featureRefinement: ['platform']
  })
})

test('levels rejects a role the project does not declare', (t) => {
  const directory = project(t, requirement('REQ-ONE', 'component'))
  const result = run(directory, 'levels', 'nope')

  assert.notEqual(result.status, 0)
  assert.equal(result.stdout, '')
  assert.match(result.stderr, /Unknown role: nope/)
})

test('check reports a requirement at a level the project does not declare', (t) => {
  const directory = project(t, requirement('REQ-ONE', 'platform'))
  const result = run(directory, 'check', '--all')

  assert.notEqual(result.status, 0)
  assert.match(
    result.stderr,
    /Error: REQ-ONE level 'platform' is not one the project declares for role 'requirement' \(product, component, software\) \[undeclared-level\]/
  )
})

test('check accepts a requirement at a declared level, declared or default', (t) => {
  const declared = project(t, requirement('REQ-ONE', 'subsystem'), declaredConfig)
  const defaulted = project(t, requirement('REQ-ONE', 'software'))

  for (const directory of [declared, defaulted]) {
    const result = run(directory, 'check', '--all')
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stdout.trim(), 'graph rules=ok')
  }
})

test('check reports a refines link that points down the ladder', (t) => {
  const directory = project(
    t,
    [
      requirement('REQ-NARROW', 'software'),
      requirement('REQ-DOWN', 'product', ', refines=REQ-NARROW')
    ].join('\n')
  )
  const result = run(directory, 'check', '--all')

  assert.notEqual(result.status, 0)
  assert.match(
    result.stderr,
    /Error: REQ-DOWN refines 'REQ-NARROW', whose level 'software' is narrower than its own 'product' \[refines-narrower\]/
  )
})

test('check reports a reverse-authored refined_by link that canonicalizes down the ladder', (t) => {
  const directory = project(
    t,
    [
      requirement('REQ-BROAD', 'product'),
      requirement('REQ-NARROW', 'software', ', refined_by=REQ-BROAD')
    ].join('\n')
  )
  const result = run(directory, 'check', '--all')

  assert.notEqual(result.status, 0)
  assert.match(
    result.stderr,
    /Error: REQ-BROAD refines 'REQ-NARROW', whose level 'software' is narrower than its own 'product' \[refines-narrower\]/
  )
})

test('check accepts a refines link that points up the ladder and one that is absent', (t) => {
  const directory = project(
    t,
    [
      requirement('REQ-BROAD', 'product'),
      requirement('REQ-NARROW', 'software', ', refines=REQ-BROAD'),
      requirement('REQ-ALONE', 'component')
    ].join('\n')
  )
  const result = run(directory, 'check', '--all')

  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), 'graph rules=ok')
})

test('the shipped skills resolve the ladder instead of asserting level names', () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const skills = [
    'skills/tspec-refine-feature/SKILL.md',
    'skills/tspec-refine-change/SKILL.md'
  ].map((path) => [path, readFileSync(join(root, path), 'utf8')])

  for (const [path, content] of skills) {
    assert.match(content, /tspec levels requirement/, `${path} does not resolve the ladder`)
    assert.doesNotMatch(content, /levels are exactly/, `${path} still asserts fixed level names`)
  }

  const commands = [
    'commands/refine-feature.md',
    'commands/refine-change.md'
  ].map((path) => readFileSync(join(root, path), 'utf8'))
  for (const content of commands) {
    assert.doesNotMatch(content, /product\/component requirements|software requirements/)
  }

  const scaffold = readFileSync(join(root, 'templates/traceability.yml'), 'utf8')
  assert.match(scaffold, /roleMetadata:/, 'the scaffold does not document the ladder declaration')
  const page = readFileSync(
    join(root, 'templates/__DOCS__/modules/specs/pages/requirements.adoc'),
    'utf8'
  )
  assert.match(page, /roleMetadata\.requirement\.levels/)
})

test('check does not report the level rules for a requirement without a level', (t) => {
  const directory = project(
    t,
    '[#REQ-ONE, item, role=requirement, status=draft, title="REQ-ONE"]\n--\nThe system SHALL behave.\n--\n'
  )
  const result = run(directory, 'check', '--all')

  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), 'graph rules=ok')
})
