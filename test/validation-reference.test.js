import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const engine = fileURLToPath(new URL('../src/change-status.js', import.meta.url))
const reference = fileURLToPath(
  new URL('../docs/modules/specs/pages/reference/validation.adoc', import.meta.url)
)

test('the validation reference enumerates every rule the check engine reports', () => {
  // The engine is the authority and the page is the claim, so the assertion runs
  // in that direction only: the page may name a rule in another context.
  const rules = [...new Set(
    [...readFileSync(engine, 'utf8').matchAll(/rule: "([^"]+)"/g)].map(([, name]) => name)
  )].sort()
  const page = readFileSync(reference, 'utf8')

  assert.ok(rules.length > 0, 'no rule names read from src/change-status.js')
  // The enumeration is the table rows whose enforced-by column is the check
  // command, not every mention of a name on the page: `empty-graph` also appears
  // in the prose below the table, so a page-wide search would pass while the
  // enumeration lost it.
  const enumerated = new Set(
    page
      .split('\n')
      .filter((line) => /\|\s*`tspec check --all`\s*$/.test(line))
      .flatMap((line) => [...line.matchAll(/`([^`]+)`/g)].map(([, name]) => name))
  )
  assert.ok(enumerated.size > 0, 'no enumeration row read from reference/validation.adoc')
  const missing = rules.filter((rule) => !enumerated.has(rule))
  assert.deepEqual(missing, [], `the validation reference does not enumerate: ${missing.join(', ')}`)
})
