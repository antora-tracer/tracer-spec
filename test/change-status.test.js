import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const cli = fileURLToPath(new URL('../bin/tspec.js', import.meta.url))
const config = `extends: minimal
roles:
  - change
relations:
  change:
    change:
      refines:
        reverse: refined_by
`

function project (t, items, configText = config) {
  const directory = mkdtempSync(join(tmpdir(), 'tracer-status-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  mkdirSync(join(directory, 'docs'), { recursive: true })
  writeFileSync(join(directory, 'traceability.yml'), configText)
  writeFileSync(join(directory, 'docs/changes.adoc'), items)
  return directory
}

function change (id, status, body = '') {
  return `[#${id}, item, role=change, status=${status}, title="${id}"]\n--\n${body}\n--\n`
}

function run (directory, id) {
  return spawnSync(process.execPath, [cli, 'status', id], { cwd: directory, encoding: 'utf8' })
}

test('reports lifecycle status and leaf readiness flags', (t) => {
  const directory = project(t, [
    change('CHG-REFINED', 'refined'),
    change('CHG-ACCEPTED', 'accepted'),
    change('CHG-PROPOSED', 'proposed'),
    change('CHG-IMPLEMENTED', 'implemented'),
    change('CHG-VERIFIED', 'verified'),
    change('CHG-CLOSED', 'closed')
  ].join('\n'))

  for (const [id, expected] of [
    ['CHG-REFINED', 'CHG-REFINED status=refined actionable=true finished=false'],
    ['CHG-ACCEPTED', 'CHG-ACCEPTED status=accepted actionable=true finished=false'],
    ['CHG-PROPOSED', 'CHG-PROPOSED status=proposed actionable=false finished=false'],
    ['CHG-IMPLEMENTED', 'CHG-IMPLEMENTED status=implemented actionable=false finished=false'],
    ['CHG-VERIFIED', 'CHG-VERIFIED status=verified actionable=false finished=false'],
    ['CHG-CLOSED', 'CHG-CLOSED status=closed actionable=false finished=true']
  ]) {
    const result = run(directory, id)
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stdout.trim(), expected)
  }
})

test('reports a parent actionable only when every descendant is actionable', (t) => {
  const directory = project(t, [
    change('CHG-PARENT', 'proposed'),
    change('CHG-READY', 'refined', 'refines:CHG-PARENT[]'),
    change('CHG-ACCEPTED', 'accepted', 'refines:CHG-PARENT[]'),
    change('CHG-BLOCKED-PARENT', 'proposed'),
    change('CHG-BLOCKED', 'proposed', 'refines:CHG-BLOCKED-PARENT[]'),
    change('CHG-NESTED-PARENT', 'proposed'),
    change('CHG-MIDDLE', 'accepted', 'refines:CHG-NESTED-PARENT[]'),
    change('CHG-LEAF', 'refined', 'refines:CHG-MIDDLE[]'),
    change('CHG-REJECTED-PARENT', 'rejected'),
    change('CHG-REJECTED-CHILD', 'refined', 'refines:CHG-REJECTED-PARENT[]')
  ].join('\n'))

  assert.equal(run(directory, 'CHG-PARENT').stdout.trim(), 'CHG-PARENT status=proposed actionable=true finished=false')
  assert.equal(run(directory, 'CHG-BLOCKED-PARENT').stdout.trim(), 'CHG-BLOCKED-PARENT status=proposed actionable=false finished=false')
  assert.equal(run(directory, 'CHG-NESTED-PARENT').stdout.trim(), 'CHG-NESTED-PARENT status=proposed actionable=true finished=false')
  assert.equal(run(directory, 'CHG-REJECTED-PARENT').stdout.trim(), 'CHG-REJECTED-PARENT status=rejected actionable=false finished=false')
})

test('rejects parent status when a descendant ID is duplicated', (t) => {
  const directory = project(t, `${change('CHG-PARENT', 'proposed')}\n${change('CHG-CHILD', 'refined', 'refines:CHG-PARENT[]')}`)
  writeFileSync(join(directory, 'docs/duplicate.adoc'), change('CHG-CHILD', 'proposed', 'refines:CHG-PARENT[]'))
  const result = run(directory, 'CHG-PARENT')

  assert.notEqual(result.status, 0)
  assert.equal(result.stdout, '')
  assert.match(result.stderr, /duplicate.*CHG-CHILD/i)
})

test('rejects same-file duplicate descendants skipped by parsing', (t) => {
  const directory = project(t, [
    change('CHG-PARENT', 'proposed'),
    change('CHG-CHILD', 'refined'),
    change('CHG-CHILD', 'accepted', 'refines:CHG-PARENT[]')
  ].join('\n'))
  const result = run(directory, 'CHG-PARENT')

  assert.notEqual(result.status, 0)
  assert.equal(result.stdout, '')
  assert.match(result.stderr, /duplicate.*CHG-CHILD/i)
})

test('rejects duplicate change IDs instead of reporting the first item', (t) => {
  const directory = project(t, change('CHG-DUP', 'refined'))
  writeFileSync(join(directory, 'docs/duplicate.adoc'), change('CHG-DUP', 'accepted'))
  const result = run(directory, 'CHG-DUP')

  assert.notEqual(result.status, 0)
  assert.equal(result.stdout, '')
  assert.match(result.stderr, /duplicate.*CHG-DUP/i)
})
test('rejects duplicate IDs defined twice in one document', (t) => {
  const directory = project(t, `${change('CHG-DUP', 'refined')}\n${change('CHG-DUP', 'accepted')}`)
  const result = run(directory, 'CHG-DUP')

  assert.notEqual(result.status, 0)
  assert.equal(result.stdout, '')
  assert.match(result.stderr, /duplicate.*CHG-DUP/i)
})


test('rejects missing and non-change IDs without a status record', (t) => {
  const directory = project(t, `${change('CHG-ONE', 'refined')}\n[#REQ-ONE, item, role=requirement, status=draft]\n--\nRequirement.\n--\n`)

  for (const id of ['CHG-MISSING', 'REQ-ONE']) {
    const result = run(directory, id)
    assert.notEqual(result.status, 0)
    assert.equal(result.stdout, '')
    assert.notEqual(result.stderr, '')
    assert.match(result.stderr, /change|item|found/i)
  }
})

test('rejects a refinement cycle unrelated to the requested change', (t) => {
  const directory = project(t, [
    change('CHG-REQUESTED', 'refined'),
    change('CHG-CYCLE-A', 'proposed', 'refines:CHG-CYCLE-B[]'),
    change('CHG-CYCLE-B', 'proposed', 'refines:CHG-CYCLE-A[]')
  ].join('\n'))
  const result = run(directory, 'CHG-REQUESTED')

  assert.notEqual(result.status, 0)
  assert.equal(result.stdout, '')
  assert.match(result.stderr, /cycle/i)
})

test('rejects cyclic refinement without changing graph or task files', (t) => {
  const directory = project(t, [
    change('CHG-CYCLE-A', 'closed', 'refines:CHG-CYCLE-B[]'),
    change('CHG-CYCLE-B', 'proposed', 'refines:CHG-CYCLE-A[]')
  ].join('\n'))
  const tasksDirectory = join(directory, 'tspec/CHG-CYCLE-A')
  mkdirSync(tasksDirectory, { recursive: true })
  const taskPath = join(tasksDirectory, 'tasks.md')
  writeFileSync(taskPath, '- [ ] Keep this task unchanged\n')
  const source = readFileSync(join(directory, 'docs/changes.adoc'), 'utf8')
  const config = readFileSync(join(directory, 'traceability.yml'), 'utf8')
  const tasks = readFileSync(taskPath, 'utf8')
  const result = run(directory, 'CHG-CYCLE-A')

  assert.notEqual(result.status, 0)
  assert.equal(result.stdout, '')
  assert.match(result.stderr, /cycle/i)
  assert.equal(readFileSync(join(directory, 'docs/changes.adoc'), 'utf8'), source)
  assert.equal(readFileSync(join(directory, 'traceability.yml'), 'utf8'), config)
  assert.equal(readFileSync(taskPath, 'utf8'), tasks)
})
test('resolves config and docs independently from the caller directory', (t) => {
  const directory = project(t, change('CHG-ABSOLUTE', 'refined'))
  const caller = mkdtempSync(join(tmpdir(), 'tracer-caller-'))
  t.after(() => rmSync(caller, { recursive: true, force: true }))
  const relativeProject = relative(caller, directory)
  mkdirSync(join(caller, 'docs'), { recursive: true })
  writeFileSync(join(caller, 'docs/changes.adoc'), change('CHG-CWD-DOCS', 'accepted'))

  const configOnly = spawnSync(process.execPath, [cli, 'status', 'CHG-CWD-DOCS', '-c', join(relativeProject, 'traceability.yml')], {
    cwd: caller,
    encoding: 'utf8'
  })
  assert.equal(configOnly.status, 0, configOnly.stderr)
  assert.equal(configOnly.stdout.trim(), 'CHG-CWD-DOCS status=accepted actionable=true finished=false')

  writeFileSync(join(caller, 'traceability.yml'), config)
  mkdirSync(join(caller, 'alternate-docs'), { recursive: true })
  writeFileSync(join(caller, 'alternate-docs/changes.adoc'), change('CHG-ALT-DOCS', 'closed'))
  const docsOnly = spawnSync(process.execPath, [cli, 'status', 'CHG-ALT-DOCS', '--docs', 'alternate-docs'], {
    cwd: caller,
    encoding: 'utf8'
  })
  assert.equal(docsOnly.status, 0, docsOnly.stderr)
  assert.equal(docsOnly.stdout.trim(), 'CHG-ALT-DOCS status=closed actionable=false finished=true')

  const both = spawnSync(process.execPath, [cli, 'status', 'CHG-ABSOLUTE', '--config', join(relativeProject, 'traceability.yml'), '--docs', join(relativeProject, 'docs')], {
    cwd: caller,
    encoding: 'utf8'
  })
  assert.equal(both.status, 0, both.stderr)
  assert.equal(both.stdout.trim(), 'CHG-ABSOLUTE status=refined actionable=true finished=false')
})

test('rejects unreadable explicit status paths without a status line', (t) => {
  const directory = project(t, change('CHG-ONE', 'refined'))
  const missingConfig = spawnSync(process.execPath, [cli, 'status', 'CHG-ONE', '-c', 'missing.yml'], {
    cwd: directory,
    encoding: 'utf8'
  })
  const missingDocs = spawnSync(process.execPath, [cli, 'status', 'CHG-ONE', '--docs', 'missing-docs'], {
    cwd: directory,
    encoding: 'utf8'
  })

  for (const result of [missingConfig, missingDocs]) {
    assert.notEqual(result.status, 0)
    assert.equal(result.stdout, '')
    assert.notEqual(result.stderr, '')
  }
})

test('check reports a requirement the tasks do not name and an identifier they invent', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'tracer-check-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  mkdirSync(join(directory, 'docs'), { recursive: true })
  writeFileSync(join(directory, 'traceability.yml'), `extends: minimal
roles:
  - change
  - design
relations:
  change:
    design:
      records:
        reverse: recorded_by
  design:
    requirement:
      realizes:
        reverse: realized_by
`)
  writeFileSync(join(directory, 'docs/changes.adoc'), [
    change('CHG-Y', 'refined').replace('--\n', '--\nrecords:DSN-Y[]\n'),
    '[#DSN-Y, item, role=design, status=accepted, realizes=REQ-1, title="Design"]\n--\nApproach:: It works.\n--\n',
    '[#REQ-1, item, role=requirement, status=approved, title="REQ-1"]\n--\nThe system SHALL respond.\n--\n'
  ].join('\n'))
  mkdirSync(join(directory, 'tspec/CHG-Y'), { recursive: true })

  writeFileSync(join(directory, 'tspec/CHG-Y/tasks.md'), '# Tasks\n\n- [ ] REQ-1: build it.\n')
  const ok = spawnSync(process.execPath, [cli, 'check', 'CHG-Y'], { cwd: directory, encoding: 'utf8' })
  assert.equal(ok.status, 0, ok.stderr)
  assert.match(ok.stdout, /check=ok design=DSN-Y/)

  // A requirement the design realizes that no task plans.
  writeFileSync(join(directory, 'tspec/CHG-Y/tasks.md'), '# Tasks\n\n- [ ] Build it.\n')
  const unplanned = spawnSync(process.execPath, [cli, 'check', 'CHG-Y'], { cwd: directory, encoding: 'utf8' })
  assert.equal(unplanned.status, 1)
  assert.match(unplanned.stderr, /realizes REQ-1, which no task/)

  // An identifier a task names that the graph does not hold.
  writeFileSync(join(directory, 'tspec/CHG-Y/tasks.md'), '# Tasks\n\n- [ ] REQ-1: build it.\n- [ ] REQ-999: impossible.\n')
  const unknown = spawnSync(process.execPath, [cli, 'check', 'CHG-Y'], { cwd: directory, encoding: 'utf8' })
  assert.equal(unknown.status, 1)
  assert.match(unknown.stderr, /names REQ-999 .*which the graph does not hold/)
})

