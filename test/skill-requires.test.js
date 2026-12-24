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

/**
 * A project whose harness directory holds `skills`, each declared by the body
 * its frontmatter carries. `packageSkills` land in the skills directory of the
 * @antora-tracer/core package the project installed instead.
 */
function project (t, { skills = {}, packageSkills = [] }) {
  const directory = mkdtempSync(join(tmpdir(), 'tracer-skill-requires-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  mkdirSync(join(directory, 'docs'), { recursive: true })
  writeFileSync(join(directory, 'traceability.yml'), config)
  writeFileSync(join(directory, 'tspec.yml'), 'docsRoot: docs\n')
  writeFileSync(
    join(directory, 'docs/requirements.adoc'),
    '[#REQ-ONE, item, role=requirement, status=draft, level=software, title="REQ-ONE"]\n--\nThe system SHALL behave.\n--\n'
  )
  for (const [name, frontmatter] of Object.entries(skills)) {
    const dir = join(directory, '.omp/skills', name)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${name}\n${frontmatter}\n---\n\nThe skill.\n`)
  }
  for (const name of packageSkills) {
    const dir = join(directory, 'node_modules/@antora-tracer/core/skills', name)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${name}\n---\n\nThe skill.\n`)
  }
  return directory
}

function check (directory) {
  return spawnSync(process.execPath, [cli, 'check', '--all'], { cwd: directory, encoding: 'utf8' })
}

test('check accepts a prerequisite the project holds', (t) => {
  const directory = project(t, {
    skills: { 'tspec-write-item': 'requires: [write-item]', 'write-item': undefined }
  })
  const result = check(directory)

  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), 'graph rules=ok')
})

test('check accepts a prerequisite the installed core package ships', (t) => {
  // No harness directory holds it, so the package probe is what accepts the
  // declaration: the file an agent can read by path is what the check honours.
  const directory = project(t, {
    skills: { 'tspec-write-item': 'requires: [write-item]' },
    packageSkills: ['write-item']
  })
  const result = check(directory)

  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), 'graph rules=ok')
})

test('check accepts a bare name as a one-item list', (t) => {
  const directory = project(t, {
    skills: { 'tspec-write-item': 'requires: write-item', 'write-item': undefined }
  })
  const result = check(directory)

  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), 'graph rules=ok')
})

test('check ignores a skill that declares no prerequisite', (t) => {
  const directory = project(t, { skills: { 'tspec-write-item': undefined } })
  const result = check(directory)

  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), 'graph rules=ok')
})

test('check reports a prerequisite no harness directory and no package holds', (t) => {
  const directory = project(t, {
    skills: { 'tspec-write-item': 'requires: [write-item]' }
  })
  const result = check(directory)

  assert.notEqual(result.status, 0)
  assert.match(
    result.stderr,
    /Error: tspec-write-item\/write-item requires a skill the project does not hold: no harness directory \(probed \.omp\/skills, \.claude\/skills, \.agents\/skills, \.pi\/skills\) holds it, and the installed @antora-tracer\/core package does not ship it \[skill-requires\]/
  )
})
