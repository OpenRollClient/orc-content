#!/usr/bin/env bun
// Public release gate for the six SRD 5.1 spell entries.
//
// Usage:
//   bun release-check.mjs --workspace ABSOLUTE_GAME_ROOT --pdf ABSOLUTE_SRD_PDF --out NEW_BUILD_DIRECTORY
//
// The check is read-only against the authored catalog and the game workspace.
// It writes no game content on failure, embeds no local paths, uses no network,
// and reports only field paths and structural issue categories.

import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'

const HERE = dirname(fileURLToPath(import.meta.url))
const OFFICIAL_SRD_SHA256 = '2504d2a0abb0a4d491a939be4f17910a2dde0312570ab8d208080225ccf0a1f0'
const METADATA_PATH = join(HERE, 'editions', '5.1', 'spells.json')
const ENTRIES_DIR = join(HERE, 'entries', 'spells')
const CHECK_SCRIPT = join(HERE, 'check.mjs')
const BUILD_SCRIPT = join(HERE, 'build-addressables.mjs')
const LOADER_SMOKE_SCRIPT = join(HERE, 'addressables', 'loader-smoke.mjs')
const RELEASE_SCOPE = 'public-spells'
const SLUG_TOKEN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const PLACEHOLDER_PATTERN = /##[A-Za-z0-9][^#\r\n]*##/g
const PROMPT_FOR_AI_VISIBILITY = 1 << 12
const DEV_VISIBILITY = 1 << 15

// Explicit release hold list. Only these authored entries stay in place and are
// omitted from the eager release package while their documented unresolved
// placeholder is being fixed. Every other entry and placeholder is verified.
const RELEASE_HOLDS = new Map([
  [
    'sleep',
    {
      allowedPlaceholders: new Set(['##replace##']),
      reason: 'unresolved ##replace## placeholder',
    },
  ],
])

// Envelope metadata from the catalog JSON schema that is not part of the
// runtime entry emitted by build-addressables.mjs; it stays only in source JSON.
const ENVELOPE_META_KEYS = new Set([
  'schemaVersion',
  'kind',
  'category',
  'template',
  'derivedFrom',
  'activationTemplate',
  'rangeTemplate',
  'areaTemplate',
  'symbols',
  'effectTemplates',
  'links',
  'provenance',
])

class SafeFailure extends Error {}

class IssueFailure extends Error {
  constructor(issues) {
    super(`field-level validation reported ${issues.length} issue(s)`)
    this.issues = issues
  }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function typeName(value) {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  return typeof value
}

function compareText(left, right) {
  return left < right ? -1 : left > right ? 1 : 0
}

function isWithin(parent, child) {
  const rel = relative(parent, child)
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel))
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function parseArgs(argv) {
  const args = {}
  const expected = new Set(['workspace', 'pdf', 'out'])
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index]
    if (!token.startsWith('--')) throw new SafeFailure('Unknown positional argument.')
    const equal = token.indexOf('=')
    const name = equal === -1 ? token.slice(2) : token.slice(2, equal)
    if (!expected.has(name)) throw new SafeFailure(`Unknown option: --${name}`)
    if (Object.hasOwn(args, name)) throw new SafeFailure(`Duplicate option: --${name}`)
    let value
    if (equal !== -1) {
      value = token.slice(equal + 1)
    } else {
      value = argv[++index]
      if (value === undefined || value.startsWith('--')) throw new SafeFailure(`Missing value for --${name}`)
    }
    if (!value) throw new SafeFailure(`Missing value for --${name}`)
    args[name] = value
  }
  for (const name of expected) {
    if (!args[name]) {
      throw new SafeFailure(
        'Usage: bun release-check.mjs --workspace ABSOLUTE_GAME_ROOT --pdf ABSOLUTE_SRD_PDF --out NEW_BUILD_DIRECTORY',
      )
    }
  }
  if (!isAbsolute(args.workspace)) throw new SafeFailure('--workspace must be an absolute path.')
  if (!isAbsolute(args.pdf)) throw new SafeFailure('--pdf must be an absolute path.')
  return {
    workspace: resolve(args.workspace),
    pdf: resolve(args.pdf),
    out: resolve(args.out),
  }
}