test('check reports a change whose tasks have no recorded design', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'tracer-check-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  mkdirSync(join(directory, 'docs'), { recursive: true })
  writeFileSync(join(directory, 'traceability.yml'), `extends: minimal
roles:
  - change
  - design
relations:
  change:
    design:
      records:
        reverse: recorded_by
`)
  mkdirSync(join(directory, 'tspec/CHG-X'), { recursive: true })
  writeFileSync(join(directory, 'tspec/CHG-X/tasks.md'), '# Tasks\n')
  writeFileSync(join(directory, 'docs/changes.adoc'), change('CHG-X', 'refined'))

  const missing = spawnSync(process.execPath, [cli, 'check', 'CHG-X'], { cwd: directory, encoding: 'utf8' })
  assert.equal(missing.status, 1)
  assert.match(missing.stderr, /records no design item/)
  // REQ-300 asks the report to name the change. The identifier also appears in
  // the checklist path the message quotes, so the assertion reads the message's
  // opening rather than the identifier anywhere in the output.
  assert.match(missing.stderr, /Error: CHG-X has /)

  // The change records its design through the authorable `records` direction;
  // `recorded_by` on the design is the derived name and is not authorable.
  writeFileSync(join(directory, 'docs/changes.adoc'), `${change('CHG-X', 'refined').replace('--\n', '--\nrecords:DSN-X[]\n')}
[#DSN-X, item, role=design, status=accepted, title="Design"]
--
Approach:: It works.
--
`)
  const satisfied = spawnSync(process.execPath, [cli, 'check', 'CHG-X'], { cwd: directory, encoding: 'utf8' })
  assert.equal(satisfied.status, 0, satisfied.stderr)
  assert.match(satisfied.stdout, /check=ok design=DSN-X/)
})

