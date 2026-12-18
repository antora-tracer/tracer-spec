import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const cli = resolve(import.meta.dirname, '..', 'bin', 'tspec.js')

const config = `extends: minimal
roles:
  - change
  - design_spec
relations:
  change:
    design_spec:
      updates:
        reverse: updated_by
workflow:
  design_spec:
    states: [accepted, superseded]
    transitions:
      accepted: [superseded]
      superseded: []
  change:
    states: [proposed, closed]
    transitions:
      proposed: [closed]
      closed: []
`

function commit (directory, message, seconds) {
  const date = new Date(Date.UTC(2026, 0, 1, 0, 0, seconds)).toISOString()
  const env = { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }
  const result = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', message], {
    cwd: directory,
    encoding: 'utf8',
    env
  })
  assert.equal(result.status, 0, result.stderr)
}

function git (directory, ...args) {
  const result = spawnSync('git', args, { cwd: directory, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
}

function spec (id, attributes = '') {
  return `[#${id}, item, role=design_spec, status=accepted${attributes}, title="${id}"]\n--\nSummary:: ${id}.\n--\n`
}

function specProject (t, { describes = ', describes=src/mod.js', specId = 'DSP-1' } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'tracer-drift-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  git(directory, 'init', '-q')
  mkdirSync(join(directory, 'docs/modules/specs/partials/design-specs'), { recursive: true })
  mkdirSync(join(directory, 'docs/modules/specs/partials/changes'), { recursive: true })
  mkdirSync(join(directory, 'src'), { recursive: true })
  writeFileSync(join(directory, 'traceability.yml'), config)
  writeFileSync(join(directory, 'docs/modules/specs/partials/design-specs', `${specId}.adoc`), spec(specId, describes))
  writeFileSync(join(directory, 'docs/modules/specs/pages.adoc'), '= Specs\n')
  writeFileSync(join(directory, 'src/mod.js'), 'export const one = 1\n')
  git(directory, 'add', '.')
  commit(directory, 'spec and module', 0)
  return directory
}

function changeProject (directory, seconds, body) {
  writeFileSync(join(directory, 'docs/modules/specs/partials/changes/CHG-1.adoc'), body)
  git(directory, 'add', '.')
  commit(directory, 'change', seconds)
}

function modifyModule (directory, seconds) {
  writeFileSync(join(directory, 'src/mod.js'), `export const one = ${seconds}\n`)
  git(directory, 'add', '.')
  commit(directory, 'module change', seconds)
}

function checkAll (directory) {
  return spawnSync(process.execPath, [cli, 'check', '--all'], { cwd: directory, encoding: 'utf8' })
}

test('reports a specification whose module changed after it was last updated', (t) => {
  const directory = specProject(t)
  modifyModule(directory, 10)

  const result = checkAll(directory)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /DSP-1 describes 'src\/mod\.js', which changed after the specification was last updated \[design-spec-drift\]/)
})

test('a specification touched after the module change clears the report', (t) => {
  const directory = specProject(t)
  modifyModule(directory, 10)
  assert.match(checkAll(directory).stderr, /\[design-spec-drift\]/)
  writeFileSync(join(directory, 'docs/modules/specs/partials/design-specs/DSP-1.adoc'), spec('DSP-1', ', describes=src/mod.js').replace('Summary:: DSP-1.', 'Summary:: DSP-1, reviewed.'))
  git(directory, 'add', '.')
  commit(directory, 'review the spec', 20)

  const result = checkAll(directory)
  assert.doesNotMatch(result.stderr, /\[design-spec-drift\]/)
})

test('an updates link declared after the module change clears the report', (t) => {
  const directory = specProject(t)
  modifyModule(directory, 10)
  assert.match(checkAll(directory).stderr, /\[design-spec-drift\]/)
  changeProject(directory, 20, '[#CHG-1, item, role=change, status=closed, title="CHG-1"]\n--\nupdates:DSP-1[]\n--\n')

  const result = checkAll(directory)
  assert.doesNotMatch(result.stderr, /\[design-spec-drift\]/)
})

test('a specification without a describes attribute is skipped', (t) => {
  const directory = specProject(t, { describes: '' })
  modifyModule(directory, 10)

  const result = checkAll(directory)
  assert.doesNotMatch(result.stderr, /\[design-spec-drift\]/)
})
test('reports a drift in any one of several describes paths', (t) => {
  const directory = specProject(t, { describes: ', describes=src/mod.js;src/other.js' })
  writeFileSync(join(directory, 'src/other.js'), 'export const other = 1\n')
  git(directory, 'add', '.')
  commit(directory, 'second module', 5)
  writeFileSync(join(directory, 'src/other.js'), 'export const other = 2\n')
  git(directory, 'add', '.')
  commit(directory, 'second module change', 10)

  const result = checkAll(directory)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /DSP-1 describes 'src\/other\.js'.*\[design-spec-drift\]/)
})