function runBun(script, args, { cwd, label }) {
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: process.env,
  })
  if (result.error) throw new SafeFailure(`${label} could not start.`)
  if (result.status !== 0) {
    const code = result.status === null ? 'signal' : `exit code ${result.status}`
    throw new SafeFailure(`${label} failed (${code}).`)
  }
  return result
}

async function ensureDirectory(path, label) {
  let info
  try {
    info = await stat(path)
  } catch {
    throw new SafeFailure(`${label} is missing or unreadable.`)
  }
  if (!info.isDirectory()) throw new SafeFailure(`${label} must be a directory.`)
}

async function ensureFile(path, label) {
  let info
  try {
    info = await stat(path)
  } catch {
    throw new SafeFailure(`${label} is missing or unreadable.`)
  }
  if (!info.isFile()) throw new SafeFailure(`${label} must be a regular file.`)
}

async function ensureFreshOutputDirectory(out, workspace) {
  if (isWithin(HERE, out)) throw new SafeFailure('Output directory must be outside the catalog repository.')
  if (isWithin(workspace, out)) throw new SafeFailure('Output directory must be outside the game workspace.')
  try {
    const info = await stat(out)
    if (!info.isDirectory()) throw new SafeFailure('Output path exists and is not a directory.')
    const children = await readdir(out)
    if (children.length !== 0) throw new SafeFailure('Output directory is not new/empty.')
  } catch (error) {
    if (error instanceof SafeFailure) throw error
    if (error && typeof error === 'object' && error.code === 'ENOENT') return
    throw new SafeFailure('Output directory could not be inspected.')
  }
}

async function readAuthoredEntries() {
  let children
  try {
    children = await readdir(ENTRIES_DIR, { withFileTypes: true })
  } catch {
    throw new SafeFailure('Authored spell entries directory is unreadable.')
  }
  children.sort((left, right) => compareText(left.name, right.name))
  if (children.length === 0) throw new SafeFailure('Authored spell entries directory is empty.')
  const entries = []
  for (const child of children) {
    if (!child.isFile() || !child.name.endsWith('.json')) {
      throw new SafeFailure('Authored spell entries must be regular SLUG.json files.')
    }
    const slug = child.name.slice(0, -'.json'.length)
    if (!SLUG_TOKEN.test(slug)) throw new SafeFailure('Authored entry filename is not a valid slug.')
    const file = join(ENTRIES_DIR, child.name)
    let rawBytes
    let rawText
    let parsed
    try {
      rawBytes = await readFile(file)
      rawText = rawBytes.toString('utf8')
      parsed = JSON.parse(rawText)
    } catch {
      throw new SafeFailure(`Authored entry ${slug}.json is not valid UTF-8 JSON.`)
    }
    if (!isRecord(parsed)) throw new SafeFailure(`Authored entry ${slug}.json must be an object.`)
    entries.push({ slug, rawBytes, rawText, entry: parsed })
  }
  return entries
}

function findPlaceholders(text) {
  return new Set(text.match(PLACEHOLDER_PATTERN) ?? [])
}

function validatePlaceholders(entries) {
  const issues = []
  for (const item of entries) {
    const found = findPlaceholders(item.rawText)
    const hold = RELEASE_HOLDS.get(item.slug)
    if (hold) {
      for (const token of found) {
        if (!hold.allowedPlaceholders.has(token)) {
          issues.push({
            label: `entries/spells/${item.slug}.json`,
            path: '$',
            issue: `unexpected placeholder (${hold.reason} is the only allowed hold)`,
          })
        }
      }
    } else if (found.size !== 0) {
      issues.push({
        label: `entries/spells/${item.slug}.json`,
        path: '$',
        issue: 'unresolved placeholder is not allowed in a release entry',
      })
    }
  }
  if (issues.length !== 0) throw new IssueFailure(issues)
}