test('check skips a change with no task checklist', (t) => {
  const directory = project(t, change('CHG-Y', 'refined'))
  const result = spawnSync(process.execPath, [cli, 'check', 'CHG-Y'], { cwd: directory, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /check=skipped/)
})

test('coverage counts current requirements a test verifies, not superseded ones', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'tracer-coverage-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  mkdirSync(join(directory, 'docs'), { recursive: true })
  writeFileSync(join(directory, 'traceability.yml'), 'extends: minimal\n')
  writeFileSync(join(directory, 'docs/items.adoc'), [
    '[#REQ-A, item, role=requirement, level=software, status=approved, title="Covered"]',
    '--', 'The system SHALL do A.', '--',
    '[#REQ-B, item, role=requirement, level=software, status=approved, title="Uncovered"]',
    '--', 'The system SHALL do B.', '--',
    // Superseded requirements are excluded from the total.
    '[#REQ-C, item, role=requirement, level=software, status=approved, title="Replaced"]',
    '--', 'The system SHALL do C.', '--',
    '[#REQ-D, item, role=requirement, level=software, status=approved, title="Replacement"]',
    '--', 'The system SHALL do C, revised.', 'supersedes:REQ-C[]', '--',
    // A test declares the relation; the graph stores the requirement as source.
    '[#TST-A, item, role=test, title="Verifies A"]',
    '--', 'Test method:: Check A.', 'verifies:REQ-A[]', '--',
    ''
  ].join('\n'))

  const result = spawnSync(process.execPath, [cli, 'coverage', '--list'], { cwd: directory, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  // REQ-A covered, REQ-B uncovered, REQ-C superseded (excluded), REQ-D current+uncovered.
  assert.match(result.stdout, /requirements=3 covered=1 uncovered=2 coverage=33\.3%/)
  assert.match(result.stdout, /REQ-B/)
  assert.doesNotMatch(result.stdout, /REQ-C\n/)
})

test('coverage counts a superseded requirement a test verifies apart from a current one', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'tracer-coverage-superseded-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  mkdirSync(join(directory, 'docs'), { recursive: true })
  writeFileSync(join(directory, 'traceability.yml'), 'extends: minimal\n')
  writeFileSync(join(directory, 'docs/items.adoc'), [
    '[#REQ-A, item, role=requirement, level=software, status=approved, title="Covered"]',
    '--', 'The system SHALL do A.', '--',
    '[#REQ-C, item, role=requirement, level=software, status=approved, title="Replaced"]',
    '--', 'The system SHALL do C.', '--',
    '[#REQ-D, item, role=requirement, level=software, status=approved, title="Replacement"]',
    '--', 'The system SHALL do C, revised.', 'supersedes:REQ-C[]', '--',
    // The superseded requirement carries a verifying test, so a lookup that
    // reached it for the covered figure alone counts two where one is expected.
    // The total stays 2 either way, which is why the earlier case cannot show it.
    '[#TST-A, item, role=test, title="Verifies A"]',
    '--', 'Test method:: Check A.', 'verifies:REQ-A[]', '--',
    '[#TST-C, item, role=test, title="Verifies C"]',
    '--', 'Test method:: Check C.', 'verifies:REQ-C[]', '--',
    ''
  ].join('\n'))

  const result = spawnSync(process.execPath, [cli, 'coverage'], { cwd: directory, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  // REQ-A current and covered, REQ-D current and uncovered, REQ-C superseded.
  assert.match(result.stdout, /requirements=2 covered=1 uncovered=1 coverage=50\.0%/)
})

test('check --all reports a status outside the declared workflow states', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'tracer-rules-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  mkdirSync(join(directory, 'docs'), { recursive: true })
  writeFileSync(join(directory, 'traceability.yml'), `extends: minimal
roles: [change]
workflow:
  change:
    states: [proposed, accepted, closed]
    transitions:
      proposed: [accepted]
      accepted: [closed]
      closed: []
`)
  writeFileSync(join(directory, 'docs/items.adoc'), change('CHG-001', 'no_such_status'))

  const result = spawnSync(process.execPath, [cli, 'check', '--all'], { cwd: directory, encoding: 'utf8' })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /CHG-001 .*not a declared state.*\[status-state\]/)
})

test('check --all reports a change past acceptance that addresses no requirement', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'tracer-rules-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  mkdirSync(join(directory, 'docs'), { recursive: true })
  writeFileSync(join(directory, 'traceability.yml'), `extends: minimal
roles: [change]
workflow:
  change:
    states: [proposed, refined, accepted, verified, closed]
    transitions:
      proposed: [refined]
      refined: [accepted]
      accepted: [verified]
      verified: [closed]
      closed: []
validation:
  change:
    accepted:
      requiresRoles: [requirement]
`)
  // `verified` is reachable from `accepted`, so the rule still binds it.
  writeFileSync(join(directory, 'docs/items.adoc'), change('CHG-002', 'verified'))

  const result = spawnSync(process.execPath, [cli, 'check', '--all'], { cwd: directory, encoding: 'utf8' })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /CHG-002 .*requires an addressed requirement.*\[accepted-requires-role\]/)
})

test('check --all passes a graph with no rule violations', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'tracer-rules-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  mkdirSync(join(directory, 'docs'), { recursive: true })
  writeFileSync(join(directory, 'traceability.yml'), `extends: minimal
roles: [change]
workflow:
  change:
    states: [proposed, accepted, closed]
    transitions:
      proposed: [accepted]
      accepted: [closed]
      closed: []
validation:
  change:
    accepted:
      requiresRoles: [requirement]
`)
  // Proposed is not bound by the acceptance rule and is a declared state.
  writeFileSync(join(directory, 'docs/items.adoc'), change('CHG-003', 'proposed'))

  const result = spawnSync(process.execPath, [cli, 'check', '--all'], { cwd: directory, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /graph rules=ok/)
})

test('check with neither a change id nor --all fails with a usage error', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'tracer-rules-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  mkdirSync(join(directory, 'docs'), { recursive: true })
  writeFileSync(join(directory, 'traceability.yml'), 'extends: minimal\nroles: [change]\n')

  const result = spawnSync(process.execPath, [cli, 'check'], { cwd: directory, encoding: 'utf8' })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /pass a change id or --all/)
})

test('check --all honours the roles named by requiresRoles, not a fixed role', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'tracer-rules-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  mkdirSync(join(directory, 'docs'), { recursive: true })
  writeFileSync(join(directory, 'traceability.yml'), `extends: minimal
roles: [change, architecture]
relations:
  change:
    architecture:
      addresses:
        reverse: addressed_by
workflow:
  change:
    states: [proposed, accepted, closed]
    transitions:
      proposed: [accepted]
      accepted: [closed]
      closed: []
validation:
  change:
    accepted:
      requiresRoles: [architecture]
`)
  // Addresses an architecture item, which is what this config requires.
  writeFileSync(join(directory, 'docs/items.adoc'), [
    change('CHG-001', 'accepted', 'addresses:ARC-001[]'),
    '[#ARC-001, item, role=architecture, status=accepted, title="Element"]',
    '--', 'Summary:: An element.', '--',
    ''
  ].join('\n'))

  const result = spawnSync(process.execPath, [cli, 'check', '--all'], { cwd: directory, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /graph rules=ok/)
})

test('check --all reports an item with a declared-state role but no status', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'tracer-rules-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  mkdirSync(join(directory, 'docs'), { recursive: true })
  writeFileSync(join(directory, 'traceability.yml'), `extends: minimal
roles: [change]
workflow:
  change:
    states: [proposed, accepted, closed]
    transitions:
      proposed: [accepted]
      accepted: [closed]
      closed: []
`)
  writeFileSync(join(directory, 'docs/items.adoc'),
    '[#CHG-004, item, role=change, title="No status"]\n--\nRationale:: x\nOutcome:: y\nOut-of-scope:: z\n--\n')

  const result = spawnSync(process.execPath, [cli, 'check', '--all'], { cwd: directory, encoding: 'utf8' })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /CHG-004 .*carries no status.*\[status-state\]/)
})

// ---------------------------------------------------------------------------
// Graph source selection (CHG-027)
// ---------------------------------------------------------------------------

