#!/usr/bin/env bun
// Real loader smoke test. Run with Bun from the local ORC workspace:
//   bun addressables/loader-smoke.mjs <build-output-dir> <workspace-dir>
// Reads only the generated output and the workspace modules; it never writes
// to the game workspace and never uses the network.

import { isDeepStrictEqual } from 'node:util'
import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [outArg, workspaceArg] = process.argv.slice(2)
if (!outArg || !workspaceArg) throw new Error('Usage: bun loader-smoke.mjs <build-output-dir> <workspace-dir>')
const out = resolve(outArg)
const workspace = resolve(workspaceArg)
const url = path => pathToFileURL(join(workspace, ...path.split('/'))).href

const { ContentCatalog } = await import(url('core/src/assets/content/catalog.ts'))
const { EAddressableEntryDenial, openAddressableEntryPackage } = await import(url('core/src/assets/content/addressable/loader.ts'))
const { EContentAssetKind } = await import(url('core/src/assets/content/types/index.ts'))
const { EContentOriginKind } = await import(url('core/src/assets/content/flags/index.ts'))

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

async function filesUnder(root, relative = '') {
  const dir = relative === '' ? root : join(root, ...relative.split('/'))
  const rows = []
  for (const child of await readdir(dir, { withFileTypes: true })) {
    const path = relative === '' ? child.name : `${relative}/${child.name}`
    if (child.isDirectory()) rows.push(...(await filesUnder(root, path)))
    else if (child.isFile()) rows.push(path)
    else throw new Error(`Unsupported output file: ${path}`)
  }
  return rows.sort()
}

const paths = await filesUnder(out)
const files = new Map()
for (const path of paths) files.set(path, await readFile(join(out, ...path.split('/'))))

const scopes = [...new Set(paths.map(path => /^entry-packages\/([^/]+)\//.exec(path)?.[1]).filter(Boolean))]
if (scopes.length === 0) throw new Error('No entry-packages catalogue found in output')

const assets = []
for (const path of paths) {
  const bytes = files.get(path)
  assets.push({
    id: path,
    path,
    kind: EContentAssetKind.Data,
    group: 'entry-packages',
    size: bytes.byteLength,
    sha256: sha256(bytes),
    mime: path.endsWith('.md') ? 'text/markdown' : 'application/json',
    priority: 100,
    source: path,
    transform: 'identity-v1',
    variants: [],
  })
}
const totalBytes = assets.reduce((sum, asset) => sum + asset.size, 0)
const contentId = `c-${sha256(Buffer.from(JSON.stringify(assets.map(asset => [asset.path, asset.sha256])))).slice(0, 16)}`
const origin = 'http://loader-smoke.invalid'
const catalog = new ContentCatalog(
  {
    schema: 1,
    contentId,
    generatedAt: '2026-01-01T00:00:00Z',
    count: assets.length,
    totalBytes,
    groups: [{ id: 'entry-packages', label: 'Entry packages', assets: assets.length, bytes: totalBytes, priority: 100 }],
    assets,
  },
  origin,
)

const served = new Map()
for (const path of paths) served.set(`/content/${contentId}/assets/${path}`, files.get(path))

function deliveryFor(fetchOverride) {
  const stored = new Map()
  return {
    origins: [{ id: 'local', kind: EContentOriginKind.Local, base: origin }],
    digest: async bytes => sha256(bytes),
    fetch: async requestUrl => {
      const path = new URL(requestUrl).pathname
      const bytes = fetchOverride ? fetchOverride(path, served.get(path)) : served.get(path)
      return {
        isOk: bytes !== undefined,
        status: bytes === undefined ? 404 : 200,
        blob: bytes === undefined ? null : new Blob([bytes]),
        cacheControl: 'public, immutable',
        message: '',
      }
    },
    read: async key => stored.get(key) ?? null,
    store: async (key, blob) => {
      stored.set(key, blob)
    },
  }
}

const allowed = /^[a-z0-9]+(?:[-_][a-z0-9]+)*(?:\/[a-z0-9]+(?:[-_][a-z0-9]+)*)*$/
for (const scope of scopes) {
  const catalogue = JSON.parse(files.get(`entry-packages/${scope}/catalogue.json`).toString('utf8'))
  if (catalogue.schema !== 1 || catalogue.scope !== scope || !Array.isArray(catalogue.entries)) {
    throw new Error(`Invalid generated catalogue for ${scope}`)
  }
  const opened = await openAddressableEntryPackage(catalog, scope, deliveryFor())
  if (opened.denial !== EAddressableEntryDenial.None || opened.session === null) {
    throw new Error(`openAddressableEntryPackage(${scope}) denied: ${opened.denial} ${opened.message}`)
  }
  for (const record of catalogue.entries) {
    if (!allowed.test(record.id) || record.kind !== 'ability') throw new Error(`Invalid catalogue record ${record.id}`)
    const loaded = await opened.session.load(record.id, 'ability')
    if (loaded.denial !== EAddressableEntryDenial.None || loaded.entry === null) {
      throw new Error(`Loader denied ${scope}/${record.id}: ${loaded.denial} ${loaded.message}`)
    }
    const payload = JSON.parse(files.get(record.path).toString('utf8').split('\n')[1])
    const actual = JSON.parse(JSON.stringify(loaded.entry.entry))
    if (!isDeepStrictEqual(actual, payload.entry)) {
      const fields = Object.keys({...actual,...payload.entry}).filter(k => !isDeepStrictEqual(actual[k], payload.entry[k]))
      throw Error('Loaded fields changed for ' + record.id + ': ' + fields.join(', '))
    }
    const packagePrefix = `entry-packages/${scope}/`
    if (
      loaded.entry.id !== record.id ||
      loaded.entry.sha256 !== record.sha256 ||
      loaded.entry.path !== record.path.slice(packagePrefix.length) ||
      loaded.entry.entry._kind !== 'ability' ||
      loaded.entry.entry.slug !== record.slug
    ) {
      throw new Error(`Loader returned mismatched identity for ${scope}/${record.id}`)
    }
    if (loaded.dependencies.length !== 0) throw new Error(`Unexpected dependencies for ${scope}/${record.id}`)
    const wrong = await opened.session.load(record.id, 'scenario')
    if (wrong.denial !== EAddressableEntryDenial.WrongKind) throw new Error(`Wrong-kind load was not refused for ${record.id}`)
  }
  const first = catalogue.entries[0]
  if (first !== undefined) {
    const tampered = deliveryFor((path, bytes) =>
      path === `/content/${contentId}/assets/${first.path}` && bytes !== undefined ? Buffer.concat([bytes, Buffer.from(' ')]) : bytes,
    )
    const rejected = await openAddressableEntryPackage(catalog, scope, tampered)
    if (rejected.denial !== EAddressableEntryDenial.None || rejected.session === null) {
      throw Error('Expected intact catalogue before checking corrupted payload')
    }
    if (rejected.session !== null) {
      const bad = await rejected.session.load(first.id, 'ability')
      if (bad.denial !== EAddressableEntryDenial.IntegrityFailed) throw new Error('Tampered entry payload was not rejected by the loader')
    }
  }
  console.log(`Loader smoke passed: ${scope} (${catalogue.entries.length} entries)`)
}