async function verifyPdfDigest(pdfPath) {
  let pdfBytes
  try {
    pdfBytes = await readFile(pdfPath)
  } catch {
    throw new SafeFailure('SRD PDF could not be read.')
  }
  let metadata
  try {
    metadata = JSON.parse(await readFile(METADATA_PATH, 'utf8'))
  } catch {
    throw new SafeFailure('Edition metadata could not be read.')
  }
  if (!isRecord(metadata) || typeof metadata.sha256 !== 'string') {
    throw new SafeFailure('Edition metadata is missing its pinned PDF sha256.')
  }
  const actual = sha256(pdfBytes)
  if (actual !== metadata.sha256) throw new SafeFailure('SRD PDF digest does not match edition metadata.')
  if (actual !== OFFICIAL_SRD_SHA256) throw new SafeFailure('SRD PDF digest does not match the pinned official hash.')
}

function isPrivatePromptOrDevBlock(block) {
  if (!isRecord(block)) return false
  const visibility = block.flags_visibility
  if (typeof visibility !== 'number' || !Number.isSafeInteger(visibility)) return false
  return (visibility & PROMPT_FOR_AI_VISIBILITY) !== 0 || (visibility & DEV_VISIBILITY) !== 0
}

// Remove only private prompt/dev content blocks from canonical game data,
// recursively through nested objects/arrays such as embedded grantedAbility.
function stripPrivateContentBlocks(value) {
  if (Array.isArray(value)) return value.map(stripPrivateContentBlocks)
  if (!isRecord(value)) return value
  const out = {}
  for (const [key, child] of Object.entries(value)) {
    if (key === 'contents' && Array.isArray(child)) {
      out[key] = child.filter(block => !isPrivatePromptOrDevBlock(block)).map(stripPrivateContentBlocks)
    } else {
      out[key] = stripPrivateContentBlocks(child)
    }
  }
  return out
}

function normalizeCanonicalEntry(rawEntry) {
  let normalized
  try {
    normalized = JSON.parse(JSON.stringify(rawEntry))
  } catch {
    throw new SafeFailure('Canonical spell module entry is not JSON-serializable.')
  }
  if (!isRecord(normalized)) throw new SafeFailure('Canonical spell module entry must be an object.')
  return stripPrivateContentBlocks(normalized)
}

async function importCanonicalEntry(workspace, slug) {
  const modulePath = join(workspace, 'content', 'src', 'abilities', 'entries', 'spells', slug, 'index.ts')
  let mod
  try {
    mod = await import(pathToFileURL(modulePath).href)
  } catch {
    throw new SafeFailure(`Cannot import the canonical TypeScript module for ${slug}.`)
  }
  const candidates = Object.values(mod).filter(
    candidate =>
      isRecord(candidate) &&
      candidate.slug === slug &&
      (candidate._kind === undefined || candidate._kind === 'ability'),
  )
  if (candidates.length !== 1) {
    throw new SafeFailure(`Canonical module for ${slug} must export exactly one ability entry with its slug.`)
  }
  return normalizeCanonicalEntry(candidates[0])
}

function addIssue(issues, label, path, issue) {
  issues.push({ label, path, issue })
}

function diffValues(expected, actual, path, label, issues) {
  if (Object.is(expected, actual)) return
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual)) {
      addIssue(issues, label, path, `expected array, got ${typeName(actual)}`)
      return
    }
    if (expected.length !== actual.length) {
      addIssue(issues, label, path, `array length mismatch (expected ${expected.length}, got ${actual.length})`)
    }
    const max = Math.max(expected.length, actual.length)
    for (let index = 0; index < max; index++) {
      const childPath = `${path}[${index}]`
      if (index >= actual.length) addIssue(issues, label, childPath, 'missing array element')
      else if (index >= expected.length) addIssue(issues, label, childPath, 'extra array element')
      else diffValues(expected[index], actual[index], childPath, label, issues)
    }
    return
  }
  if (isRecord(expected)) {
    if (!isRecord(actual)) {
      addIssue(issues, label, path, `expected object, got ${typeName(actual)}`)
      return
    }
    for (const key of Object.keys(expected).sort(compareText)) {
      const childPath = `${path}.${key}`
      if (!Object.hasOwn(actual, key)) addIssue(issues, label, childPath, 'missing field')
      else diffValues(expected[key], actual[key], childPath, label, issues)
    }
    for (const key of Object.keys(actual).sort(compareText)) {
      if (!Object.hasOwn(expected, key)) addIssue(issues, label, `${path}.${key}`, 'extra field')
    }
    return
  }
  if (typeof expected !== typeof actual) {
    addIssue(issues, label, path, `type mismatch (expected ${typeName(expected)}, got ${typeName(actual)})`)
    return
  }
  if (typeof expected === 'number') {
    addIssue(issues, label, path, 'numeric value mismatch')
    return
  }
  if (typeof expected === 'string') {
    addIssue(issues, label, path, 'text value mismatch')
    return
  }
  addIssue(issues, label, path, 'value mismatch')
}