function playbookProject (t, { commit = true, items } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'tracer-playbook-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  mkdirSync(join(directory, 'docs/modules/specs/pages'), { recursive: true })
  writeFileSync(join(directory, 'traceability.yml'), config)
  writeFileSync(join(directory, 'docs/antora.yml'), 'name: proj\nversion: ~\nnav: []\n')
  writeFileSync(
    join(directory, 'docs/modules/specs/pages/changes.adoc'),
    items ?? [change('CHG-PLAYBOOK', 'refined'), change('CHG-LOCAL-ONLY', 'closed')].join('\n')
  )
  writeFileSync(join(directory, 'antora-playbook.yml'), `site:
  title: Proj
  start_page: proj:specs:changes.adoc
content:
  sources:
    - url: .
      start_path: docs
      branches: HEAD
antora:
  extensions:
    - require: '@antora-tracer/core/antora-extension'
      config:
        configPath: traceability.yml
ui:
  bundle:
    url: ./unused-ui-bundle.zip
output:
  dir: ./build/site
`)
  spawnSync('git', ['init', '-q', '.'], { cwd: directory })
  if (commit) {
    spawnSync('git', ['add', '-A'], { cwd: directory })
    spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init'], { cwd: directory })
  }
  return directory
}

test('status reads the playbook by default and --docs overrides it', (t) => {
  const directory = playbookProject(t)
  // The playbook is the default source: an item only it can see is found.
  const viaPlaybook = run(directory, 'CHG-PLAYBOOK')
  assert.equal(viaPlaybook.status, 0, viaPlaybook.stderr)
  assert.match(viaPlaybook.stdout, /CHG-PLAYBOOK status=refined/)

  // --docs reads the one directory instead, bypassing the playbook.
  const viaDocs = spawnSync(process.execPath, [cli, 'status', 'CHG-PLAYBOOK', '--docs', 'docs'], {
    cwd: directory,
    encoding: 'utf8'
  })
  assert.equal(viaDocs.status, 0, viaDocs.stderr)
  assert.match(viaDocs.stdout, /CHG-PLAYBOOK status=refined/)
})

test('a project with no playbook falls back to the local walk', (t) => {
  const directory = project(t, change('CHG-LOCAL', 'refined'))
  const result = run(directory, 'CHG-LOCAL')
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /CHG-LOCAL status=refined/)
})

test('a commit-less content source is rejected before harvesting', (t) => {
  // Antora 3.2 reads a local source's working tree even with no commit, so the
  // "matches a commit" guarantee is asserted by the workflow, not borrowed from
  // Antora. A repo with no commit must fail rather than report a working-tree graph.
  const directory = playbookProject(t, { commit: false })
  const result = run(directory, 'CHG-PLAYBOOK')
  assert.notEqual(result.status, 0)
  assert.equal(result.stdout, '')
  assert.match(result.stderr, /no commit at HEAD/i)
})

test('a committed but item-less source fails instead of reporting a pass', (t) => {
  const directory = playbookProject(t, { commit: true, items: '' })
  const result = run(directory, 'CHG-PLAYBOOK')
  assert.notEqual(result.status, 0)
  assert.equal(result.stdout, '')
  assert.match(result.stderr, /harvested no items/i)
})

test('coverage uses the playbook by default', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'tracer-cov-playbook-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  mkdirSync(join(directory, 'docs/modules/specs/pages'), { recursive: true })
  writeFileSync(join(directory, 'traceability.yml'), 'extends: minimal\n')
  writeFileSync(join(directory, 'docs/antora.yml'), 'name: proj\nversion: ~\nnav: []\n')
  writeFileSync(join(directory, 'docs/modules/specs/pages/items.adoc'), [
    '[#REQ-A, item, role=requirement, level=software, status=approved, title="Covered"]',
    '--', 'The system SHALL do A.', '--',
    '[#TST-A, item, role=test, title="Verifies A"]',
    '--', 'Test method:: Check A.', 'verifies:REQ-A[]', '--'
  ].join('\n'))
  writeFileSync(join(directory, 'antora-playbook.yml'), `site:
  title: Proj
  start_page: proj:specs:items.adoc
content:
  sources:
    - url: .
      start_path: docs
      branches: HEAD
antora:
  extensions:
    - require: '@antora-tracer/core/antora-extension'
      config:
        configPath: traceability.yml
ui:
  bundle:
    url: ./unused-ui-bundle.zip
output:
  dir: ./build/site
`)
  spawnSync('git', ['init', '-q', '.'], { cwd: directory })
  spawnSync('git', ['add', '-A'], { cwd: directory })
  spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init'], { cwd: directory })

  const result = spawnSync(process.execPath, [cli, 'coverage'], { cwd: directory, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /requirements=1 covered=1 uncovered=0 coverage=100\.0%/)
})

test('the playbook holds same-ID items from two components that the local walk rejects', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'tracer-multi-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  writeFileSync(join(directory, 'traceability.yml'), config)
  for (const [name, status] of [['alpha', 'refined'], ['beta', 'closed']]) {
    mkdirSync(join(directory, name, 'modules/specs/pages'), { recursive: true })
    writeFileSync(join(directory, name, 'antora.yml'), `name: ${name}\nversion: ~\nnav: []\n`)
    writeFileSync(join(directory, name, 'modules/specs/pages/changes.adoc'), change('CHG-SHARED', status))
  }
  writeFileSync(join(directory, 'antora-playbook.yml'), `site:
  title: Multi
  start_page: alpha:specs:changes.adoc
content:
  sources:
    - url: .
      start_path: alpha
      branches: HEAD
    - url: .
      start_path: beta
      branches: HEAD
antora:
  extensions:
    - require: '@antora-tracer/core/antora-extension'
      config:
        configPath: traceability.yml
ui:
  bundle:
    url: ./unused-ui-bundle.zip
output:
  dir: ./build/site
`)
  spawnSync('git', ['init', '-q', '.'], { cwd: directory })
  spawnSync('git', ['add', '-A'], { cwd: directory })
  spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init'], { cwd: directory })

  // The playbook scopes identity by component, so both items are present and a
  // bare-ID lookup is ambiguous rather than silently resolving to one of them.
  const scoped = run(directory, 'CHG-SHARED')
  assert.notEqual(scoped.status, 0)
  assert.equal(scoped.stdout, '')
  assert.match(scoped.stderr, /ambiguous across components: alpha, beta/)

  // The single-directory walk holds only its own component's item.
  const local = spawnSync(process.execPath, [cli, 'status', 'CHG-SHARED', '--docs', 'alpha'], {
    cwd: directory,
    encoding: 'utf8'
  })
  assert.equal(local.status, 0, local.stderr)
  assert.match(local.stdout, /CHG-SHARED status=refined/)
})

// ---------------------------------------------------------------------------
// Configuration and prose drift
// ---------------------------------------------------------------------------

// The relations a relation table documents: every row a project keeps for the
// `minimal` preset's declarations plus its own `refines`, and the header the
// rule reads them under.
const presetRelationRows = [
  '| `depends_on:REQ-NNN[]` / `is_prerequisite_of` | Prerequisite. | requirement | — | —',
  '| `supersedes:REQ-OLD[]` / `superseded_by` | Replacement. | requirement | — | —',
  '| `verifies:REQ-NNN[]` / `verified_by` | Evidence. | test | — | —',
  '| `covers:REQ-NNN[]` / `covered_by` | Exercise. | test | — | —',
  '| `refines:REQ-NNN[]` / `refined_by` | Narrower obligation. | requirement | — | —'
]

const relationsConfig = `extends: minimal
roles: [change]
relations:
  change:
    change:
      refines:
        reverse: refined_by
  requirement:
    requirement:
      refines:
        reverse: refined_by
`

function proseProject (t, { config = relationsConfig, rows = presetRelationRows, pages = {} } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'tracer-prose-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  mkdirSync(join(directory, 'docs'), { recursive: true })
  writeFileSync(join(directory, 'traceability.yml'), config)
  writeFileSync(join(directory, 'docs/items.adoc'), change('CHG-004', 'proposed'))
  if (rows) {
    const reference = join(directory, 'docs/modules/specs/pages/reference/roles.adoc')
    mkdirSync(dirname(reference), { recursive: true })
    writeFileSync(reference, `= Roles\n\n|===\n| Macro | Asserts | Authored at | Coverage | On supersession\n\n${rows.join('\n')}\n|===\n`)
  }
  for (const [page, content] of Object.entries(pages)) {
    const target = join(directory, page)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, content)
  }
  return directory
}

