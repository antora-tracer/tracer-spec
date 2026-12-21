import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'

const cli = resolve(import.meta.dirname, '..', 'bin', 'tspec.js')

function config (delivered, lifecycle) {
  return `extends: minimal
roles:
  - change
  - design
relations:
  change:
    requirement:
      addresses:
        reverse: addressed_by
    design:
      records:
        reverse: recorded_by
  design:
    requirement:
      realizes:
        reverse: realized_by
  requirement:
    requirement:
      refines:
        reverse: refined_by
workflow:
  change:
${lifecycle ?? `    states: [proposed, refined, accepted, implemented, verified, closed, rejected]
    transitions:
      proposed: [refined, rejected]
      refined: [accepted, proposed]
      accepted: [implemented, rejected]
      implemented: [verified, accepted]
      verified: [closed, implemented]
      closed: []
      rejected: []`}
${delivered === undefined ? '' : `    delivered: [${delivered}]\n`}`
}

const items = `[#REQ-001, item, role=requirement, status=approved, title="Addressed by a closed change"]
--
The system SHALL respond.
--

[#REQ-002, item, role=requirement, status=approved, title="Addressed by an implemented change"]
--
The system SHALL respond.
--

[#REQ-003, item, role=requirement, status=approved, refines=REQ-001, title="Narrowed from a delivered requirement"]
--
The system SHALL respond.
--

[#REQ-004, item, role=requirement, status=approved, title="Claimed through a recorded design"]
--
The system SHALL respond.
--

[#REQ-005, item, role=requirement, status=approved, title="No delivering change claims it"]
--
The system SHALL respond.
--

[#REQ-006, item, role=requirement, status=draft, title="Not approved"]
--
The system SHALL respond.
--

[#CHG-001, item, role=change, status=closed, addresses=REQ-001, title="Closed change addressing REQ-001"]
--
Rationale:: Fixture.
--

[#CHG-002, item, role=change, status=implemented, addresses=REQ-002, title="Implemented change addressing REQ-002"]
--
Rationale:: Fixture.
--

[#CHG-003, item, role=change, status=closed, records=DSN-001, title="Closed change recording a design"]
--
Rationale:: Fixture.
--

[#DSN-001, item, role=design, status=proposed, realizes=REQ-004, title="Design realizing REQ-004"]
--
Approach:: Fixture.
--

[#REQ-007, item, role=requirement, status=approved, title="Only a rejected change reaches it"]
--
The system SHALL respond.
--

[#REQ-008, item, role=requirement, status=approved, refines=REQ-001, title="Inherited while an accepted change addresses it"]
--
The system SHALL respond.
--

[#CHG-004, item, role=change, status=rejected, addresses=REQ-007, title="Rejected change addressing REQ-007"]
--
Rationale:: Fixture.
--

[#CHG-005, item, role=change, status=accepted, addresses=REQ-008, title="Accepted change addressing REQ-008"]
--
Rationale:: Fixture.
--

[#REQ-009, item, role=requirement, status=draft, title="A draft parent a closed change addresses"]
--
The system SHALL respond.
--

[#REQ-010, item, role=requirement, status=approved, refines=REQ-009, title="Narrowed from a draft parent a closed change delivers"]
--
The system SHALL respond.
--

[#CHG-006, item, role=change, status=closed, addresses=REQ-009, title="Closed change addressing REQ-009"]
--
Rationale:: Fixture.
--
`

function project (t, delivered, { lifecycle, items: source } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'tracer-delivery-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  mkdirSync(join(directory, 'docs'), { recursive: true })
  writeFileSync(join(directory, 'traceability.yml'), config(delivered, lifecycle))
  writeFileSync(join(directory, 'docs/items.adoc'), source ?? items)
  return directory
}

/** A project whose graph is harvested from a playbook over a `specs` content source. */
function playbookProject (t) {
  const directory = mkdtempSync(join(tmpdir(), 'tracer-delivery-playbook-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  spawnSync('git', ['init', '-q'], { cwd: directory })
  writeFileSync(join(directory, 'traceability.yml'), config('closed'))
  writeFileSync(
    join(directory, 'antora-playbook.yml'),
    `site:
  title: Fixture
content:
  sources:
    - url: .
      start_path: specs
      branches: HEAD
ui:
  bundle:
    url: https://example.org/ui-bundle.zip
antora:
  extensions:
    - require: '@antora-tracer/core/antora-extension'
      config:
        configPath: traceability.yml
`,
  )
  mkdirSync(join(directory, 'specs/modules/specs/partials'), { recursive: true })
  writeFileSync(join(directory, 'specs/antora.yml'), 'name: fixture\nversion: ~\n')
  writeFileSync(join(directory, 'specs/modules/specs/partials/items.adoc'), items)
  spawnSync('git', ['add', '.'], { cwd: directory })
  spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'fixture'], {
    cwd: directory,
  })
  return directory
}

