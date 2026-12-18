#!/usr/bin/env node
// Deterministic public entry-package builder for ORC-compatible addressable
// Markdown entries. No dependencies outside Node's standard library.

import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ENTRY_ROOT = 'entry-packages'
const SCOPE_TOKEN = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/
const SLUG_TOKEN = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/
const VISIBILITY_PUBLIC = 1 << 0
const VISIBILITY_GM_READ_OUTLOUD = 1 << 10
const VISIBILITY_PLAYER = 1 << 1
const VISIBILITY_GAMEMASTER = 1 << 2
const VISIBILITY_CALCULATED_OWNERSHIP = 1 << 3
const VISIBILITY_OBSCURED = 1 << 4
const VISIBILITY_FALSE_POSITIVE = 1 << 5
const VISIBILITY_SHOWABLE = 1 << 11
const VISIBILITY_PROMPT_FOR_AI = 1 << 12
const VISIBILITY_DEV = 1 << 15
const ALLOWED_VISIBILITY = VISIBILITY_PUBLIC | VISIBILITY_GM_READ_OUTLOUD
const FORBIDDEN_VISIBILITY =
  VISIBILITY_PLAYER |
  VISIBILITY_GAMEMASTER |
  VISIBILITY_CALCULATED_OWNERSHIP |
  VISIBILITY_OBSCURED |
  VISIBILITY_FALSE_POSITIVE |
  VISIBILITY_SHOWABLE |
  VISIBILITY_PROMPT_FOR_AI |
  VISIBILITY_DEV

const ORC_ABILITY_REQUIRED_FIELDS = [
  'slug',
  'name',
  'desc',
  'activation',
  'range',
  'area',
  'type',
  'flags',
  'flags_extra',
  'flags_family',
  'flags_source',
  'flags_rarity',
  'flags_genre',
  'flags_visibility',
  'criteria_grant',
  'criteria_usage',
  'criteria_target',
  'attributes',
  'effects',
  'contents',
]
const ORC_ABILITY_OPTIONAL_FIELDS = ['grantSourceIds', 'startingKit', 'relationships']


function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function compareText(left, right) {
  return left < right ? -1 : left > right ? 1 : 0
}

function canonicalValue(value) {
  if (Array.isArray(value)) return value.map(canonicalValue)
  if (value !== null && typeof value === 'object') {
    const out = {}
    for (const key of Object.keys(value).sort(compareText)) out[key] = canonicalValue(value[key])
    return out
  }
  return value
}

function publicVisibility(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && (value & ~ALLOWED_VISIBILITY) === 0 && (value & VISIBILITY_PUBLIC) !== 0 && (value & FORBIDDEN_VISIBILITY) === 0
}

function assertPublicContents(value, path) {
  if (value === null || typeof value !== 'object') return
  if (Array.isArray(value)) {
    for (const [index, child] of value.entries()) assertPublicContents(child, `${path}[${index}]`)
    return
  }
  if (Object.hasOwn(value, 'contents')) {
    if (!Array.isArray(value.contents)) throw new Error(`${path}.contents must be an array`)
    for (const [index, content] of value.contents.entries()) {
      if (content === null || typeof content !== 'object' || Array.isArray(content)) {
        throw new Error(`${path}.contents[${index}] must be an object`)
      }
      if (!publicVisibility(content.flags_visibility)) {
        throw new Error(`${path}.contents[${index}].flags_visibility must contain only guest-public visibility flags`)
      }
    }
  }
  for (const [key, child] of Object.entries(value)) {
    if (key !== 'contents') assertPublicContents(child, `${path}.${key}`)
  }
}

function packagePath(scope, slug) {
  return `${ENTRY_ROOT}/${scope}/spells/${slug}.ability.md`
}