test('check --all reports a row no declared relation matches and a declaration no row documents', (t) => {
  const directory = proseProject(t, {
    rows: [...presetRelationRows, '| `bogus_relation:REQ-NNN[]` / `bogus_reverse` | Documented nowhere. | change | — | —']
  })

  const result = checkAll(directory)
  assert.equal(result.status, 1)
  // Declared by the config, absent from the page.
  assert.match(result.stderr, /relation 'refines' from 'change' to 'change' .*does not document it.*\[relations-documented\]/)
  // Present on the page, declared by nothing.
  assert.match(result.stderr, /relation 'bogus_relation' from 'change' to 'requirement' .*declares no such relation.*\[relations-documented\]/)
  assert.match(result.stderr, /graph rules=2 violation\(s\)/)
})

test('check --all reports a relation the page documents for only one of its two role pairs', (t) => {
  // `refines` is declared for `requirement` → `requirement` and for
  // `change` → `change`, and the single row carries only the first pair.
  const directory = proseProject(t)

  const result = checkAll(directory)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /relation 'refines' from 'change' to 'change' .*does not document it.*\[relations-documented\]/)
  assert.doesNotMatch(result.stderr, /relation 'refines' from 'requirement' to 'requirement'/)
  assert.match(result.stderr, /graph rules=1 violation\(s\)/)
})

test('check --all compares a relation table at relation level, not by name', (t) => {
  // `leads_to` is documented for `use_case` only, so a name-level comparison
  // reads the configured `decision` → `requirement` pair as documented.
  const directory = proseProject(t, {
    config: `extends: minimal
roles: [change, use_case, decision]
relations:
  use_case:
    requirement:
      leads_to:
        reverse: is_derived_from
  decision:
    requirement:
      leads_to:
        reverse: influenced_by
`,
    rows: [
      ...presetRelationRows.slice(0, 4),
      '| `leads_to:REQ-NNN[]` / `is_derived_from` | Provenance. | use_case | — | —'
    ]
  })

  const result = checkAll(directory)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /relation 'leads_to' from 'decision' to 'requirement' .*does not document it.*\[relations-documented\]/)
  assert.match(result.stderr, /graph rules=1 violation\(s\)/)
})

test('check --all reads a relation table written in the item header-attribute form', (t) => {
  // Every row states its relation the way items state theirs, so the only
  // finding left is the pair the rows never carried.
  const rows = presetRelationRows.map((row) =>
    row.replace(/`([a-z_]+):([A-Z]+)-([A-Z0-9]+)\[\]`/g, '`$1=$2-$3`'),
  )
  assert.match(rows[0], /depends_on=REQ-NNN/)

  const directory = proseProject(t, { rows })

  const result = checkAll(directory)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /relation 'refines' from 'change' to 'change' .*does not document it.*\[relations-documented\]/)
  assert.match(result.stderr, /graph rules=1 violation\(s\)/)
})

test('check --all reports a guidance page without an item template, by role or by page', (t) => {
  const directory = proseProject(t, {
    rows: null,
    config: `extends: minimal
roles: [change, decision]
roleGuidance:
  change:
    page: docs/modules/specs/pages/guidance/change.adoc
    idPrefix: CHG
  decision:
    page: docs/modules/specs/pages/guidance/decision.adoc
    idPrefix: DEC
`,
    pages: {
      'docs/modules/specs/pages/guidance/change.adoc': '= Change\n\n== Item template\n',
      'docs/modules/specs/pages/guidance/decision.adoc': '= Decision\n',
      'docs/modules/specs/pages/guidance/extra.adoc': '= Extra\n'
    }
  })

  const result = checkAll(directory)
  assert.equal(result.status, 1)
  // A configured page is named by its role; the record is the role, not an item ID.
  assert.match(result.stderr, /Error: decision guidance page 'docs\/modules\/specs\/pages\/guidance\/decision\.adoc' declares no '== Item template' heading/)
  // The directory, not the configuration, names the pages it holds.
  assert.match(result.stderr, /Error: docs\/modules\/specs\/pages\/guidance\/extra\.adoc guidance page/)
  // The page that declares its template is not reported.
  assert.doesNotMatch(result.stderr, /guidance\/change\.adoc/)
  assert.match(result.stderr, /graph rules=2 violation\(s\)/)
})

function requirement (id, status, body = '') {
  return `[#${id}, item, role=requirement, status=${status}, title="${id}"]\n--\n${body}\n--\n`
}

function testItem (id, body = '') {
  return `[#${id}, item, role=test, title="${id}"]\n--\n${body}\n--\n`
}

function checkAll (directory) {
  return spawnSync(process.execPath, [cli, 'check', '--all'], { cwd: directory, encoding: 'utf8' })
}

test('check --all reports a link to a superseded item that no successor carries', (t) => {
  const directory = project(t, [
    requirement('REQ-A', 'approved'),
    requirement('REQ-B', 'approved', 'supersedes:REQ-A[]'),
    testItem('TST-1', 'verifies:REQ-A[]')
  ].join('\n'))
  const result = checkAll(directory)

  assert.equal(result.status, 1)
  assert.match(result.stderr, /TST-1 link 'verified_by' to 'REQ-A' is stale.*\[stale-link\]/)
})

test('check --all accepts a link the direct successor carries', (t) => {
  const directory = project(t, [
    requirement('REQ-A', 'approved'),
    requirement('REQ-B', 'approved', 'supersedes:REQ-A[]'),
    testItem('TST-1', 'verifies:REQ-A[]\nverifies:REQ-B[]')
  ].join('\n'))
  const result = checkAll(directory)

  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), 'graph rules=ok')
})

test('check --all accepts a link the end of a two-step supersession chain carries', (t) => {
  const directory = project(t, [
    requirement('REQ-A', 'approved'),
    requirement('REQ-B', 'approved', 'supersedes:REQ-A[]'),
    requirement('REQ-C', 'approved', 'supersedes:REQ-B[]'),
    testItem('TST-1', 'verifies:REQ-A[]\nverifies:REQ-C[]')
  ].join('\n'))
  const result = checkAll(directory)

  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), 'graph rules=ok')
})

test('check --all reports the intermediate link a two-step chain leaves behind', (t) => {
  const directory = project(t, [
    requirement('REQ-A', 'approved'),
    requirement('REQ-B', 'approved', 'supersedes:REQ-A[]'),
    requirement('REQ-C', 'approved', 'supersedes:REQ-B[]'),
    testItem('TST-1', 'verifies:REQ-A[]\nverifies:REQ-B[]')
  ].join('\n'))
  const result = checkAll(directory)

  assert.equal(result.status, 1)
  assert.match(result.stderr, /TST-1 link 'verified_by' to 'REQ-B' is stale.*\[stale-link\]/)
  assert.doesNotMatch(result.stderr, /to 'REQ-A' is stale/)
})

test('check --all exempts a link declared by a superseded item\'s own record', (t) => {
  const directory = project(t, [
    requirement('REQ-PARENT', 'approved'),
    requirement('REQ-A', 'superseded', 'depends_on:REQ-PARENT[]'),
    requirement('REQ-B', 'approved', 'supersedes:REQ-A[]')
  ].join('\n'))
  const result = checkAll(directory)

  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), 'graph rules=ok')
})

test('check --all exempts a relation the configuration classifies as history', (t) => {
  const directory = project(t, [
    requirement('REQ-A', 'approved'),
    requirement('REQ-B', 'approved', 'supersedes:REQ-A[]'),
    testItem('TST-1', 'verifies:REQ-A[]')
  ].join('\n'), `${config}historyRelations: [verified_by]\n`)
  const result = checkAll(directory)

  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), 'graph rules=ok')
})

