import assert from 'node:assert/strict'
import test from 'node:test'
import { checkConsistency } from '../scripts/release-check.js'

const projection = { 'v(?<v>+({0..9}).+({0..9})).x': '$<v>' }

function state (overrides = {}) {
  return {
    version: '0.1.1',
    branches: ['main', 'v0.1.x'],
    tags: ['v0.1.0', 'v0.1.1'],
    maintenanceBranch: 'v0.1.x',
    maintenanceDescriptor: { name: 'tracer-spec', version: projection },
    ...overrides,
  }
}

test('a consistent release passes', () => {
  assert.deepEqual(checkConsistency(state()), [])
})

test('a missing git tag is reported', () => {
  const findings = checkConsistency(state({ tags: [] }))
  assert.ok(findings.some((f) => f.includes('missing git tag v0.1.1')), findings.join('; '))
})

test('a missing maintenance branch is reported', () => {
  const findings = checkConsistency(state({ branches: ['main'] }))
  assert.ok(findings.some((f) => f.includes('missing maintenance branch v0.1.x')), findings.join('; '))
})

test('a branch descriptor that pins a literal version is reported', () => {
  const findings = checkConsistency(
    state({ maintenanceDescriptor: { name: 'tracer-spec', version: '0.1' } })
  )
  assert.ok(findings.some((f) => f.includes('pins docs/antora.yml version')), findings.join('; '))
})

test('an unversioned branch descriptor is reported', () => {
  const findings = checkConsistency(
    state({ maintenanceDescriptor: { name: 'tracer-spec', version: null } })
  )
  assert.ok(findings.some((f) => f.includes('pins docs/antora.yml version')), findings.join('; '))
})

test('an unreadable branch descriptor is reported', () => {
  const findings = checkConsistency(state({ maintenanceDescriptor: null }))
  assert.ok(findings.some((f) => f.includes('cannot read docs/antora.yml')), findings.join('; '))
})
