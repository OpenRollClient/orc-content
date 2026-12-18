export function resolve(pack, data) {
  if (!pack || typeof pack.name !== 'string' || !pack.name.trim()) throw Error('Give your pack a name.')
  if (pack.edition !== data.edition) throw Error('Use edition ' + data.edition)
  if (Object.keys(pack).some(k => !['edition','name','note','spells'].includes(k)) ||
      (pack.note !== undefined && typeof pack.note !== 'string')) throw Error('Only name, edition, spells and an optional text note are supported.')
  if (!Array.isArray(pack.spells) || !pack.spells.length) throw Error('Include at least one spell ID.')
  if (new Set(pack.spells).size !== pack.spells.length) throw Error('Duplicate spell ID.')
  return pack.spells.map(id => {
    if (typeof id !== 'string' || !Object.hasOwn(data.roster,id)) throw Error('Unknown spell ID.')
    const matches = data.entries.filter(row => row.sourceId === id)
    if (matches.length !== 1) throw Error(id + ' needs one reviewed pairing.')
    return matches[0]
  })
}