test('check --all reads a history relation from its configured reverse name', (t) => {
  const directory = project(t, [
    requirement('REQ-A', 'approved'),
    requirement('REQ-B', 'approved', 'supersedes:REQ-A[]'),
    testItem('TST-1', 'verifies:REQ-A[]')
  ].join('\n'), `${config}historyRelations: [verifies]\n`)
  const result = checkAll(directory)

  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), 'graph rules=ok')
})

test('check --all still reports a relation the configuration does not classify as history', (t) => {
  const directory = project(t, [
    requirement('REQ-A', 'approved'),
    requirement('REQ-B', 'approved', 'supersedes:REQ-A[]'),
    testItem('TST-1', 'verifies:REQ-A[]')
  ].join('\n'), `${config}historyRelations: [depends_on]\n`)
  const result = checkAll(directory)

  assert.equal(result.status, 1)
  assert.match(result.stderr, /TST-1 link 'verified_by' to 'REQ-A' is stale.*\[stale-link\]/)
})

// ---------------------------------------------------------------------------
// Design architecture impact
// ---------------------------------------------------------------------------

const designConfig = `extends: minimal
roles: [design, architecture]
relations:
  design:
    architecture:
      affects:
        reverse: affected_by
workflow:
  design:
    states: [proposed, accepted]
    transitions:
      proposed: [accepted]
      accepted: []
`

function designProject (t, items) {
  const directory = mkdtempSync(join(tmpdir(), 'tracer-design-rules-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  mkdirSync(join(directory, 'docs'), { recursive: true })
  writeFileSync(join(directory, 'traceability.yml'), designConfig)
  writeFileSync(join(directory, 'docs/items.adoc'), items)
  return directory
}

function design (id, attributes = '', body = '') {
  return `[#${id}, item, role=design, status=accepted${attributes}, title="${id}"]\n--\n${body}\n--\n`
}

const arcItem = '[#ARC-001, item, role=architecture, status=accepted, title="An element"]\n--\nSummary:: An element.\n--\n'

test('check --all reports a design that declares its architecture impact neither way or both ways', (t) => {
  const directory = designProject(t, [
    arcItem,
    design('DSN-UNDECLARED'),
    design('DSN-CONTRADICTORY', ', architecture=none', 'affects:ARC-001[]')
  ].join('\n'))

  const result = checkAll(directory)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /DSN-UNDECLARED declares neither.*\[design-architecture-impact\]/)
  assert.match(result.stderr, /DSN-CONTRADICTORY declares .*exactly one is required.*\[design-architecture-impact\]/)
})

test('check --all accepts a design that declares its architecture impact either way', (t) => {
  const directory = designProject(t, [
    arcItem,
    design('DSN-AFFECTS', '', 'affects:ARC-001[]'),
    design('DSN-NONE', ', architecture=none')
  ].join('\n'))

  const result = checkAll(directory)
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), 'graph rules=ok')
})

const associationConfig = `extends: minimal
roles:
  - use_case
  - decision
workflow:
  requirement:
    states: [draft, reviewed, approved, superseded]
    transitions:
      draft: [reviewed]
      reviewed: [approved]
      approved: [superseded]
      superseded: []
    baselined: [approved]
relations:
  use_case:
    requirement:
      leads_to:
        reverse: is_derived_from
      realizes:
        reverse: realized_by
      constrained_by:
        reverse: constrains
      governed_by:
        reverse: governs
      relies_on:
        reverse: relied_on_by
  decision:
    requirement:
      leads_to:
        reverse: influenced_by
`

function associationProject (t, items) {
  const directory = mkdtempSync(join(tmpdir(), 'tracer-status-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  mkdirSync(join(directory, 'docs'), { recursive: true })
  writeFileSync(join(directory, 'traceability.yml'), associationConfig)
  writeFileSync(join(directory, 'docs/items.adoc'), items)
  return directory
}

function useCase (id, body = '') {
  return `[#${id}, item, role=use_case, title="${id}"]\n--\n${body}\n--\n`
}

test('check --all reports a provenance link without a semantic association', (t) => {
  const directory = associationProject(t, [
    useCase('UC-A', 'leads_to:REQ-1[]'),
    requirement('REQ-1', 'approved')
  ].join('\n'))

  const result = checkAll(directory)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /UC-A leads to 'REQ-1' without a semantic association: add realizes, constrained_by, governed_by, relies_on.*\[use-case-association\]/)
})

test('check --all accepts each semantic association', (t) => {
  const directory = associationProject(t, [
    useCase('UC-A', 'leads_to:REQ-1[]\nleads_to:REQ-2[]\nleads_to:REQ-3[]\nleads_to:REQ-4[]\nrealizes:REQ-1[]\nconstrained_by:REQ-2[]\ngoverned_by:REQ-3[]\nrelies_on:REQ-4[]'),
    requirement('REQ-1', 'approved'),
    requirement('REQ-2', 'approved'),
    requirement('REQ-3', 'approved'),
    requirement('REQ-4', 'approved')
  ].join('\n'))

  const result = checkAll(directory)
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), 'graph rules=ok')
})

test('check --all accepts an association authored from the requirement side', (t) => {
  const directory = associationProject(t, [
    useCase('UC-A', 'leads_to:REQ-1[]'),
    requirement('REQ-1', 'approved', 'realized_by:UC-A[]')
  ].join('\n'))

  const result = checkAll(directory)
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), 'graph rules=ok')
})

test('check --all ignores a provenance link from a decision', (t) => {
  const directory = associationProject(t, [
    '[#DEC-1, item, role=decision, status=proposed, title="DEC-1"]\n--\nleads_to:REQ-1[]\n--\n',
    requirement('REQ-1', 'approved')
  ].join('\n'))

  const result = checkAll(directory)
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), 'graph rules=ok')
})

test('check --all ignores a provenance link to a draft requirement', (t) => {
  const directory = associationProject(t, [
    useCase('UC-A', 'leads_to:REQ-1[]'),
    requirement('REQ-1', 'draft')
  ].join('\n'))

  const result = checkAll(directory)
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), 'graph rules=ok')
})

test('check --all does not count an association made by another use case', (t) => {
  const directory = associationProject(t, [
    useCase('UC-A', 'leads_to:REQ-1[]'),
    useCase('UC-B', 'realizes:REQ-1[]'),
    requirement('REQ-1', 'approved')
  ].join('\n'))

  const result = checkAll(directory)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /UC-A leads to 'REQ-1' without a semantic association.*\[use-case-association\]/)
})

test('check --all does not inherit an association through refines', (t) => {
  const directory = associationProject(t, [
    useCase('UC-A', 'leads_to:REQ-1[]\nleads_to:REQ-2[]\nrealizes:REQ-1[]'),
    requirement('REQ-1', 'approved'),
    requirement('REQ-2', 'approved', 'refines:REQ-1[]')
  ].join('\n'))

  const result = checkAll(directory)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /UC-A leads to 'REQ-2' without a semantic association.*\[use-case-association\]/)
  assert.doesNotMatch(result.stderr, /to 'REQ-1' without a semantic association/)
})

const overviewConfig = `extends: minimal
roles:
  - change
workflow:
  change:
    states: [proposed, refined, accepted, implemented, verified, closed, rejected]
    transitions:
      proposed: [refined, rejected]
      refined: [accepted, proposed]
      accepted: [implemented, rejected]
      implemented: [verified, accepted]
      verified: [closed, implemented]
      closed: []
      rejected: []
relations:
  change:
    change:
      refines:
        reverse: refined_by
`

