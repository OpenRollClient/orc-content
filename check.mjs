import assert from 'node:assert/strict'
import {readFileSync, readdirSync} from 'node:fs'
import {
  EDITION, editionEntries,
  PUBLIC_CREDITS,
  createLibrary,
  decodeComponents,
  decodeSchool,
  entryUrl,
  validateEntry,
} from './library.mjs'
import {resolve} from './pack.mjs'

const read = path => JSON.parse(readFileSync(path, 'utf8'))
const clone = value => structuredClone(value)
const data = read('editions/5.1/spells.json')
const refs = read('editions/5.1/reference.json')
const pack = read('example.json')
const entryFiles = {}
for (const name of readdirSync('entries/spells').sort()) {
  assert.match(name, /^[a-z0-9]+(?:-[a-z0-9]+)*\.json$/)
  const slug = name.slice(0, -5)
  entryFiles[slug] = read('entries/spells/' + name)
}
const matched = editionEntries(data, Object.entries(entryFiles))
data.index = matched.index
const library = createLibrary(data, refs, matched.entries)
const ids = Object.keys(data.roster)
const paired = Object.keys(data.index)

// SRD roster and reference coverage.
assert.equal(data.edition, EDITION)
assert.equal(ids.length, 319)
assert.deepEqual(Object.keys(refs).sort(), ids.slice().sort())
for (const id of ids) {
  const ref = refs[id]
  assert.equal(id, 'srd:5.1:' + data.roster[id].toLowerCase().replace(/’/g, '').replace(/[^a-z]+/g, '-'))
  assert(ref.page >= 114 && ref.page <= 193 && typeof ref.school === 'string')
  assert(Number.isInteger(ref.level) && ref.level >= 0 && ref.level <= 9)
}

// Public SRD provenance and the minimal slug index.
assert.equal(data.source, 'https://media.wizards.com/2023/downloads/dnd/SRD_CC_v5.1.pdf')
assert.match(data.sha256, /^[0-9a-f]{64}$/)
assert.match(data.attribution, /System Reference Document 5\.1/)
assert.match(data.attribution, /Creative Commons Attribution 4\.0/)
assert.equal(Object.hasOwn(data, 'entries'), false, 'duplicate abbreviated entries must stay removed')
assert.equal(paired.length, matched.entries.size)
assert.deepEqual([...matched.entries.keys()].sort(), Object.values(data.index).sort())
assert.equal(new Set(Object.values(data.index)).size, paired.length)

for (const [sourceId, slug] of Object.entries(data.index)) {
  const entry = entryFiles[slug]
  const ref = refs[sourceId]
  assert(Object.hasOwn(data.roster, sourceId))
  assert.equal(sourceId, 'srd:5.1:' + slug)
  assert.equal(entryUrl(slug), `entries/spells/${slug}.json`)
  assert.equal(validateEntry(slug, entry), entry)
  assert.equal(entry.slug, slug)
  assert.equal(entry.schemaVersion, 1)
  assert.equal(entry.kind, 'ability')
  assert.equal(entry.category, 'spell')
  assert.equal(Object.hasOwn(entry, 'sourceId'), false, 'entry identity stays edition-neutral')
  assert.equal(Object.hasOwn(entry, 'page'), false, 'page numbers stay in the edition lookup')
  assert.equal(decodeSchool(entry.flags_family), ref.school, `${sourceId} school matches entry flags`)
  if (ref.components) {
    const expected = new Set(ref.components.split(/\s+/))
    for (const letter of decodeComponents(entry.flags_extra).split(/\s+/).filter(Boolean)) {
      assert(expected.has(letter), `${sourceId} observed component ${letter} is in the SRD reference`)
    }
  }
  assert.equal(entry.flags_visibility & 1, 1, `${sourceId} entry is public`)
  assert.equal(entry.flags_visibility & ((1 << 12) | (1 << 15)), 0)
  const credits = entry.contents.flatMap(content => content.credits ? [content.credits.slug] : [])
  assert(credits.includes('dnd-5e-srd-5-1'), `${sourceId} carries its public SRD 5.1 credit`)
  for (const slugCredit of credits) assert(Object.hasOwn(PUBLIC_CREDITS, slugCredit))
  for (const content of entry.contents) {
    assert.equal(content.flags_visibility & 1, 1, `${sourceId} content is public`)
    assert.equal(content.flags_visibility & ((1 << 12) | (1 << 15)), 0, `${sourceId} has no dev/prompt-only content`)
  }
  for (const link of entry.links) {
    if (link.resolution !== 'embedded') {
      assert.equal(link.resolution, `entries/spells/${link.target}.json`)
      assert(Object.hasOwn(entryFiles, link.target), `${sourceId} link target resolves to a sibling entry`)
    }
  }
  if (entry.derivedFrom !== undefined) {
    assert.equal(typeof entry.derivedFrom, 'string')
    assert(entry.links.some(link => link.relation === 'derivedFrom' && link.target === entry.derivedFrom))
  }
}