function defaultEntryFor(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('Entry JSON must be an object')
  if (value.schemaVersion !== 1) throw new Error('Entry JSON must declare schemaVersion 1')
  const kind = value._kind ?? value.kind
  if (kind !== 'ability') throw new Error(`Unsupported entry kind ${String(kind)}`)
  const clean = { _kind: 'ability' }
  for (const key of ORC_ABILITY_REQUIRED_FIELDS) {
    if (!Object.hasOwn(value, key)) throw new Error(`Entry is missing required ORC ability field ${key}`)
    clean[key] = value[key]
  }
  for (const key of ORC_ABILITY_OPTIONAL_FIELDS) {
    if (Object.hasOwn(value, key)) clean[key] = value[key]
  }
  if (typeof clean.slug !== 'string' || !SLUG_TOKEN.test(clean.slug)) throw new Error('Entry slug must be a lowercase token')
  if (JSON.stringify(clean).length > 16 * 1024 * 1024) throw new Error('Entry JSON exceeds the supported public package size')
  if (!publicVisibility(clean.flags_visibility)) throw new Error('Entry flags_visibility must be guest-public')
  assertPublicContents(clean, 'entry')
  return canonicalValue(clean)
}

async function readSourceEntries(sourceDir) {
  let info
  try {
    info = await stat(sourceDir)
  } catch {
    throw new Error(`Entry source directory is missing: ${sourceDir}`)
  }
  if (!info.isDirectory()) throw new Error(`Entry source is not a directory: ${sourceDir}`)
  const files = (await readdir(sourceDir, { withFileTypes: true }))
    .filter(child => !child.name.startsWith('.'))
    .sort((left, right) => compareText(left.name, right.name))
  if (files.length === 0) throw new Error(`Entry source directory is empty: ${sourceDir}`)
  const entries = new Map()
  for (const child of files) {
    if (!child.isFile() || !child.name.endsWith('.json')) {
      throw new Error(`Unsupported source entry ${child.name}: expected regular SLUG.json files`)
    }
    const slug = child.name.slice(0, -'.json'.length)
    if (!SLUG_TOKEN.test(slug)) throw new Error(`Invalid entry filename: ${child.name}`)
    const bytes = await readFile(join(sourceDir, child.name))
    let parsed
    try {
      parsed = JSON.parse(bytes.toString('utf8'))
    } catch (error) {
      throw new Error(`${child.name}: invalid JSON (${error instanceof Error ? error.message : String(error)})`)
    }
    const entry = defaultEntryFor(parsed)
    if (entry.slug !== slug) throw new Error(`${child.name}: filename slug differs from entry.slug ${entry.slug}`)
    if (entries.has(entry.slug)) throw new Error(`Duplicate entry slug ${entry.slug}`)
    const dependencies = (parsed.links ?? []).filter(link => link.resolution !== 'embedded').map(link => {
      if (link.resolution !== 'entries/spells/' + link.target + '.json' || !SLUG_TOKEN.test(link.target)) {
        throw Error('Invalid spell link on ' + slug)
      }
      // An effect may refer to another spell at use time.
      return { id: link.target, kind: 'ability', timing: 2 }
    })
    entries.set(entry.slug, { entry, dependencies })
  }
  return entries
}

async function listOutputFiles(root, relativePath = '') {
  const current = relativePath === '' ? root : join(root, relativePath)
  const children = await readdir(current, { withFileTypes: true })
  const files = []
  for (const child of children.sort((left, right) => compareText(left.name, right.name))) {
    const path = relativePath === '' ? child.name : `${relativePath}/${child.name}`
    if (child.isDirectory()) files.push(...(await listOutputFiles(root, path)))
    else if (child.isFile()) files.push(path)
    else throw new Error(`Unsupported output entry ${path}`)
  }
  return files
}

