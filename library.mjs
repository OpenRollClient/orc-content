export const EDITION = '5.1'
export const ENTRY_DIRECTORY = 'entries/spells'
export const ENTRY_SCHEMA_VERSION = 1

export const PUBLIC_CREDITS = Object.freeze({
  'dnd-5e-srd-5-1': 'System Reference Document 5.1',
  'orc-first-edition': 'OpenRollClient — First Edition',
})

export const SCHOOL_FLAGS = Object.freeze({
  abjuration: 1 << 0,
  conjuration: 1 << 1,
  divination: 1 << 2,
  enchantment: 1 << 3,
  evocation: 1 << 4,
  illusion: 1 << 5,
  necromancy: 1 << 6,
  transmutation: 1 << 7,
})

export const COMPONENT_FLAGS = Object.freeze({
  V: 1 << 17,
  S: 1 << 18,
  M: 1 << 19,
})

const PUBLIC_VISIBILITY = 1 << 0
const UNSAFE_VISIBILITY = (1 << 12) | (1 << 15)
const SPECIFIC_EDITION_MECHANICS = 1 << 5
const LOCALES = ['en', 'es', 'de', 'fr', 'zh', 'jp']
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const PACK_KEYS = new Set(['edition', 'name', 'note', 'spells'])
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value)

export function entryUrl(slug) {
  if (typeof slug !== 'string' || !SLUG_PATTERN.test(slug)) throw Error('Invalid canonical entry slug.')
  return ENTRY_DIRECTORY + '/' + slug + '.json'
}

export function decodeSchool(family) {
  if (!Number.isInteger(family) || family < 0) return undefined
  for (const [school, bit] of Object.entries(SCHOOL_FLAGS)) {
    if ((family & bit) !== 0) return school
  }
  return undefined
}

export function decodeComponents(extra) {
  if (!Number.isInteger(extra) || extra < 0) return undefined
  return Object.entries(COMPONENT_FLAGS)
    .filter(([, bit]) => (extra & bit) !== 0)
    .map(([letter]) => letter)
    .join(' ')
}

export function diceNotations(effects, found = new Set()) {
  if (Array.isArray(effects)) {
    for (const effect of effects) diceNotations(effect, found)
  } else if (isRecord(effects)) {
    if (typeof effects.diceNotation === 'string' && effects.diceNotation) found.add(effects.diceNotation)
    for (const value of Object.values(effects)) {
      if (value && typeof value === 'object') diceNotations(value, found)
    }
  }
  return found
}

export function validateLocalized(value, field) {
  if (!isRecord(value)) throw Error(field + ' must be a localized object.')
  for (const locale of LOCALES) {
    if (typeof value[locale] !== 'string' || !value[locale].trim()) throw Error(field + '.' + locale + ' is required.')
  }
}

