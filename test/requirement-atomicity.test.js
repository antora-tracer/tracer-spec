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

const ONE_SHALL = 'The system SHALL do one thing.'
const TWO_SHALLS = 'The system SHALL do one thing, and SHALL do another.'

function requirement (id, status, body) {
  return `[#${id}, item, role=requirement, status=${status}, title="${id}"]\n--\n${body}\n--\n`
}

function project (t, { items, atomicityReview }) {
  const directory = mkdtempSync(join(tmpdir(), 'tracer-atomicity-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  mkdirSync(join(directory, 'docs'), { recursive: true })
  writeFileSync(join(directory, 'traceability.yml'), config)
  writeFileSync(join(directory, 'docs/requirements.adoc'), items.join('\n'))
  writeFileSync(
    join(directory, 'tspec.yml'),
    atomicityReview === undefined
      ? 'docsRoot: docs\n'
      : `docsRoot: docs\natomicityReview: [${atomicityReview.join(', ')}]\n`
  )
  return directory
}

function check (directory) {
  return spawnSync(process.execPath, [cli, 'check', '--all'], { cwd: directory, encoding: 'utf8' })
}

test('reports a multi-obligation requirement the set does not name', (t) => {
  const directory = project(t, {
    items: [requirement('REQ-001', 'approved', TWO_SHALLS)],
    atomicityReview: []
  })
  const result = check(directory)

  assert.equal(result.status, 1)
  assert.match(result.stderr, /REQ-001 states more than one obligation.*\[requirement-atomicity\]/)
})

test('accepts a multi-obligation requirement the set names', (t) => {
  const directory = project(t, {
    items: [requirement('REQ-001', 'approved', TWO_SHALLS)],
    atomicityReview: ['REQ-001']
  })
  const result = check(directory)

  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), 'graph rules=ok')
})

test('reports a set name the graph does not hold as a live requirement', (t) => {
  const directory = project(t, {
    items: [requirement('REQ-001', 'approved', ONE_SHALL)],
    atomicityReview: ['REQ-404']
  })
  const result = check(directory)

  assert.equal(result.status, 1)
  assert.match(result.stderr, /REQ-404 .*no live requirement.*\[requirement-atomicity\]/)
})

test('reports a set name whose body states one obligation', (t) => {
  const directory = project(t, {
    items: [
      requirement('REQ-001', 'approved', ONE_SHALL),
      requirement('REQ-002', 'approved', TWO_SHALLS)
    ],
    atomicityReview: ['REQ-001', 'REQ-002']
  })
  const result = check(directory)

  assert.equal(result.status, 1)
  assert.match(result.stderr, /REQ-001 .*states one obligation.*\[requirement-atomicity\]/)
  assert.doesNotMatch(result.stderr, /REQ-002/)
})

test('leaves a superseded multi-obligation requirement alone', (t) => {
  const directory = project(t, {
    items: [requirement('REQ-001', 'superseded', TWO_SHALLS)],
    atomicityReview: []
  })
  const result = check(directory)

  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), 'graph rules=ok')
})

test('does not count a SHALL an Example paragraph only mentions', (t) => {
  const directory = project(t, {
    items: [
      requirement(
        'REQ-001',
        'approved',
        'The system SHALL do one thing.\n\nExample: Given a two-SHALL item,\nwhen the check runs, it reports the two-SHALL item.'
      )
    ],
    atomicityReview: []
  })
  const result = check(directory)

  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), 'graph rules=ok')
})

test('counts a SHALL that follows the Example paragraph', (t) => {
  const directory = project(t, {
    items: [
      requirement(
        'REQ-001',
        'approved',
        'The system SHALL do one thing.\n\nExample: Given an item, when the check runs, it reports it.\n\nThe system SHALL also do another thing.'
      )
    ],
    atomicityReview: []
  })
  const result = check(directory)

  assert.equal(result.status, 1)
  assert.match(result.stderr, /REQ-001 states more than one obligation.*\[requirement-atomicity\]/)
})

test('reports nothing when the project declares no set', (t) => {
  const directory = project(t, {
    items: [requirement('REQ-001', 'approved', TWO_SHALLS)],
    atomicityReview: undefined
  })
  const result = check(directory)

  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), 'graph rules=ok')
})
