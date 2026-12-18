import {EDITION, editionEntries, decodeComponents, decodeSchool, diceNotations, entryUrl, createLibrary} from './library.mjs'
import {resolve} from './pack.mjs'

const el = id => document.getElementById(id)

async function json(url) {
  const response = await fetch(url)
  if (!response.ok) throw Error(url)
  return response.json()
}

function node(tag, text, attributes = {}) {
  const element = document.createElement(tag)
  if (text !== undefined) element.textContent = text
  for (const [key, value] of Object.entries(attributes)) {
    if (value !== undefined && value !== null) element.setAttribute(key, value)
  }
  return element
}

function componentStatus(reference, observed) {
  if (!observed) return 'Missing'
  if (reference === observed) return 'Match'
  const expected = new Set(reference.split(/\s+/).filter(Boolean))
  const actual = observed.split(/\s+/).filter(Boolean)
  return actual.every(letter => expected.has(letter)) ? 'Partial flags' : 'Changed'
}

function effectSummary(entry) {
  if (!entry) return undefined
  if (!entry.effects.length) return 'Manual resolution'
  const dice = [...diceNotations(entry.effects)]
  return dice.length ? dice.join(' · ') : 'See structured effects'
}

function publicCredits(entry) {
  if (!entry || !Array.isArray(entry.contents)) return []
  const seen = new Set()
  const credits = []
  for (const content of entry.contents) {
    const credit = content?.credits
    if (!credit || typeof credit.slug !== 'string' || seen.has(credit.slug)) continue
    seen.add(credit.slug)
    credits.push(credit.title ? `${credit.title} (${credit.slug})` : credit.slug)
  }
  return credits
}

