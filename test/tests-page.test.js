import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const page = fileURLToPath(new URL('../docs/modules/specs/pages/tests.adoc', import.meta.url))
const items = fileURLToPath(new URL('../docs/modules/specs/partials/tests/', import.meta.url))

function readPage () {
  const includes = []
  const containers = []
  const sections = []
  let container = null
  let section = null

  for (const line of readFileSync(page, 'utf8').split('\n')) {
    if (line.startsWith('== ')) {
      container = line.slice(3).trim()
      section = null
      containers.push(container)
    } else if (line.startsWith('=== ')) {
      section = line.slice(4).trim()
      sections.push({ container, section })
    }
    const target = line.match(/^include::partial\$tests\/(.+?)\[/)?.[1]
    if (target) includes.push({ target, container, section })
  }

  return { includes, containers, sections }
}

test('every verification test partial appears exactly once under a container heading', () => {
  const { includes, containers, sections } = readPage()
  const files = readdirSync(items).filter((name) => name.endsWith('.adoc')).sort()

  // A relative claim, not a count: a total drifts with every new test, and a
  // stale total is what this test replaces.
  const unreferenced = files.filter((name) => !includes.some((entry) => entry.target === name))
  assert.deepEqual(unreferenced, [], `test partials with no include: ${unreferenced.join(', ')}`)

  const counts = new Map()
  for (const { target } of includes) counts.set(target, (counts.get(target) ?? 0) + 1)
  const repeated = [...counts].filter(([, times]) => times > 1).map(([name]) => name)
  assert.deepEqual(repeated, [], `test partials included more than once: ${repeated.join(', ')}`)

  const dangling = [...counts.keys()].filter((name) => !files.includes(name))
  assert.deepEqual(dangling, [], `includes naming no test partial: ${dangling.join(', ')}`)

  // REQ-208: a test is presented under a heading named for a requirement
  // container, so an include above the first `==` heading has no container.
  const orphaned = includes.filter((entry) => entry.container === null).map((entry) => entry.target)
  assert.deepEqual(orphaned, [], `test partials above the first container heading: ${orphaned.join(', ')}`)

  const emptyContainers = containers.filter(
    (name) => !includes.some((entry) => entry.container === name)
  )
  assert.deepEqual(emptyContainers, [], `container headings with no test: ${emptyContainers.join(', ')}`)

  const emptySections = sections
    .filter(({ container: parent, section: name }) =>
      !includes.some((entry) => entry.container === parent && entry.section === name)
    )
    .map(({ section: name }) => name)
  assert.deepEqual(emptySections, [], `subsection headings with no test: ${emptySections.join(', ')}`)
})