function compareAuthoredEntry(slug, actual, expectedCanonical, issues) {
  const label = `entries/spells/${slug}.json`
  if (isRecord(expectedCanonical) && Object.hasOwn(expectedCanonical, '_kind')) {
    if (!Object.hasOwn(actual, 'kind')) addIssue(issues, label, '$.kind', 'missing field')
    else if (actual.kind !== expectedCanonical._kind) addIssue(issues, label, '$.kind', 'value mismatch')
  }
  const expected = { ...expectedCanonical }
  delete expected._kind
  for (const key of Object.keys(expected).sort(compareText)) {
    const path = `$.${key}`
    if (!Object.hasOwn(actual, key)) addIssue(issues, label, path, 'missing field')
    else diffValues(expected[key], actual[key], path, label, issues)
  }
  const allowed = new Set([...Object.keys(expected), ...ENVELOPE_META_KEYS])
  for (const key of Object.keys(actual).sort(compareText)) {
    if (!allowed.has(key)) addIssue(issues, label, `$.${key}`, 'extra field')
  }
}

async function listFiles(root, prefix = '') {
  const current = prefix === '' ? root : join(root, ...prefix.split('/'))
  const children = await readdir(current, { withFileTypes: true })
  children.sort((left, right) => compareText(left.name, right.name))
  const rows = []
  for (const child of children) {
    const path = prefix === '' ? child.name : `${prefix}/${child.name}`
    if (child.isDirectory()) rows.push(...(await listFiles(root, path)))
    else if (child.isFile()) rows.push(path)
    else throw new SafeFailure('Generated release output contains an unsupported file type.')
  }
  return rows
}

async function buildRelease(eligibleEntries, tempRoot) {
  const input = join(tempRoot, 'input')
  const first = join(tempRoot, 'build-first')
  const second = join(tempRoot, 'build-second')
  await mkdir(input, { recursive: true })
  for (const item of eligibleEntries) {
    await writeFile(join(input, `${item.slug}.json`), item.rawBytes)
  }
  for (const out of [first, second]) {
    runBun(BUILD_SCRIPT, ['--out', out, '--source', input, '--scope', RELEASE_SCOPE], {
      cwd: HERE,
      label: 'build-addressables.mjs',
    })
  }
  const firstPaths = await listFiles(first)
  const secondPaths = await listFiles(second)
  if (firstPaths.length !== secondPaths.length) {
    throw new SafeFailure('Two release builds produced different file counts.')
  }
  for (let index = 0; index < firstPaths.length; index++) {
    if (firstPaths[index] !== secondPaths[index]) {
      throw new SafeFailure(`Two release builds differed in file order at index ${index}.`)
    }
    const left = await readFile(join(first, ...firstPaths[index].split('/')))
    const right = await readFile(join(second, ...secondPaths[index].split('/')))
    if (!left.equals(right)) {
      throw new SafeFailure(`Two release builds differed in deterministic output at ${firstPaths[index]}.`)
    }
  }
  return { first, firstPaths }
}