function overviewProject (t, items) {
  const directory = mkdtempSync(join(tmpdir(), 'tracer-status-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  mkdirSync(join(directory, 'docs'), { recursive: true })
  writeFileSync(join(directory, 'traceability.yml'), overviewConfig)
  writeFileSync(join(directory, 'docs/items.adoc'), items)
  return directory
}

function runOverview (directory, ...args) {
  return spawnSync(process.execPath, [cli, 'status', ...args], { cwd: directory, encoding: 'utf8' })
}

test('status --all lists every unclosed change in lifecycle order', (t) => {
  const directory = overviewProject(t, [
    change('CHG-CLOSED', 'closed'),
    change('CHG-PROPOSED', 'proposed'),
    change('CHG-VERIFIED', 'verified'),
    change('CHG-REFINED', 'refined'),
    change('CHG-REJECTED', 'rejected'),
    change('CHG-IMPLEMENTED', 'implemented'),
    change('CHG-ACCEPTED', 'accepted')
  ].join('\n'))

  const result = runOverview(directory, '--all')
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(result.stdout.trim().split('\n'), [
    'CHG-PROPOSED status=proposed actionable=false next=refine-change',
    'CHG-REFINED status=refined actionable=true next=accept',
    'CHG-ACCEPTED status=accepted actionable=true next=apply-change',
    'CHG-IMPLEMENTED status=implemented actionable=false next=verify',
    'CHG-VERIFIED status=verified actionable=false next=archive'
  ])
})

test('status --all reports a parent as actionable only when every child is', (t) => {
  const directory = overviewProject(t, [
    change('CHG-PARENT', 'accepted'),
    change('CHG-CHILD', 'proposed', 'refines:CHG-PARENT[]'),
    change('CHG-OTHER', 'accepted'),
    change('CHG-GRANDCHILD', 'refined', 'refines:CHG-OTHER[]')
  ].join('\n'))

  const result = runOverview(directory, '--all')
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(result.stdout.trim().split('\n'), [
    'CHG-CHILD status=proposed actionable=false next=refine-change',
    'CHG-GRANDCHILD status=refined actionable=true next=accept',
    'CHG-OTHER status=accepted actionable=true next=apply-change',
    'CHG-PARENT status=accepted actionable=false next=apply-change'
  ])
})

test('status rejects an invocation with neither a change ID nor --all', (t) => {
  const directory = overviewProject(t, change('CHG-A', 'accepted'))

  const result = runOverview(directory)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /Pass one change ID, or --all to report every unclosed change/)
})

test('status rejects an invocation with both a change ID and --all', (t) => {
  const directory = overviewProject(t, change('CHG-A', 'accepted'))

  const result = runOverview(directory, 'CHG-A', '--all')
  assert.equal(result.status, 1)
  assert.match(result.stderr, /Pass one change ID, or --all to report every unclosed change/)
})

const statesConfig = `extends: minimal
roles:
  - requirement
  - decision
  - adr
workflow:
  requirement:
    states: [draft, approved]
    transitions:
      draft: [approved]
      approved: []
  decision:
    states: [proposed, accepted]
    transitions:
      proposed: [accepted]
      accepted: []
  adr:
    states: [proposed, accepted]
    transitions:
      proposed: [accepted]
      accepted: []
relations:
  requirement:
    requirement:
      refines:
        reverse: refined_by
`

function statesProject (t, referenceRows, items = requirement('REQ-1', 'approved')) {
  const directory = mkdtempSync(join(tmpdir(), 'tracer-status-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  mkdirSync(join(directory, 'docs/modules/specs/pages/reference'), { recursive: true })
  writeFileSync(join(directory, 'traceability.yml'), statesConfig)
  writeFileSync(
    join(directory, 'docs/modules/specs/pages/reference/roles.adoc'),
    `= Roles\n\n[width=100%, cols="20h,80a"]\n|===\n| Role | States or status convention\n${referenceRows}\n|===\n\n` +
      `|===\n| Macro | Asserts | Authored at | Coverage | On supersession\n\n${presetRelationRows.join("\n")}\n|===\n`,
  )
  writeFileSync(join(directory, 'docs/items.adoc'), items)
  return directory
}

const allRows = [
  '| requirement | `draft` → `approved`',
  '| decision, adr | `proposed` → `accepted`'
].join('\n')

test('check --all reports a state the reference documents but the configuration does not declare', (t) => {
  const directory = statesProject(t, `${allRows}\n| change | \`proposed\` · \`withdrawn\``)

  const result = checkAll(directory)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /state 'withdrawn' is documented for role 'change'.*\[states-documented\]/)
})

test('check --all reports a declared state the reference does not document', (t) => {
  const directory = statesProject(t, [
    '| requirement | `draft`',
    '| decision, adr | `proposed` → `accepted`'
  ].join('\n'))

  const result = checkAll(directory)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /state 'approved' is declared in workflow\.requirement\.states.*\[states-documented\]/)
})

test('check --all compares every role a row lists', (t) => {
  const directory = statesProject(t, [
    '| requirement | `draft` → `approved`',
    '| decision, adr | `proposed` · `rejected`'
  ].join('\n'))

  const result = checkAll(directory)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /state 'rejected' is documented for role 'decision'/)
  assert.match(result.stderr, /state 'rejected' is documented for role 'adr'/)
})

test('check --all reports a configured role the reference omits', (t) => {
  const directory = statesProject(t, '| requirement | `draft` → `approved`')

  const result = checkAll(directory)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /state 'proposed' is declared in workflow\.decision\.states/)
  assert.match(result.stderr, /state 'accepted' is declared in workflow\.adr\.states/)
})

test('check --all ignores a relation name a state row names', (t) => {
  const directory = statesProject(t, [
    '| requirement | `draft` → `approved`, whose successor declares `refines`',
    '| decision, adr | `proposed` → `accepted`'
  ].join('\n'))

  const result = checkAll(directory)
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), 'graph rules=ok')
})

test('check --all accepts a reference that matches the configuration', (t) => {
  const directory = statesProject(t, allRows)

  const result = checkAll(directory)
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), 'graph rules=ok')
})


test('check --all accepts a transition the configuration declares', (t) => {
  const directory = statesProject(t, allRows, requirement('REQ-1', 'approved', 'It names the `draft` → `approved` transition.'))

  const result = checkAll(directory)
  assert.equal(result.status, 0, result.stderr)
})

test('check --all reports a transition an approved requirement names but the configuration does not declare', (t) => {
  const directory = statesProject(t, allRows, requirement('REQ-1', 'approved', 'It names the `approved` → `draft` transition.'))

  const result = checkAll(directory)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /REQ-1 names the transition 'approved' -> 'draft'.*\[transition-declared\]/)
})

test('check --all reads the ASCII arrow beside the typographic one', (t) => {
  const directory = statesProject(t, allRows, requirement('REQ-1', 'approved', 'It names the `approved` -> `draft` transition.'))

  const result = checkAll(directory)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /\[transition-declared\]/)
})

test('check --all ignores a lone backticked state name', (t) => {
  const directory = statesProject(t, allRows, requirement('REQ-1', 'approved', 'It applies in the `approved` state.'))

  const result = checkAll(directory)
  assert.equal(result.status, 0, result.stderr)
})

test('check --all ignores a draft requirement, which is not yet baselined', (t) => {
  const directory = statesProject(t, allRows, requirement('REQ-1', 'draft', 'It names the `approved` → `draft` transition.'))

  const result = checkAll(directory)
  assert.equal(result.status, 0, result.stderr)
})

test('check --all ignores a superseded requirement, whose claim is history', (t) => {
  const directory = statesProject(t, allRows, requirement('REQ-1', 'superseded', 'It named the `approved` → `draft` transition.'))

  const result = checkAll(directory)
  assert.doesNotMatch(result.stderr, /\[transition-declared\]/)
})

test('check --all reports an item header the parser dropped for having no content block', (t) => {
  const directory = statesProject(
    t,
    allRows,
    '[#DOC-1, item, role=documentation, title="No block"]\n\nProse with no delimiters.\n',
  )

  const result = checkAll(directory)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /DOC-1 item header at .*items\.adoc:1 \(role 'documentation'\).*\[item-header-dropped\]/)
})

test('check --all accepts an item block whose body holds no line', (t) => {
  const directory = statesProject(
    t,
    allRows,
    '[#DOC-2, item, role=documentation, title="Empty body"]\n--\n\n--\n',
  )

  const result = checkAll(directory)
  assert.doesNotMatch(result.stderr, /item-header-dropped/)
})

