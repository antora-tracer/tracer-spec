import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'

// The `validate` subcommand lives in the pinned core, so these cases drive the
// published CLI as a black box: the pinned package is the supply, and `REQ-125`
// and `REQ-126` are claims about what it does.
const require = createRequire(import.meta.url)
const coreRoot = dirname(require.resolve('@antora-tracer/core/package.json'))
const cli = join(coreRoot, 'lib/src/cli.js')

const CLEAN = 'extends: minimal\nroles:\n  - change\n'

/** Lay out a throwaway project whose config and graph are the only inputs. */
function project({ config = CLEAN, items = 0 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'tracer-validate-'))
  mkdirSync(join(dir, 'docs'))
  writeFileSync(join(dir, 'traceability.yml'), config)
  if (items > 0) {
    let graph = '= Items\n\n'
    for (let i = 1; i <= items; i += 1) {
      const id = String(i).padStart(3, '0')
      graph += `[#REQ-${id}, item, role=requirement, level=software, status=approved, title="Item ${i}"]\n`
      graph += `--\nThe system SHALL do thing ${i}.\n--\n\n`
    }
    writeFileSync(join(dir, 'docs/items.adoc'), graph)
  }
  return dir
}

function validate(dir) {
  const started = process.hrtime.bigint()
  const result = spawnSync(
    process.execPath,
    [cli, 'validate', '-i', 'docs', '--config', 'traceability.yml'],
    { cwd: dir, encoding: 'utf8' }
  )
  return { ...result, elapsedMs: Number(process.hrtime.bigint() - started) / 1e6 }
}

test('a config that names an undeclared role exits nonzero and reports the location', () => {
  const dir = project({
    config: `${CLEAN}relations:\n  change:\n    notdeclared:\n      addresses:\n        reverse: addressed_by\n`,
  })
  try {
    const { status, stderr } = validate(dir)
    assert.notEqual(status, 0, `expected a nonzero exit, got ${status}`)
    // The location carries both the file and the offending role name, so a
    // diagnostic that named only one of them fails.
    assert.match(stderr, /traceability\.yml/, stderr)
    assert.match(stderr, /notdeclared/, stderr)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a config that cannot be parsed exits nonzero and reports the location', () => {
  const dir = project({ config: 'extends: minimal\nroles: [change\n' })
  try {
    const { status, stderr } = validate(dir)
    assert.notEqual(status, 0, `expected a nonzero exit, got ${status}`)
    // The parser reports a line:column and echoes the offending source, so a
    // bare failure with no position fails the case.
    assert.match(stderr, /\d+:\d+/, stderr)
    assert.match(stderr, /roles: \[change/, stderr)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a thousand-item graph validates within one second', () => {
  const dir = project({ items: 1000 })
  try {
    const { status, stdout, elapsedMs } = validate(dir)
    assert.equal(status, 0, stdout)
    assert.match(stdout, /1000 items/, stdout)
    assert.ok(elapsedMs < 1000, `validated 1000 items in ${Math.round(elapsedMs)} ms`)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
