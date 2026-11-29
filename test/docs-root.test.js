import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const cli = fileURLToPath(new URL('../bin/tspec.js', import.meta.url))

function projectDir (t) {
  const dir = mkdtempSync(join(tmpdir(), 'tracer-docs-root-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function run (directory, args) {
  return spawnSync(process.execPath, [cli, ...args], { cwd: directory, encoding: 'utf8' })
}

test('init --docs-root scaffolds the content tree at the configured root', (t) => {
  const directory = projectDir(t)
  const result = run(directory, ['init', 'Demo', '--tools', 'none', '--docs-root', 'specs'])
  assert.equal(result.status, 0, result.stderr)

  // The content tree lands at the configured root, not at `docs/`.
  assert.equal(existsSync(join(directory, 'specs/modules/specs/pages/index.adoc')), true)
  assert.equal(existsSync(join(directory, 'docs')), false)

  // `tspec.yml` and the playbook carry the same value, so the skills, the CLI,
  // and Antora read one root rather than three.
  assert.match(readFileSync(join(directory, 'tspec.yml'), 'utf8'), /^docsRoot: specs$/m)
  assert.match(readFileSync(join(directory, 'antora-playbook.yml'), 'utf8'), /^\s+start_path: specs$/m)

  // Paths templated inside the scaffold point at the configured root.
  assert.match(readFileSync(join(directory, 'package.json'), 'utf8'), /validate -i specs /)
  assert.match(readFileSync(join(directory, 'traceability.yml'), 'utf8'), /page: specs\/modules\/specs\/pages\/guidance\/change\.adoc/)
  assert.match(readFileSync(join(directory, 'AGENTS.md'), 'utf8'), /specs\/modules\/specs\/partials\//)
})

test('init defaults the content root to docs', (t) => {
  const directory = projectDir(t)
  const result = run(directory, ['init', 'Demo', '--tools', 'none'])
  assert.equal(result.status, 0, result.stderr)
  assert.equal(existsSync(join(directory, 'docs/modules/specs/pages/index.adoc')), true)
  assert.match(readFileSync(join(directory, 'tspec.yml'), 'utf8'), /^docsRoot: docs$/m)
})

test('status resolves the content root from tspec.yml, and --docs overrides it', (t) => {
  const directory = projectDir(t)
  mkdirSync(join(directory, 'specs'), { recursive: true })
  mkdirSync(join(directory, 'other'), { recursive: true })
  writeFileSync(
    join(directory, 'traceability.yml'),
    'extends: minimal\nroles:\n  - change\nrelations:\n  change:\n    change:\n      refines:\n        reverse: refined_by\n'
  )
  writeFileSync(join(directory, 'tspec.yml'), 'docsRoot: specs\n')
  const change = (id, status) => `[#${id}, item, role=change, status=${status}, title="${id}"]\n--\nBody.\n--\n`
  writeFileSync(join(directory, 'specs/changes.adoc'), change('CHG-CONFIGURED', 'refined'))
  writeFileSync(join(directory, 'other/changes.adoc'), change('CHG-OTHER', 'accepted'))

  // No --docs: the configured root is used, so the change in specs/ is found.
  const configured = run(directory, ['status', 'CHG-CONFIGURED'])
  assert.equal(configured.status, 0, configured.stderr)
  assert.equal(configured.stdout.trim(), 'CHG-CONFIGURED status=refined actionable=true finished=false')

  // A change outside the configured root is invisible until --docs points there.
  assert.notEqual(run(directory, ['status', 'CHG-OTHER']).status, 0)
  const overridden = run(directory, ['status', 'CHG-OTHER', '--docs', 'other'])
  assert.equal(overridden.status, 0, overridden.stderr)
  assert.equal(overridden.stdout.trim(), 'CHG-OTHER status=accepted actionable=true finished=false')
})
