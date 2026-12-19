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
`

function playbook (sources, configPath = 'traceability.yml') {
  const entries = sources
    .map((source) => `    - url: .\n      start_path: ${source}\n      branches: HEAD`)
    .join('\n')
  return `site:
  title: Fixture
content:
  sources:
${entries}
ui:
  bundle:
    url: https://example.org/ui-bundle.zip
antora:
  extensions:
    - require: '@antora-tracer/core/antora-extension'
      config:
        configPath: ${configPath}
`
}

const specification = '[#DSP-1, item, role=design_spec, status=accepted, describes=src/mod.js, title="DSP-1"]\n--\nSummary:: DSP-1.\n--\n'
const requirement = '[#REQ-1, item, role=requirement, status=draft, title="REQ-1"]\n--\nThe system SHALL respond.\n--\n'

function git (directory, ...args) {
  const result = spawnSync('git', args, { cwd: directory, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
}

function commit (directory, message, seconds) {
  const date = new Date(Date.UTC(2026, 0, 1, 0, 0, seconds)).toISOString()
  const result = spawnSync(
    'git',
    ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', message],
    { cwd: directory, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } }
  )
  assert.equal(result.status, 0, result.stderr)
}

function project (t, { sources, files }) {
  const directory = mkdtempSync(join(tmpdir(), 'tracer-playbook-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  git(directory, 'init', '-q')
  writeFileSync(join(directory, 'traceability.yml'), config)
  writeFileSync(join(directory, 'antora-playbook.yml'), playbook(sources))
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(directory, path)), { recursive: true })
    writeFileSync(join(directory, path), content)
  }
  return directory
}

function checkAll (directory, ...args) {
  return spawnSync(process.execPath, [cli, 'check', '--all', ...args], { cwd: directory, encoding: 'utf8' })
}

function coverage (directory) {
  return spawnSync(process.execPath, [cli, 'coverage'], { cwd: directory, encoding: 'utf8' })
}

test('a playbook whose start path is outside docsRoot reports the same findings as a directory walk', (t) => {
  const directory = project(t, {
    sources: ['specs'],
    files: {
      'specs/antora.yml': 'name: fixture\nversion: ~\n',
      'specs/modules/specs/partials/design-specs/DSP-1.adoc': specification,
      'src/mod.js': 'export const one = 1\n'
    }
  })
  git(directory, 'add', '.')
  commit(directory, 'fixture', 0)
  writeFileSync(join(directory, 'src/mod.js'), 'export const one = 2\n')
  git(directory, 'add', '.')
  commit(directory, 'module change', 10)

  const harvested = checkAll(directory)
  const walked = checkAll(directory, '--docs', 'specs')

  assert.equal(harvested.status, 1, harvested.stderr)
  assert.match(harvested.stderr, /DSP-1 describes 'src\/mod\.js', which changed after the specification was last updated \[design-spec-drift\]/)
  assert.equal(walked.stderr, harvested.stderr)
})

test('the playbook harvest scopes an item ID shared by two components', (t) => {
  const directory = project(t, {
    sources: ['specs/a', 'specs/b'],
    files: {
      'specs/a/antora.yml': 'name: comp-a\nversion: ~\n',
      'specs/a/modules/specs/partials/REQ-1.adoc': requirement,
      'specs/b/antora.yml': 'name: comp-b\nversion: ~\n',
      'specs/b/modules/specs/partials/REQ-1.adoc': requirement
    }
  })
  git(directory, 'add', '.')
  commit(directory, 'fixture', 0)

  const harvested = checkAll(directory)
  const walked = checkAll(directory, '--docs', 'specs')

  assert.equal(harvested.status, 0, harvested.stderr)
  assert.doesNotMatch(harvested.stderr, /Duplicate item ID/)
  assert.match(walked.stderr, /Duplicate item ID/)
  // Both components' items reach the graph: a harvest that dropped one source
  // would report a single requirement and still pass the assertions above.
  assert.match(coverage(directory).stdout, /requirements=2 /)
})

test('a dropped item header is reported through the playbook harvest as well as the walk', (t) => {
  const directory = project(t, {
    sources: ['specs'],
    files: {
      'specs/antora.yml': 'name: fixture\nversion: ~\n',
      'specs/modules/specs/pages/items.adoc': `${requirement}\n[#REQ-2, item, role=requirement, title="Dropped"]\n\nProse with no delimiters.\n`
    }
  })
  git(directory, 'add', '.')
  commit(directory, 'fixture', 0)

  const harvested = checkAll(directory)
  const walked = checkAll(directory, '--docs', 'specs')

  assert.equal(harvested.status, 1, harvested.stderr)
  assert.match(harvested.stderr, /REQ-2 item header at .*items\.adoc:\d+ \(role 'requirement'\).*\[item-header-dropped\]/)
  assert.equal(walked.stderr, harvested.stderr)
})