function parseRuntimePayload(slug, bytes) {
  const text = bytes.toString('utf8')
  const match = /^---\n([^\n]+)\n---\n$/.exec(text)
  if (!match) throw new SafeFailure(`Emitted payload for ${slug} does not use the Markdown frontmatter envelope.`)
  let payload
  try {
    payload = JSON.parse(match[1])
  } catch {
    throw new SafeFailure(`Emitted payload for ${slug} has invalid JSON frontmatter.`)
  }
  if (!isRecord(payload)) throw new SafeFailure(`Emitted payload for ${slug} must be an object.`)
  return payload
}

async function validateEmittedPayloads(buildDir, eligibleEntries, canonicalBySlug) {
  const issues = []
  const cataloguePath = join(buildDir, 'entry-packages', RELEASE_SCOPE, 'catalogue.json')
  let catalogue
  try {
    catalogue = JSON.parse(await readFile(cataloguePath, 'utf8'))
  } catch {
    throw new SafeFailure('Generated release catalogue is missing or invalid JSON.')
  }
  if (!isRecord(catalogue) || catalogue.schema !== 1 || catalogue.scope !== RELEASE_SCOPE || !Array.isArray(catalogue.entries)) {
    throw new SafeFailure('Generated release catalogue does not match the addressable schema.')
  }
  const eligibleSlugs = eligibleEntries.map(item => item.slug).sort(compareText)
  const records = catalogue.entries
  if (records.length !== eligibleSlugs.length) {
    addIssue(issues, 'entry-packages/public-spells/catalogue.json', '$.entries', 'catalogue entry count mismatch')
  }
  const catalogueSlugs = records
    .map(record => (isRecord(record) && typeof record.slug === 'string' ? record.slug : ''))
    .sort(compareText)
  if (catalogueSlugs.length !== eligibleSlugs.length || catalogueSlugs.some((slug, index) => slug !== eligibleSlugs[index])) {
    addIssue(issues, 'entry-packages/public-spells/catalogue.json', '$.entries', 'catalogue slugs differ from eligible entries')
  }
  for (const slug of eligibleSlugs) {
    if (RELEASE_HOLDS.has(slug)) addIssue(issues, 'entry-packages/public-spells/catalogue.json', '$.entries', 'held entry was emitted')
  }
  const expectedArtifactPaths = eligibleSlugs.map(slug => `entry-packages/${RELEASE_SCOPE}/spells/${slug}.ability.md`)
  const allFiles = await listFiles(buildDir)
  const artifactPaths = allFiles.filter(path => path.endsWith('.ability.md')).sort(compareText)
  if (artifactPaths.length !== expectedArtifactPaths.length || artifactPaths.some((path, index) => path !== expectedArtifactPaths[index])) {
    addIssue(issues, `entry-packages/${RELEASE_SCOPE}`, '$', 'emitted payload file set differs from eligible entries')
  }

  const workspacePath = canonicalBySlug.workspace
  for (const item of eligibleEntries) {
    const slug = item.slug
    const expectedEntry = canonicalBySlug.entries.get(slug)
    const artifactPath = `entry-packages/${RELEASE_SCOPE}/spells/${slug}.ability.md`
    const artifactFile = join(buildDir, ...artifactPath.split('/'))
    let bytes
    try {
      bytes = await readFile(artifactFile)
    } catch {
      addIssue(issues, artifactPath, '$', 'emitted payload file is missing')
      continue
    }
    if (findPlaceholders(bytes.toString('utf8')).size !== 0) {
      addIssue(issues, artifactPath, '$', 'emitted payload contains an unresolved placeholder')
    }
    if (workspacePath.length > 1 && bytes.includes(Buffer.from(workspacePath))) {
      addIssue(issues, artifactPath, '$', 'emitted payload embeds a local input path')
    }
    let payload
    try {
      payload = parseRuntimePayload(slug, bytes)
    } catch (error) {
      if (error instanceof SafeFailure) {
        addIssue(issues, artifactPath, '$', error.message)
        continue
      }
      throw error
    }
    const expectedPayload = { schemaVersion: 1, entry: expectedEntry }
    diffValues(expectedPayload, payload, '$', artifactPath, issues)
  }
  const catalogueBytes = await readFile(cataloguePath)
  if (findPlaceholders(catalogueBytes.toString('utf8')).size !== 0) {
    addIssue(issues, `entry-packages/${RELEASE_SCOPE}/catalogue.json`, '$', 'catalogue contains an unresolved placeholder')
  }
  if (workspacePath.length > 1 && catalogueBytes.includes(Buffer.from(workspacePath))) {
    addIssue(issues, `entry-packages/${RELEASE_SCOPE}/catalogue.json`, '$', 'catalogue embeds a local input path')
  }
  if (issues.length !== 0) throw new IssueFailure(issues)
}