test('check --all accepts an item whose body holds only tracer:links[]', (t) => {
  const directory = statesProject(
    t,
    allRows,
    '[#DOC-3, item, role=documentation, title="Links only"]\n--\ntracer:links[]\n--\n',
  )

  const result = checkAll(directory)
  assert.doesNotMatch(result.stderr, /item-header-dropped/)
})

test('check --all does not report an item header inside a verbatim fence', (t) => {
  const directory = statesProject(
    t,
    allRows,
    '----\n[#DOC-4, item, role=documentation, title="Fenced"]\n--\n\n--\n----\n',
  )

  const result = checkAll(directory)
  assert.doesNotMatch(result.stderr, /item-header-dropped/)
})

test('check --all reports an item whose delimiters are adjacent, which the parser drops', (t) => {
  const directory = statesProject(
    t,
    allRows,
    '[#DOC-5, item, role=documentation, title="Adjacent"]\n--\n--\n',
  )

  const result = checkAll(directory)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /DOC-5 .*\(role 'documentation'\).*\[item-header-dropped\]/)
})

test('check --all quotes the parser when the header has no closing bracket', (t) => {
  const directory = statesProject(
    t,
    allRows,
    '[#DOC-6, item, role=documentation, title="Unclosed"\n--\nBody.\n--\n',
  )

  const result = checkAll(directory)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /DOC-6 .*\(role 'documentation'\).*has no closing '\]'.*\[item-header-dropped\]/)
})

test('check --all does not report a malformed item header inside a verbatim fence', (t) => {
  const listing = checkAll(
    statesProject(
      t,
      allRows,
      '----\n[#DOC-12, item, role=documentation, title="No bracket"\n----\n',
    ),
  )
  assert.doesNotMatch(listing.stderr, /item-header-dropped/)

  const literal = checkAll(
    statesProject(
      t,
      allRows,
      '....\n[#DOC-13, item, role=documentation, title="No bracket"\n....\n',
    ),
  )
  assert.doesNotMatch(literal.stderr, /item-header-dropped/)
})

test('check --all names the header it reads, including one that states no role or no id', (t) => {
  const noRole = checkAll(
    statesProject(t, allRows, '[#DOC-7, item, title="No role"]\n\nProse.\n'),
  )
  assert.match(noRole.stderr, /DOC-7 .*\(role '\(none\)'\).*\[item-header-dropped\]/)

  const noId = checkAll(
    statesProject(t, allRows, '[# , item, role=documentation, title="No id"]\n\nProse.\n'),
  )
  assert.match(noId.stderr, /\(no identifier\) item header .*\(role 'documentation'\).*\[item-header-dropped\]/)
})

test('check --all reports an item header inside a comment fence, which is not verbatim', (t) => {
  const directory = statesProject(
    t,
    allRows,
    '////\n[#DOC-8, item, role=documentation, title="Commented"]\n\nProse.\n////\n',
  )

  const result = checkAll(directory)
  assert.match(result.stderr, /DOC-8 .*\[item-header-dropped\]/)
})

test('check --all reads the header attributes, not a role spelled inside another value', (t) => {
  const directory = statesProject(
    t,
    allRows,
    '[#DOC-9, item, title="the role = documentation"]\n\nProse.\n',
  )

  const result = checkAll(directory)
  assert.match(result.stderr, /DOC-9 .*\(role '\(none\)'\).*\[item-header-dropped\]/)
})

test('check --all accepts a whitespace-only body and an item header inside a indented fence', (t) => {
  const whitespace = checkAll(
    statesProject(t, allRows, '[#DOC-10, item, role=documentation, title="Whitespace"]\n--\n   \n--\n'),
  )
  assert.doesNotMatch(whitespace.stderr, /item-header-dropped/)

  const literal = checkAll(
    statesProject(
      t,
      allRows,
      '....\n[#DOC-11, item, role=documentation, title="Literal"]\n\nProse.\n....\n',
    ),
  )
  assert.doesNotMatch(literal.stderr, /item-header-dropped/)
})

test('check --all reports a content root that declares no items', (t) => {
  const directory = project(t, 'Prose only, and no item anywhere in the root.\n')

  const result = spawnSync(process.execPath, [cli, 'check', '--all'], { cwd: directory, encoding: 'utf8' })

  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stderr, /the graph source 'docs' declares no items \[empty-graph\]/)
})

test('check --all names an item declaration the workflow does not recognize', (t) => {
  const directory = project(t, [
    '[item, id=REQ-001, role=requirement, title="Legacy block form"]',
    '====',
    'The system shall respond.',
    '====',
    ''
  ].join('\n'))

  const result = spawnSync(process.execPath, [cli, 'check', '--all'], { cwd: directory, encoding: 'utf8' })

  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stderr, /\[empty-graph\]/)
  assert.match(result.stderr, /declares an item in a form the workflow does not recognize: \[item, id=REQ-001, role=requirement, title="Legacy block form"\] \[unrecognized-declaration\]/)
})

test('check --all reports nothing empty about a root that declares an item', (t) => {
  const directory = project(t, change('CHG-ONE', 'proposed'))

  const result = spawnSync(process.execPath, [cli, 'check', '--all'], { cwd: directory, encoding: 'utf8' })

  assert.equal(result.status, 0, result.stderr)
  assert.doesNotMatch(result.stderr, /empty-graph|unrecognized-declaration/)
})

test('reports the change title only when the flag or the project configuration asks for it', (t) => {
  const directory = project(t, [
    '[#CHG-TITLED, item, role=change, status=proposed, title="Draw the pi destination"]\n--\n\n--\n',
    '[#CHG-UNTITLED, item, role=change, status=proposed]\n--\n\n--\n',
    change('CHG-FLAT', 'proposed')
  ].join('\n'))
  const titled = 'CHG-TITLED status=proposed actionable=false finished=false title=Draw the pi destination'

  const plain = run(directory, 'CHG-TITLED')
  assert.equal(plain.status, 0, plain.stderr)
  assert.equal(plain.stdout.trim(), 'CHG-TITLED status=proposed actionable=false finished=false')

  const flagged = spawnSync(process.execPath, [cli, 'status', 'CHG-TITLED', '-t'], { cwd: directory, encoding: 'utf8' })
  assert.equal(flagged.status, 0, flagged.stderr)
  assert.equal(flagged.stdout.trim(), titled)

  const overview = spawnSync(process.execPath, [cli, 'status', '--all', '--titles'], { cwd: directory, encoding: 'utf8' })
  assert.equal(overview.status, 0, overview.stderr)
  assert.equal(
    overview.stdout.trim().split('\n').join('|'),
    'CHG-FLAT status=proposed actionable=false next=refine-change title=CHG-FLAT|'
      + 'CHG-TITLED status=proposed actionable=false next=refine-change title=Draw the pi destination|'
      + 'CHG-UNTITLED status=proposed actionable=false next=refine-change title=CHG-UNTITLED'
  )

  const plainOverview = spawnSync(process.execPath, [cli, 'status', '--all'], { cwd: directory, encoding: 'utf8' })
  assert.match(plainOverview.stdout, /^CHG-TITLED status=proposed actionable=false next=refine-change$/m)

  writeFileSync(join(directory, 'tspec.yml'), 'status:\n  titles: true\n')
  const configured = run(directory, 'CHG-TITLED')
  assert.equal(configured.status, 0, configured.stderr)
  assert.equal(configured.stdout.trim(), titled)

  writeFileSync(join(directory, 'tspec.yml'), 'status:\n  titles: "true"\n')
  const quoted = run(directory, 'CHG-TITLED')
  assert.equal(quoted.status, 0, quoted.stderr)
  assert.equal(quoted.stdout.trim(), 'CHG-TITLED status=proposed actionable=false finished=false')
})