for (const slug of ['bless', 'hold-monster']) {
  const entry = library.entries.get(slug)
  assert.deepEqual(entry.effects, [])
  assert.throws(() => validateEntry(slug, {...entry, contents: []}))
  assert.throws(() => validateEntry(slug, {...entry, effects: [{}]}))
}
// Pack resolution returns the actual canonical entry objects.
assert.equal(resolve(pack, library).length, 2)
for (const [sourceId, slug] of Object.entries(data.index)) {
  assert.deepEqual(resolve({...pack, spells: [sourceId]}, library), [entryFiles[slug]])
}
assert.equal(resolve(pack, library)[0], library.entries.get('fireball'))
assert.equal(resolve(pack, library)[1], library.entries.get('magic-missile'))
assert.equal(library.entries.get('fireball').derivedFrom, 'cast-fireball')

// Pack negative cases.
for (const bad of [
  {edition: '5.2'},
  {spells: []},
  {spells: ['missing']},
  {spells: ['srd:5.1:aid']},
  {spells: ['fireball']},
  {spells: ['srd:5.1:fireball', 'srd:5.1:fireball']},
  {spells: [42]},
  {name: '   '},
  {note: 42},
  {extra: true},
  {spells: 'srd:5.1:fireball'},
]) {
  assert.throws(() => resolve({...pack, ...bad}, library), `pack rejection: ${JSON.stringify(bad)}`)
}
assert.throws(() => resolve(null, library))
assert.throws(() => resolve(pack, null))

// Mapping, duplicate data and missing-file negative cases.
const badData = fn => {
  const value = clone(data)
  fn(value)
  return value
}
assert.throws(() => createLibrary(badData(value => { value.entries = [] }), refs, entryFiles))
assert.throws(() => createLibrary(badData(value => { delete value.index }), refs, entryFiles))
assert.throws(() => createLibrary(badData(value => { value.index['srd:5.1:missing'] = 'missing' }), refs, entryFiles))
assert.throws(() => createLibrary(badData(value => { value.index['srd:5.1:fireball'] = '../fireball' }), refs, entryFiles))
assert.throws(() => createLibrary(badData(value => { value.index['srd:5.1:acid-arrow'] = 'fireball' }), refs, entryFiles))
assert.throws(() => {
  const missingRef = clone(refs)
  delete missingRef['srd:5.1:fireball']
  createLibrary(data, missingRef, entryFiles)
})
assert.throws(() => {
  const missingEntry = {...entryFiles}
  delete missingEntry.fireball
  createLibrary(data, refs, missingEntry)
})
assert.throws(() => createLibrary(data, refs, {...entryFiles, extra: entryFiles.fireball}))
assert.throws(() => {
  const missing = new Map(library.entries)
  missing.delete('fireball')
  resolve(pack, {...library, entries: missing})
})