function delivery (directory, ...args) {
  return spawnSync(process.execPath, [cli, 'delivery', ...args], { cwd: directory, encoding: 'utf8' })
}

test('reports one verdict per approved requirement and lists the unclaimed ones', (t) => {
  const directory = project(t, 'closed')
  const result = delivery(directory)

  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout, 'requirements=8 delivered=2 inherited=2 in-progress=1 unclaimed=3\nREQ-005\nREQ-007\nREQ-010\n')
})

test('reports the verdict of one named requirement', (t) => {
  const directory = project(t, 'closed')

  for (const [id, expected] of [
    ['REQ-001', 'REQ-001 delivered'],
    ['REQ-002', 'REQ-002 in-progress'],
    ['REQ-003', 'REQ-003 inherited'],
    ['REQ-004', 'REQ-004 delivered'],
    ['REQ-005', 'REQ-005 unclaimed'],
    ['REQ-007', 'REQ-007 unclaimed'],
    ['REQ-008', 'REQ-008 inherited'],
    ['REQ-010', 'REQ-010 unclaimed'],
  ]) {
    const result = delivery(directory, id)
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stdout.trim(), expected)
  }
})

test('takes the delivering states from the project configuration', (t) => {
  const delivered = project(t, 'implemented, verified, closed')

  assert.equal(
    delivery(delivered).stdout,
    'requirements=8 delivered=3 inherited=2 in-progress=0 unclaimed=3\nREQ-005\nREQ-007\nREQ-010\n',
  )
})

test('fails closed when the configuration declares no delivering state', (t) => {
  const directory = project(t, undefined)
  const result = delivery(directory)

  assert.equal(result.status, 1)
  assert.match(result.stderr, /workflow\.change\.delivered/)
  assert.equal(result.stdout, '')
})

test('rejects an identifier that resolves to no approved requirement', (t) => {
  const directory = project(t, 'closed')

  for (const id of ['REQ-006', 'CHG-001', 'NOPE']) {
    const result = delivery(directory, id)
    assert.equal(result.status, 1, `${id} should exit nonzero`)
    assert.match(result.stderr, /resolves to no approved requirement/)
    assert.equal(result.stdout, '')
  }
})

test('states the command in the CLI reference page', () => {
  const page = readFileSync(new URL('../docs/modules/specs/pages/reference/cli.adoc', import.meta.url), 'utf8')

  for (const expected of [
    'tspec delivery [requirementId] [options]',
    '`-c, --config <path>`',
    '`--playbook <path>`',
    '`--docs <path>`',
    'requirements=<approved> delivered=<claimed> inherited=<covered by a broader requirement> in-progress=<reached by a change that has not delivered> unclaimed=<neither>',
    'REQ-NNN <delivered|inherited|in-progress|unclaimed>',
  ]) {
    assert.ok(page.includes(expected), `the CLI reference page does not state ${expected}`)
  }
})

test('declares the delivering states in the scaffold template', () => {
  const template = readFileSync(new URL('../templates/traceability.yml', import.meta.url), 'utf8')

  assert.match(template, /^\s+delivered: \[implemented, verified, closed\]$/m)
})

test('reports the same verdicts from a playbook and from one AsciiDoc directory', (t) => {
  const directory = playbookProject(t)

  const harvested = delivery(directory)
  const walked = delivery(directory, '--docs', 'specs')

  assert.equal(harvested.status, 0, harvested.stderr)
  assert.equal(harvested.stdout, walked.stdout)
  assert.equal(harvested.stdout, 'requirements=8 delivered=2 inherited=2 in-progress=1 unclaimed=3\nREQ-005\nREQ-007\nREQ-010\n')
})

test('reads the abandoned state from the declared transitions rather than a name', (t) => {
  const directory = project(t, 'closed', {
    lifecycle: `    states: [proposed, accepted, closed, dropped]
    transitions:
      proposed: [accepted]
      accepted: [closed, dropped]
      closed: []
      dropped: []`,
    items: `[#REQ-001, item, role=requirement, status=approved, title="Only a dropped change reaches it"]
--
The system SHALL respond.
--

[#REQ-002, item, role=requirement, status=approved, title="An accepted change is building it"]
--
The system SHALL respond.
--

[#CHG-001, item, role=change, status=dropped, addresses=REQ-001, title="Dropped change addressing REQ-001"]
--
Rationale:: Fixture.
--

[#CHG-002, item, role=change, status=accepted, addresses=REQ-002, title="Accepted change addressing REQ-002"]
--
Rationale:: Fixture.
--
`,
  })
  const result = delivery(directory)

  assert.equal(result.status, 0, result.stderr)
  assert.equal(
    result.stdout,
    'requirements=2 delivered=0 inherited=0 in-progress=1 unclaimed=1\nREQ-001\n',
  )
})
