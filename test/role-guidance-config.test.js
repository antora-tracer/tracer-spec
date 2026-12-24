import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { load as yamlLoad } from 'js-yaml'

const root = fileURLToPath(new URL('..', import.meta.url))
const tracer = fileURLToPath(
  new URL('../node_modules/@antora-tracer/core/lib/src/cli.js', import.meta.url),
)
const configuration = yamlLoad(
  readFileSync(new URL('../traceability.yml', import.meta.url), 'utf8'),
)

/**
 * The report the shipped write-item procedure names as the source of a role's
 * `idPrefix` and `metadata.initialStatus`. One spawn per role, cached: both
 * assertions below read the same report.
 */
const reports = new Map()

function roleReport (role) {
  if (!reports.has(role)) {
    const run = spawnSync(
      process.execPath,
      [tracer, 'role-guidance', role, '--config', 'traceability.yml', '--json'],
      { cwd: root, encoding: 'utf8' },
    )
    assert.equal(
      run.status,
      0,
      `role-guidance ${role} exited ${run.status}: ${run.stderr}`,
    )
    reports.set(role, JSON.parse(run.stdout))
  }
  return reports.get(role)
}

const declared = [...new Set([
  ...(configuration.roles ?? []),
  ...Object.keys(configuration.roleGuidance ?? {}),
  ...Object.keys(configuration.roleMetadata ?? {}),
])]

test('a declared role resolves an identifier prefix, and the declared one when the project declares it', () => {
  for (const role of declared) {
    const reported = roleReport(role).idPrefix
    assert.ok(reported, `role '${role}' reports no identifier prefix`)
    const configured = configuration.roleGuidance?.[role]?.idPrefix
    if (configured) {
      assert.equal(
        reported,
        configured,
        `role '${role}' reports a prefix the configuration does not declare`,
      )
    }
  }
})

test('a role reports the initial status the configuration declares, and none where it declares none', () => {
  for (const role of declared) {
    assert.equal(
      roleReport(role).metadata?.initialStatus,
      configuration.roleMetadata?.[role]?.initialStatus,
      `role '${role}' reports an initial status the configuration does not declare`,
    )
  }
})