export function validateEntry(slug, entry) {
  if (typeof slug !== 'string' || !SLUG_PATTERN.test(slug)) throw Error('Invalid canonical entry slug.')
  if (!isRecord(entry)) throw Error(slug + ' must be a JSON object.')
  if (entry.schemaVersion !== ENTRY_SCHEMA_VERSION) throw Error(slug + ' has an unsupported schemaVersion.')
  if (entry.kind !== 'ability') throw Error(slug + ' must be an ability entry.')
  if (entry.category !== 'spell') throw Error(slug + ' must be a spell entry.')
  if (entry.slug !== slug) throw Error(slug + ' does not match the entry slug.')
  if (Object.hasOwn(entry, 'sourceId')) throw Error(slug + ' must keep an edition-neutral identity, not sourceId.')
  if (Object.hasOwn(entry, 'page')) throw Error(slug + ' must keep page references in the edition lookup, not the entry.')
  if (typeof entry.template !== 'string' || !entry.template) throw Error(slug + ' needs a reconstruction template.')
  validateLocalized(entry.name, slug + '.name')
  validateLocalized(entry.desc, slug + '.desc')
  for (const field of ['activation', 'range', 'area', 'attributes', 'symbols']) {
    if (!isRecord(entry[field])) throw Error(slug + '.' + field + ' must be an object.')
  }
  for (const field of ['type', 'flags', 'flags_extra', 'flags_family', 'flags_source', 'flags_rarity', 'flags_genre', 'flags_visibility']) {
    if (!Array.isArray(entry.symbols[field])) throw Error(slug + '.symbols.' + field + ' must be an array.')
  }
  for (const field of ['activation', 'range', 'area']) {
    if (!isRecord(entry.symbols[field])) throw Error(slug + '.symbols.' + field + ' must be an object.')
  }
  if (!Array.isArray(entry.effects)) throw Error(slug + ' needs an effects array.')
  // Only reviewed manual entries may have zero structured effects.
  const manual = ['bless', 'hold-monster'].includes(slug)
  if (manual !== (entry.effects.length === 0)) throw Error(slug + ' effect coverage changed. Review its automation status.')
  if (manual && !entry.contents?.some(block => block.flags === SPECIFIC_EDITION_MECHANICS && block.credits?.slug === 'dnd-5e-srd-5-1')) {
    throw Error(slug + ' needs credited mechanics for manual resolution.')
  }
  if (!Array.isArray(entry.symbols.effects) || entry.symbols.effects.length !== entry.effects.length) {
    throw Error(slug + '.symbols.effects must align with effects.')
  }
  for (const field of ['type', 'flags', 'flags_extra', 'flags_family', 'flags_source', 'flags_rarity', 'flags_genre', 'flags_visibility']) {
    if (!Number.isInteger(entry[field]) || entry[field] < 0) throw Error(slug + '.' + field + ' must be a non-negative integer.')
  }
  for (const field of ['criteria_grant', 'criteria_usage', 'criteria_target']) {
    if (!Array.isArray(entry[field])) throw Error(slug + '.' + field + ' must be an array.')
  }
  if (typeof entry.activationTemplate !== 'string' || typeof entry.rangeTemplate !== 'string' || typeof entry.areaTemplate !== 'string') {
    throw Error(slug + ' must record its reconstruction templates.')
  }
  if ((entry.flags_visibility & PUBLIC_VISIBILITY) === 0 || (entry.flags_visibility & UNSAFE_VISIBILITY) !== 0) {
    throw Error(slug + ' must expose public visibility only.')
  }

  if (!Array.isArray(entry.effectTemplates) || entry.effectTemplates.length !== entry.effects.length ||
      entry.effectTemplates.some(templates => !Array.isArray(templates) || !templates.length ||
        templates.some(template => typeof template !== 'string' || !template))) {
    throw Error(slug + '.effectTemplates must align with effects.')
  }
  if (!Array.isArray(entry.links)) throw Error(slug + '.links must be an array.')
  for (const link of entry.links) {
    if (!isRecord(link) || typeof link.relation !== 'string' || typeof link.target !== 'string' ||
        (link.resolution !== 'embedded' && typeof link.resolution !== 'string')) {
      throw Error(slug + ' has an invalid link record.')
    }
    if (link.resolution !== 'embedded') entryUrl(link.resolution.replace(/^entries\/spells\//, '').replace(/\.json$/, ''))
  }
  if (!Array.isArray(entry.contents)) throw Error(slug + '.contents must be an array.')
  for (const [index, content] of entry.contents.entries()) {
    const where = slug + '.contents[' + index + ']'
    if (!isRecord(content)) throw Error(where + ' must be an object.')
    validateLocalized(content.text, where + '.text')
    if (!Number.isInteger(content.flags) || content.flags < 0) throw Error(where + '.flags must be a non-negative integer.')
    if (!Number.isInteger(content.flags_visibility) || content.flags_visibility < 0) {
      throw Error(where + '.flags_visibility must be a non-negative integer.')
    }
    if ((content.flags_visibility & PUBLIC_VISIBILITY) === 0 ||
        (content.flags_visibility & UNSAFE_VISIBILITY) !== 0) {
      throw Error(where + ' must be public content, not development or prompt-only content.')
    }
    if (content.credits !== undefined) {
      if (!isRecord(content.credits) || typeof content.credits.slug !== 'string' ||
          !Object.hasOwn(PUBLIC_CREDITS, content.credits.slug) ||
          content.credits.title !== PUBLIC_CREDITS[content.credits.slug]) {
        throw Error(where + ' has an unverified credit.')
      }
    }
    if ((content.flags & SPECIFIC_EDITION_MECHANICS) !== 0) {
      if (!content.credits) throw Error(where + ' needs a public source credit.')
      if (content.credits.slug === 'orc-first-edition' &&
          content.flags_gameSystems !== 1025) {
        throw Error(where + ' ORC credit does not match its game-system flags.')
      }
      if (content.credits.slug === 'dnd-5e-srd-5-1' &&
          content.flags_gameSystems !== 16386) {
        throw Error(where + ' SRD credit does not match its game-system flags.')
      }
    }
  }
  return entry
}

function recordsMap(records) {
  if (records instanceof Map) return records
  if (!isRecord(records)) throw Error('Canonical entries must be provided as a map or object.')
  return new Map(Object.entries(records))
}

export function createLibrary(data, references, records) {
  if (!isRecord(data)) throw Error('Spell library data must be an object.')
  if (data.edition !== EDITION) throw Error('Unsupported SRD edition.')
  if (!isRecord(data.roster)) throw Error('Spell roster is missing.')
  if (Object.hasOwn(data, 'entries')) throw Error('Duplicate abbreviated entry definitions must be removed from spells.json.')
  if (!isRecord(data.index)) throw Error('Minimal slug index is missing.')
  if (!isRecord(references)) throw Error('Reference lookup is missing.')

  const entriesBySlug = recordsMap(records)
  const entries = new Map()
  const seenSlugs = new Set()
  for (const [sourceId, slug] of Object.entries(data.index)) {
    if (!Object.hasOwn(data.roster, sourceId)) throw Error(sourceId + ' is not in the SRD roster.')
    if (typeof slug !== 'string' || !SLUG_PATTERN.test(slug)) throw Error(sourceId + ' has an invalid entry slug.')
    if (seenSlugs.has(slug)) throw Error(slug + ' is mapped more than once.')
    seenSlugs.add(slug)
    if (!Object.hasOwn(references, sourceId)) throw Error(sourceId + ' has no reference record.')
    if (!entriesBySlug.has(slug)) throw Error('Missing canonical entry: ' + entryUrl(slug))
    const entry = validateEntry(slug, entriesBySlug.get(slug))
    entries.set(slug, entry)
  }
  for (const slug of entriesBySlug.keys()) {
    if (!seenSlugs.has(slug)) throw Error('Canonical entry is not indexed: ' + entryUrl(slug))
  }
  return {
    edition: data.edition,
    source: data.source,
    sha256: data.sha256,
    attribution: data.attribution,
    roster: data.roster,
    references,
    index: data.index,
    entries,
  }
}

export function resolve(pack, library) {
  if (!isRecord(pack) || typeof pack.name !== 'string' || !pack.name.trim()) throw Error('Give your pack a name.')
  if (!isRecord(library) || !isRecord(library.roster) || !isRecord(library.index) || !(library.entries instanceof Map)) {
    throw Error('Spell library is unavailable.')
  }
  if (pack.edition !== library.edition) throw Error('Use edition ' + library.edition)
  if (Object.keys(pack).some(key => !PACK_KEYS.has(key)) ||
      (pack.note !== undefined && typeof pack.note !== 'string')) {
    throw Error('Only name, edition, spells and an optional text note are supported.')
  }
  if (!Array.isArray(pack.spells) || !pack.spells.length) throw Error('Include at least one spell ID.')
  if (pack.spells.some(id => typeof id !== 'string')) throw Error('Spell IDs must be strings.')
  if (new Set(pack.spells).size !== pack.spells.length) throw Error('Duplicate spell ID.')
  return pack.spells.map(id => {
    if (!Object.hasOwn(library.roster, id)) throw Error('Unknown spell ID.')
    if (!Object.hasOwn(library.index, id)) throw Error(id + ' has no canonical public entry.')
    const slug = library.index[id]
    const entry = library.entries.get(slug)
    if (!entry) throw Error('Missing canonical entry for ' + id + '.')
    return entry
  })
}

/** Match only credited entries. Original ORC spells can share a reference title. */
export function editionEntries(data, records) {
  const entries = new Map()
  const index = {}
  for (const [slug, entry] of records) {
    if (!entry.contents.some(block => block.credits?.slug === data.credit)) continue
    const id = 'srd:' + data.edition + ':' + slug
    if (!Object.hasOwn(data.roster, id) || entries.has(slug)) throw Error('Invalid edition mapping: ' + slug)
    entries.set(slug, entry)
    index[id] = slug
  }
  return {index, entries}
}
