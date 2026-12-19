import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const antoraTracer = fileURLToPath(new URL('../node_modules/@antora-tracer/core/lib/src/cli.js', import.meta.url))

function projectDir (t) {
  const directory = mkdtempSync(join(tmpdir(), 'tracer-alloc-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  mkdirSync(join(directory, 'docs'), { recursive: true })
  writeFileSync(join(directory, 'docs/i.adoc'), '= Prose\n\nNo item is declared here.\n')
  return directory
}

function nextId (directory, ...args) {
  return spawnSync(
    process.execPath,
    [antoraTracer, 'next-id', '--prefix', 'REQ', '--config', 'traceability.yml', '-i', 'docs', ...args],
    { cwd: directory, encoding: 'utf8' },
  )
}

test('an unreachable allocator fails instead of allocating locally', (t) => {
  const directory = projectDir(t)
  // Port 9 refuses a connection, so the endpoint is unreachable by construction.
  writeFileSync(join(directory, 'traceability.yml'), 'extends: minimal\nidAllocation:\n  endpoint: http://127.0.0.1:9/allocate\n')

  const remote = nextId(directory)
  assert.notEqual(remote.status, 0)
  assert.match(remote.stderr + remote.stdout, /allocator unreachable/)
  assert.doesNotMatch(remote.stdout, /REQ-001/)

  // The local scan stays reachable, so a project can still ask for it.
  const local = nextId(directory, '--local')
  assert.equal(local.status, 0, local.stderr)
  assert.match(local.stdout, /REQ-001/)
})

test('a project with no allocator scans the working tree', (t) => {
  const directory = projectDir(t)
  writeFileSync(join(directory, 'traceability.yml'), 'extends: minimal\n')

  const result = nextId(directory)
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /REQ-001/)
})
