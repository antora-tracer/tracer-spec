#!/usr/bin/env node
// Release-consistency check for this package: the version in package.json, the
// git tag, the maintenance branch, and that branch's Antora version projection
// must agree. The published docs are versioned by maintenance branch, so a
// branch that pins a literal component version instead of deriving it from the
// refname publishes wrong or colliding versions.
//
// Usage:
//   node scripts/release-check.js
//
// Exit code: 0 = consistent, 1 = one or more inconsistencies found.
//
// This checker only reads; it never modifies files or git refs.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { load as yamlLoad } from 'js-yaml'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

function git (args, cwd) {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    return ''
  }
}

/**
 * List branches and tags visible to this checkout, merged with the refs on
 * `origin`. CI checkouts are shallow and single-ref, so local refs alone miss
 * the maintenance branch; querying the remote keeps the check meaningful there.
 */
function listRefs (cwd) {
  const branches = new Set(
    git(['for-each-ref', '--format=%(refname:short)', 'refs/heads/'], cwd).split('\n').filter(Boolean)
  )
  const tags = new Set(git(['tag', '--list'], cwd).split('\n').filter(Boolean))
  for (const line of git(['ls-remote', '--heads', '--tags', 'origin'], cwd).split('\n')) {
    const ref = line.split('\t')[1]
    if (!ref) continue
    if (ref.startsWith('refs/heads/')) branches.add(ref.slice('refs/heads/'.length))
    else if (ref.startsWith('refs/tags/') && !ref.endsWith('^{}')) tags.add(ref.slice('refs/tags/'.length))
  }
  return { branches: [...branches], tags: [...tags] }
}

/**
 * Read the component version descriptor a branch carries. A branch checked out
 * by CI exists only as a remote-tracking ref, so both spellings are tried.
 */
function branchDescriptor (cwd, branch) {
  for (const ref of [branch, `origin/${branch}`]) {
    const raw = git(['show', `${ref}:docs/antora.yml`], cwd)
    if (raw) return yamlLoad(raw)
  }
  return null
}

/**
 * Read the live repository state from the given working directory.
 */
export function gatherState (cwd) {
  const { version } = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'))
  const { branches, tags } = listRefs(cwd)
  const [major, minor] = version.split('.').map(Number)
  const maintenanceBranch = `v${major}.${minor}.x`
  return {
    version,
    branches,
    tags,
    maintenanceBranch,
    maintenanceDescriptor: branchDescriptor(cwd, maintenanceBranch),
  }
}

/**
 * A refname projection is a map from a refname pattern to a version, e.g.
 * `{ 'v(?<v>\\d+\\.\\d+)\\.x': '$<v>' }`. Anything else — `~`, a literal, a
 * boolean — makes every branch of this component resolve to the same version.
 */
function isRefnameProjection (version) {
  return typeof version === 'object' && version !== null && Object.keys(version).length > 0
}

/**
 * Validate a release state object. Returns findings (empty array = consistent).
 */
export function checkConsistency (state) {
  const findings = []
  const { version, branches, tags, maintenanceBranch, maintenanceDescriptor } = state

  const tag = `v${version}`
  if (!tags.includes(tag)) {
    findings.push(`missing git tag ${tag} (package.json is ${version})`)
  }

  if (!branches.includes(maintenanceBranch)) {
    findings.push(`missing maintenance branch ${maintenanceBranch} for release ${version}`)
  } else if (maintenanceDescriptor === null) {
    findings.push(`cannot read docs/antora.yml from ${maintenanceBranch}`)
  } else if (!isRefnameProjection(maintenanceDescriptor.version)) {
    findings.push(
      `${maintenanceBranch} pins docs/antora.yml version instead of deriving it from the refname`
    )
  }

  return findings
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const findings = checkConsistency(gatherState(ROOT))
  if (findings.length > 0) {
    for (const finding of findings) console.error(`\u2716 ${finding}`)
    process.exit(1)
  }
  console.log('\u2713 release consistent')
}