async function copyBuildToOutput(buildDir, out) {
  const files = await listFiles(buildDir)
  await mkdir(out, { recursive: true })
  for (const path of files) {
    const source = join(buildDir, ...path.split('/'))
    const target = join(out, ...path.split('/'))
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, await readFile(source))
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  await ensureDirectory(args.workspace, 'Game workspace')
  await ensureFile(args.pdf, 'SRD PDF')
  await ensureFreshOutputDirectory(args.out, args.workspace)

  runBun(CHECK_SCRIPT, [], { cwd: HERE, label: 'check.mjs' })
  await verifyPdfDigest(args.pdf)

  const entries = await readAuthoredEntries()
  validatePlaceholders(entries)

  const canonicalIssues = []
  const canonicalEntries = new Map()
  const canonicalBySlug = { workspace: args.workspace, entries: canonicalEntries }
  for (const item of entries) {
    const expected = await importCanonicalEntry(args.workspace, item.slug)
    canonicalEntries.set(item.slug, expected)
    compareAuthoredEntry(item.slug, item.entry, expected, canonicalIssues)
  }
  if (canonicalIssues.length !== 0) throw new IssueFailure(canonicalIssues)

  const eligibleEntries = entries.filter(item => !RELEASE_HOLDS.has(item.slug))
  if (eligibleEntries.length === 0) throw new SafeFailure('No eligible entries remain after applying the release hold list.')
  for (const held of RELEASE_HOLDS.keys()) {
    if (!entries.some(item => item.slug === held)) {
      throw new SafeFailure('The documented release hold list names an entry that is not present.')
    }
  }

  const tempRoot = await mkdtemp(join(tmpdir(), 'orc-release-check-'))
  try {
    const { first, firstPaths } = await buildRelease(eligibleEntries, tempRoot)
    for (const path of firstPaths) {
      const bytes = await readFile(join(first, ...path.split('/')))
      for (const forbidden of [args.workspace, args.pdf].filter(value => value.length > 1)) {
        if (bytes.includes(Buffer.from(forbidden))) {
          throw new SafeFailure('Generated release output embeds a local input path.')
        }
      }
    }

    await validateEmittedPayloads(first, eligibleEntries, canonicalBySlug)

    let coreExists = false
    try {
      const coreInfo = await stat(join(args.workspace, 'core'))
      coreExists = coreInfo.isDirectory()
    } catch {
      coreExists = false
    }
    if (!coreExists) throw new SafeFailure('Game workspace is missing its core directory.')
    runBun(LOADER_SMOKE_SCRIPT, [first, args.workspace], {
      cwd: join(args.workspace, 'core'),
      label: 'addressables/loader-smoke.mjs',
    })

    await copyBuildToOutput(first, args.out)
  } finally {
    await rm(tempRoot, { recursive: true, force: true })
  }

  console.log(
    `PASS: release check passed (${entries.length} authored entries, ${eligibleEntries.length} emitted; check.mjs, PDF digest, deterministic builds, loader smoke, and deep runtime parity).`,
  )
}

try {
  await main()
} catch (error) {
  if (error instanceof IssueFailure) {
    console.error(`FAIL: ${error.issues.length} field-level issue(s) found (no game data printed).`)
    for (const issue of error.issues) {
      console.error(`- ${issue.label}:${issue.path}: ${issue.issue}`)
    }
  } else if (error instanceof SafeFailure) {
    console.error(`FAIL: ${error.message}`)
  } else {
    console.error('FAIL: release check could not complete (unexpected error).')
  }
  process.exitCode = 1
}