async function start() {
  const [data, refs, sample, {entryRelease}] = await Promise.all([
    json('editions/' + EDITION + '/spells.json'),
    json('editions/' + EDITION + '/reference.json'),
    json('example.json'),
    json('manifest.json'),
  ])
  const slugs = [...entryRelease.entries, ...entryRelease.held]
  const records = new Map()
  await Promise.all(slugs.map(async slug => {
    records.set(slug, await json(entryUrl(slug)))
  }))
  const {index, entries} = editionEntries(data, records)
  const library = createLibrary({...data, index}, refs, entries)
  el('edition').options[0].textContent = 'SRD ' + data.edition
  const {roster: names, references: reference} = library
  const ids = Object.keys(names)
  const paired = library.index
  let current = Object.keys(paired).sort()[0] ?? ids[0]
  const actionUrl = 'https://github.com/OpenRollClient/orc-content/issues/new'

  const selected = () => {
    if (location.hash.startsWith('#spell/')) current = decodeURIComponent(location.hash.slice(7))
    return current
  }
  const entryFor = id => paired[id] ? library.entries.get(paired[id]) : undefined

  el('summary').textContent = `${ids.length} SRD spells  ·  ${Object.keys(paired).length} paired with ORC  ·  ${ids.length - Object.keys(paired).length} awaiting review`
  el('credit').textContent = data.attribution

  function list() {
    const query = el('q').value.trim().toLowerCase()
    const mode = el('filter').selectedIndex
    const active = selected()
    const results = ids.filter(id => (!mode || Boolean(paired[id]) === (mode === 1)) &&
      [names[id], id, reference[id]?.school || ''].join(' ').toLowerCase().includes(query))
    results.sort((a, b) => Number(Boolean(paired[b])) - Number(Boolean(paired[a])) || names[a].localeCompare(names[b]))
    el('count').textContent = `${results.length} results · paired first`
    el('list').replaceChildren(...results.map(id => {
      const link = node('a', names[id] + (paired[id] ? ' · Paired' : ''), {href: '#spell/' + encodeURIComponent(id)})
      if (id === active) link.setAttribute('aria-current', 'page')
      return link
    }))
  }

  function detail() {
    const id = selected()
    const entry = entryFor(id)
    const ref = reference[id]
    const canonicalSlug = paired[id]
    el('load').disabled = !entry
    if (!Object.hasOwn(names, id)) {
      el('detail').replaceChildren(node('p', 'Unknown spell. Choose a spell from the library.'))
      return
    }
    const name = names[id]
    const source = data.source + '#page=' + ref.page
    document.title = `${name} · SRD ${data.edition} · OpenRollClient`
    const school = decodeSchool(entry?.flags_family)
    const components = entry ? decodeComponents(entry.flags_extra) || undefined : undefined
    const levelLabel = ref.level === 0 ? 'Cantrip' : String(ref.level)
    const rows = [
      ['School', ref.school, school, entry ? (school === ref.school ? 'Match' : (school ? 'Changed' : 'Not stored')) : undefined],
      ['Level', levelLabel, entry ? 'Not stored' : undefined, entry ? 'Not in entry' : undefined],
      ['Components', ref.components || 'Not indexed', components, componentStatus(ref.components || '', components)],
      ['Base effect', ref.effect || 'Not indexed', effectSummary(entry), entry ? (ref.effect ? 'See effects' : 'Not indexed') : undefined],
    ]

    const issue = new URL(actionUrl)
    issue.searchParams.set('title', `[SRD ${data.edition}] ${name} · ${entry ? 'Correction' : 'Pairing'}`)
    issue.searchParams.set('body', [
      id,
      source,
      'ORC slug: ' + (canonicalSlug || ''),
      'Credits: ' + (publicCredits(entry).join(', ') || 'none listed'),
      'Field and proposed value:',
      'Rights and attribution:',
      'Expected behavior and test:',
    ].join('\n\n'))

    const article = el('detail')
    article.replaceChildren(
      node('small', `SRD ${data.edition} · ${entry ? 'PAIRED' : 'AWAITING REVIEW'}`),
      node('h2', name),
    )
    const meta = node('p')
    meta.append(
      node('a', 'Permalink', {href: '#spell/' + encodeURIComponent(id)}),
      document.createTextNode(' · '),
      node('a', `SRD p. ${ref.page} ↗`, {href: source}),
    )
    if (canonicalSlug) {
      meta.append(
        document.createTextNode(' · '),
        node('a', 'Canonical JSON', {href: entryUrl(canonicalSlug)}),
      )
    }
    const idLine = node('p')
    idLine.append(node('code', id))
    article.append(meta, idLine)
    if (entryRelease.held.includes(canonicalSlug)) {
      article.append(node('p', 'Reference only. This spell is excluded from the runtime release.'))
    }

    if (entry?.effects.some(({desc}) => {
      const placeholders = desc?.en?.match(/\{\{[^}]+\}\}/g) ?? []
      return placeholders.some(token => Object.values(desc).some(text => !text.includes(token)))
    })) {
      article.append(node('p', 'Translation review pending. Some translated effect labels omit information found in English. The damage roll is unchanged.'))
    }
    if (entry && !entry.effects.length) {
      article.append(node('p', 'Manual resolution. The game entry includes rules text but no automated effects.'))
    }
    if (entry?.desc?.en) {
      const summary = node('p', entry.desc.en)
      summary.className = 'entry-desc'
      article.append(summary)
    }

    const table = node('table', undefined, {'aria-label': 'Spell field comparison'})
    const thead = node('thead')
    const headRow = node('tr')
    for (const label of ['Field', 'SRD ' + data.edition, 'ORC', 'Status']) headRow.append(node('th', label, {scope: 'col'}))
    thead.append(headRow)
    const tbody = node('tbody')
    for (const [key, srdValue, orcValue, status] of rows) {
      const row = node('tr')
      const label = node('th', key, {scope: 'row'})
      const srdCell = node('td', srdValue ?? 'Not indexed')
      const orcCell = node('td', orcValue ?? 'Missing')
      const statusCell = node('td', status ?? (orcValue ? (srdValue === orcValue ? 'Match' : 'Changed') : 'Missing'))
      row.append(label, srdCell, orcCell, statusCell)
      tbody.append(row)
    }
    table.append(thead, tbody)
    article.append(table)

    article.append(node('p', entry
      ? 'Only published fields are shown. Missing fields do not establish game behavior. V = verbal, S = somatic, M = material.'
      : 'No public pairing yet. See the cited page for full mechanics.'))

    const credits = publicCredits(entry)
    if (credits.length) article.append(node('p', 'Credits: ' + credits.join(', '), {class: 'credits'}))

    const actions = node('p')
    actions.append(node('a', `Propose ${entry ? 'a correction' : 'a pairing'} ↗`, {href: issue.toString(), class: 'action'}))
    if (entry) actions.append(document.createTextNode(' '), node('a', 'Build a pack ↓', {href: '#packs'}))
    article.append(actions)
  }

  function reset() {
    el('result').textContent = ''
    el('download').hidden = true
    if (el('download').href) URL.revokeObjectURL(el('download').href)
  }

  el('editor').value = JSON.stringify(sample, null, 2)
  el('editor').oninput = reset
  el('load').onclick = () => {
    reset()
    el('editor').value = JSON.stringify({...sample, spells: [selected()]}, null, 2)
    el('editor').focus()
  }
  el('validate').onclick = () => {
    reset()
    try {
      const pack = JSON.parse(el('editor').value)
      const entries = resolve(pack, library)
      el('result').textContent = 'Valid · ' + entries.map(entry => entry.name?.en || entry.slug).join(', ')
      el('download').href = URL.createObjectURL(new Blob([JSON.stringify(pack, null, 2)], {type: 'application/json'}))
      el('download').hidden = false
    } catch (error) {
      el('result').textContent = error.message
    }
  }
  el('q').oninput = list
  el('filter').onchange = list
  window.onhashchange = () => {
    if (location.hash.startsWith('#spell/')) {
      list()
      detail()
      el('detail').focus()
    }
  }
  list()
  detail()
}

start().catch(() => {
  el('summary').textContent = 'Spell data unavailable. Please reload.'
})