export async function buildAddressablePackage({ source, out, scope = 'public-spells' }) {
  if (!SCOPE_TOKEN.test(scope)) throw new Error(`Invalid package scope: ${scope}`)
  if (!out) throw new Error('An external output directory is required')
  const outAbs = resolve(out)
  const repoAbs = resolve(HERE)
  const rel = relative(repoAbs, outAbs)
  if (rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel))) {
    throw new Error('Build output must be outside the public repository')
  }
  const entries = await readSourceEntries(resolve(source))
  if (entries.size === 0) throw new Error('No entries to package')

  const manifest = new Map()
  const records = []
  for (const slug of [...entries.keys()].sort(compareText)) {
    const { entry, dependencies } = entries.get(slug)
    for (const dependency of dependencies) {
      if (!entries.has(dependency.id)) throw Error('Unresolved dependency: ' + dependency.id)
    }
    const frontmatter = JSON.stringify({ schemaVersion: 1, entry })
    const markdown = `---\n${frontmatter}\n---\n`
    const bytes = Buffer.from(markdown, 'utf8')
    const path = packagePath(scope, slug)
    manifest.set(path, bytes)
    records.push({
      id: slug,
      kind: 'ability',
      slug,
      path,
      schemaVersion: 1,
      sha256: sha256(bytes),
      aliases: [],
      dependencies,
    })
  }
  const catalogue = { schema: 1, scope, entries: records }
  const cataloguePath = `${ENTRY_ROOT}/${scope}/catalogue.json`
  const catalogueBytes = Buffer.from(`${JSON.stringify(catalogue)}\n`, 'utf8')
  manifest.set(cataloguePath, catalogueBytes)

  const written = []
  for (const [path, bytes] of manifest) {
    const target = join(outAbs, ...path.split('/'))
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, bytes)
    written.push({ path, sha256: sha256(bytes), size: bytes.byteLength })
  }
  return { scope, out: outAbs, files: written, cataloguePath }
}

export async function buildAddressablePackages(packages, out) {
  if (!Array.isArray(packages) || packages.length === 0) throw new Error('At least one package is required')
  const seen = new Set()
  const results = []
  for (const pkg of packages) {
    if (seen.has(pkg.scope)) throw new Error(`Duplicate package scope: ${pkg.scope}`)
    seen.add(pkg.scope)
    results.push(await buildAddressablePackage({ ...pkg, out }))
  }
  return results
}

function parseArgs(argv) {
  const args = { packages: [] }
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index]
    const value = () => {
      const next = argv[++index]
      if (next === undefined || next.startsWith('--')) throw new Error(`Missing value for ${token}`)
      return next
    }
    if (token === '--out') args.out = value()
    else if (token === '--source') args.source = value()
    else if (token === '--scope') args.scope = value()
    else if (token === '--workspace') args.workspace = value()
    else if (token === '--package') {
      const raw = value()
      const eq = raw.indexOf('=')
      if (eq <= 0 || eq === raw.length - 1) throw new Error('--package expects scope=relative-or-absolute-source-dir')
      args.packages.push({ scope: raw.slice(0, eq), source: raw.slice(eq + 1) })
    } else throw new Error(`Unknown argument: ${token}`)
  }
  if (!args.out) throw new Error('Usage: node build-addressables.mjs --out <external-temp-dir> [--source entries/spells] [--scope public-spells] [--package scope=dir ...] [--workspace <local-game-workspace>]')
  if (args.packages.length > 0 && (args.source !== undefined || args.scope !== undefined)) {
    throw new Error('Use either --source/--scope or one or more --package arguments, not both')
  }
  if (args.packages.length === 0) {
    args.packages.push({ scope: args.scope ?? 'public-spells', source: args.source ?? join(HERE, 'entries', 'spells') })
  } else {
    args.packages = args.packages.map(pkg => ({
      scope: pkg.scope,
      source: isAbsolute(pkg.source) ? pkg.source : resolve(HERE, pkg.source),
    }))
  }
  return args
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const results = await buildAddressablePackages(args.packages, args.out)
  for (const result of results) {
    console.log(`Built ${result.scope}: ${result.files.length} file(s) in ${result.out}`)
  }
  if (args.workspace !== undefined) {
    if (!existsSync(join(args.workspace, 'core', 'src', 'assets', 'content', 'addressable', 'loader.ts'))) {
      throw new Error('Workspace argument does not contain core/src/assets/content/addressable/loader.ts')
    }
    const smoke = join(HERE, 'addressables', 'loader-smoke.mjs')
    const child = spawnSync('bun', [smoke, resolve(args.out), resolve(args.workspace)], {
      cwd: join(resolve(args.workspace), 'core'),
      encoding: 'utf8',
      stdio: 'inherit',
    })
    if (child.error) throw child.error
    if (child.status !== 0) throw new Error(`Loader smoke test failed with exit code ${child.status}`)
  }
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
