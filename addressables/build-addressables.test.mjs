import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

import { buildAddressablePackage, buildAddressablePackages } from '../build-addressables.mjs'

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url))
const PUBLIC = 1
const PUBLIC_READ = 1025
const PROMPT = 4096

function ability(slug, overrides = {}) {
  return {
    schemaVersion: 1,
    kind: 'ability',
    category: 'spell',
    slug,
    template: 'TEMPLATE_ABILITY__SPELL__ATTACK__RANGED',
    symbols: { type: ['CoreMechanic', 'Spell'] },
    provenance: { source: 'public-test' },
    name: { en: slug, es: slug, de: slug, fr: slug, zh: slug, jp: slug },
    desc: { en: slug, es: slug, de: slug, fr: slug, zh: slug, jp: slug },
    activation: { type: 1, cost: 1, costType: 1, condition: '' },
    range: { type: 16, distance: 9, flags: 4 },
    area: { shape: 0, size: 0, flags: 4, width: 0, height: 0 },
    type: 65,
    flags: 0,
    flags_extra: 1,
    flags_family: 16,
    flags_source: 8,
    flags_rarity: 1024,
    flags_genre: 1073741824,
    flags_visibility: PUBLIC,
    criteria_grant: [],
    criteria_usage: [],
    criteria_target: [],
    attributes: {},
    effects: [],
    contents: [{ text: { en: slug, es: slug, de: slug, fr: slug, zh: slug, jp: slug }, flags: 2, flags_visibility: PUBLIC_READ }],
    ...overrides,
  }
}

async function tempRoot() {
  return mkdtemp(join(tmpdir(), 'orc-addressables-test-'))
}

async function snapshot(root) {
  const result = new Map()
  async function walk(dir, prefix = '') {
    for (const child of (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      const rel = prefix ? `${prefix}/${child.name}` : child.name
      if (child.isDirectory()) await walk(join(dir, child.name), rel)
      else result.set(rel, await readFile(join(dir, child.name), 'utf8'))
    }
  }
  await walk(root)
  return result
}

test('builds deterministic ORC-compatible catalogue and projected Markdown payloads', async () => {
  const root = await tempRoot()
  try {
    const source = join(root, 'source')
    const first = join(root, 'first')
    const second = join(root, 'second')
    await mkdir(source)
    await writeFile(join(source, 'zeta.json'), `${JSON.stringify(ability('zeta'))}\n`)
    await writeFile(join(source, 'alpha.json'), `${JSON.stringify(ability('alpha', { derivedFrom: 'base', links: [] }))}\n`)

    const result = await buildAddressablePackage({ source, scope: 'test-scope', out: first })
    assert.equal(result.files.length, 3)
    await buildAddressablePackage({ source, scope: 'test-scope', out: second })
    assert.deepEqual(await snapshot(first), await snapshot(second))

    const catalogue = JSON.parse(await readFile(join(first, 'entry-packages/test-scope/catalogue.json'), 'utf8'))
    assert.equal(catalogue.schema, 1)
    assert.equal(catalogue.scope, 'test-scope')
    assert.deepEqual(catalogue.entries.map(row => row.id), ['alpha', 'zeta'])
    for (const row of catalogue.entries) {
      assert.equal(row.kind, 'ability')
      assert.equal(row.path, `entry-packages/test-scope/spells/${row.slug}.ability.md`)
      assert.equal(row.schemaVersion, 1)
      assert.deepEqual(row.dependencies, [])
    }

    const payload = await readFile(join(first, catalogue.entries[0].path), 'utf8')
    assert.match(payload, /^---\n\{.*\}\n---\n$/s)
    const frontmatter = JSON.parse(payload.split('\n')[1])
    assert.equal(frontmatter.schemaVersion, 1)
    assert.equal(frontmatter.entry._kind, 'ability')
    assert.equal(frontmatter.entry.slug, 'alpha')
    assert.equal(Object.hasOwn(frontmatter.entry, 'kind'), false)
    assert.equal(Object.hasOwn(frontmatter.entry, 'category'), false)
    assert.equal(Object.hasOwn(frontmatter.entry, 'template'), false)
    assert.equal(Object.hasOwn(frontmatter.entry, 'provenance'), false)
    assert.equal(Object.hasOwn(frontmatter.entry, 'derivedFrom'), false)
    assert.equal(payload.includes(root), false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('serves multiple editions/original scopes and rejects private visibility and in-repo output', async () => {
  const root = await tempRoot()
  try {
    const sourceA = join(root, 'edition-a')
    const sourceB = join(root, 'originals')
    const out = join(root, 'out')
    await mkdir(sourceA)
    await mkdir(sourceB)
    await writeFile(join(sourceA, 'shared.json'), JSON.stringify(ability('shared')))
    await writeFile(join(sourceB, 'shared.json'), JSON.stringify(ability('shared')))
    await writeFile(join(sourceB, 'original.json'), JSON.stringify(ability('original')))

    await buildAddressablePackages(
      [
        { scope: 'edition-a', source: sourceA },
        { scope: 'originals', source: sourceB },
      ],
      out,
    )
    const a = JSON.parse(await readFile(join(out, 'entry-packages/edition-a/catalogue.json'), 'utf8'))
    const b = JSON.parse(await readFile(join(out, 'entry-packages/originals/catalogue.json'), 'utf8'))
    assert.deepEqual(a.entries.map(row => row.path), ['entry-packages/edition-a/spells/shared.ability.md'])
    assert.deepEqual(b.entries.map(row => row.path), [
      'entry-packages/originals/spells/original.ability.md',
      'entry-packages/originals/spells/shared.ability.md',
    ])

    const privateSource = join(root, 'private')
    await mkdir(privateSource)
    await writeFile(
      join(privateSource, 'hidden.json'),
      JSON.stringify(
        ability('hidden', {
          contents: [{ text: { en: 'x', es: 'x', de: 'x', fr: 'x', zh: 'x', jp: 'x' }, flags: 2, flags_visibility: PUBLIC_READ | PROMPT }],
        }),
      ),
    )
    await assert.rejects(buildAddressablePackage({ source: privateSource, scope: 'private', out: join(root, 'private-out') }), /guest-public visibility/)
    await assert.rejects(buildAddressablePackage({ source: sourceA, scope: 'edition-a', out: join(REPO_ROOT, 'nested-out') }), /outside the public repository/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('resolves on-use spell links and rejects missing siblings', async () => {
  const root = await tempRoot()
  try {
    const source = join(root, 'source')
    await mkdir(source)
    const links = [{relation:'targetsAbility', target:'bolt', resolution:'entries/spells/bolt.json'}]
    await writeFile(join(source,'ward.json'), JSON.stringify(ability('ward',{links})))
    await assert.rejects(buildAddressablePackage({source, out:join(root,'bad')}), /Unresolved dependency/)
    await writeFile(join(source,'bolt.json'), JSON.stringify(ability('bolt')))
    const out = join(root,'good')
    const result = await buildAddressablePackage({source, out})
    const catalog = JSON.parse(await readFile(join(out,result.cataloguePath),'utf8'))
    assert.deepEqual(catalog.entries.find(row=>row.slug==='ward').dependencies,
      [{id:'bolt',kind:'ability',timing:2}])
  } finally {
    await rm(root, { recursive:true, force:true })
  }
})