// Schema and provenance negative cases.
const badEntry = (slug, fn) => {
  const entry = clone(entryFiles[slug])
  fn(entry)
  validateEntry(slug, entry)
}
assert.throws(() => badEntry('fireball', entry => { entry.schemaVersion = 2 }))
assert.throws(() => badEntry('fireball', entry => { entry.kind = 'creature' }))
assert.throws(() => badEntry('fireball', entry => { entry.category = 'item' }))
assert.throws(() => badEntry('fireball', entry => { entry.slug = 'magic-missile' }))
assert.throws(() => badEntry('fireball', entry => { entry.sourceId = 'srd:5.1:fireball' }))
assert.throws(() => badEntry('fireball', entry => { entry.page = 144 }))
assert.throws(() => badEntry('fireball', entry => { delete entry.template }))
assert.throws(() => badEntry('fireball', entry => { delete entry.name.jp }))
assert.throws(() => badEntry('fireball', entry => { delete entry.desc.es }))
assert.throws(() => badEntry('fireball', entry => { entry.flags_visibility = 4096 }))
assert.throws(() => badEntry('fireball', entry => { entry.flags_visibility = 1 | (1 << 15) }))
assert.throws(() => badEntry('fireball', entry => { entry.effects = [] }))
assert.throws(() => badEntry('fireball', entry => { entry.effectTemplates.pop() }))
assert.throws(() => badEntry('fireball', entry => { delete entry.symbols.flags_family }))
assert.throws(() => badEntry('fireball', entry => { entry.symbols.effects.pop() }))
assert.throws(() => badEntry('fireball', entry => { entry.contents[1].flags_visibility = 4096 }))
assert.throws(() => badEntry('fireball', entry => { entry.contents[1].flags_visibility = 1 | (1 << 15) }))
assert.throws(() => badEntry('fireball', entry => { entry.contents[1].credits = {slug: '5esrd-unverified', title: '5esrd.com aggregate (unverified provenance)'} }))
assert.throws(() => badEntry('fireball', entry => { entry.contents[1].credits.title = 'Wrong title' }))
assert.throws(() => badEntry('fireball', entry => { delete entry.contents[1].credits }))
assert.throws(() => badEntry('fireball', entry => { entry.contents[1].credits.slug = 'dnd-5e-srd-5-1'; entry.contents[1].credits.title = 'System Reference Document 5.1' }))
assert.throws(() => badEntry('fireball', entry => { entry.links[0].resolution = 'entries/spells/../../private.json' }))
assert.throws(() => badEntry('fireball', entry => { entry.contents[1].text.en = '' }))
assert.throws(() => badEntry('fireball', entry => { delete entry.contents[2].flags_gameSystems }))
assert.throws(() => badEntry('fireball', entry => { entry.contents[1].flags_gameSystems |= 16386 }))
assert.throws(() => badEntry('fireball', entry => { entry.contents[2].flags_gameSystems = 1025 }))
assert.throws(() => validateEntry('../fireball', entryFiles.fireball))

// The page layer must keep using safe DOM text APIs.
const appSource = readFileSync('app.js', 'utf8')
assert.equal(/\.innerHTML\b|\.outerHTML\b|document\.write\b/.test(appSource), false)
assert.match(appSource, /textContent/)



// The release inventory must remain separate from the media catalog.
const {entryRelease: release} = read('manifest.json')
assert.equal(release.catalogue,'entry-packages/public-spells/catalogue.json')
assert.match(release.sha256,/^[a-f0-9]{64}$/)
assert.equal(release.downloadUrl, 'https://github.com/OpenRollClient/orc-content/releases/download/spells-v'+release.version+'/orc-spells-'+release.version+'.zip')
const needsReview = Object.keys(entryFiles).filter(slug => JSON.stringify(entryFiles[slug]).includes('##replace##'))
assert.deepEqual(release.held, needsReview)
assert.deepEqual(release.entries, Object.keys(entryFiles).filter(slug => !needsReview.includes(slug)).sort())
for (const slug of release.entries) {
  for (const link of entryFiles[slug].links) {
    if (link.resolution !== 'embedded') assert(release.entries.includes(link.target))
    else assert(entryFiles[slug].effects.some(effect => effect.grantedAbility?.slug === link.target))
  }
}
console.log(`${ids.length} references, ${paired.length} canonical entries, ${ids.length - paired.length} pending. All drift, provenance, schema and pack checks passed.`)