test('a configured playbook is harvested when it is not the default', (t) => {
  const directory = project(t, {
    sources: ['specs'],
    files: {
      'specs/antora.yml': 'name: fixture\nversion: ~\n',
      'specs/modules/specs/pages/items.adoc': requirement
    }
  })
  // The default playbook names a source that declares nothing, so a graph of one
  // item can only come from the configured one.
  writeFileSync(join(directory, 'antora-playbook.yml'), playbook(['empty']))
  mkdirSync(join(directory, 'empty'), { recursive: true })
  writeFileSync(join(directory, 'empty/antora.yml'), 'name: empty\nversion: ~\n')
  writeFileSync(join(directory, 'antora-playbook-local.yml'), playbook(['specs']))
  writeFileSync(join(directory, 'tspec.yml'), 'docsRoot: docs\nplaybook: antora-playbook-local.yml\n')
  git(directory, 'add', '.')
  commit(directory, 'fixture', 0)

  const result = coverage(directory)

  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /requirements=1 /)
})

test('the traceability model is read from the playbook that declares it', (t) => {
  const directory = project(t, {
    sources: ['specs'],
    files: {
      'specs/antora.yml': 'name: fixture\nversion: ~\n',
      'specs/modules/specs/pages/items.adoc': requirement
    }
  })
  // The model sits outside the project root, where only the playbook names it.
  mkdirSync(join(directory, 'config'), { recursive: true })
  writeFileSync(join(directory, 'config/traceability.yml'), config)
  rmSync(join(directory, 'traceability.yml'))
  writeFileSync(join(directory, 'antora-playbook.yml'), playbook(['specs'], 'config/traceability.yml'))
  git(directory, 'add', '.')
  commit(directory, 'fixture', 0)

  const result = coverage(directory)

  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /requirements=1 /)
})

test('the content root comes from the resolved playbook, not the stored root', (t) => {
  const directory = project(t, {
    sources: ['specs'],
    files: {
      'specs/antora.yml': 'name: fixture\nversion: ~\n',
      'specs/modules/specs/pages/items.adoc': requirement,
      // A guidance page under the root the playbook declares, without its
      // item-template heading. Reading the stored root instead of the playbook
      // would find no guidance directory at all.
      'specs/modules/specs/pages/guidance/change.adoc': '= Writing Changes\n\nNo item template heading here.\n'
    }
  })
  mkdirSync(join(directory, 'docs'), { recursive: true })
  writeFileSync(join(directory, 'tspec.yml'), 'docsRoot: docs\n')
  git(directory, 'add', '.')
  commit(directory, 'fixture', 0)

  const result = checkAll(directory)

  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stderr, /guidance page 'specs\/modules\/specs\/pages\/guidance\/change\.adoc' declares no '== Item template' heading \[guidance-page\]/)
})

test('an empty harvest reports the empty-graph rule and names every source it read', (t) => {
  const directory = project(t, {
    sources: ['specs'],
    files: {
      'specs/antora.yml': 'name: fixture\nversion: ~\n',
      'specs/modules/specs/pages/prose.adoc': '= Prose\n\nNo item is declared here.\n'
    }
  })
  git(directory, 'add', '.')
  commit(directory, 'fixture', 0)

  const result = checkAll(directory)

  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stderr, /the graph source 'antora-playbook\.yml' declares no items; its content sources resolved to a commit: .*\/specs \[empty-graph\]/)
  assert.match(result.stderr, /graph rules=1 violation\(s\)/)
})
