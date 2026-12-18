import {resolve} from './pack.mjs'
const el = id => document.getElementById(id)
async function json(url) {
  const response = await fetch(url)
  if (!response.ok) throw Error(url)
  return response.json()
}
async function start() {
  const [data, refs, sample] = await Promise.all(['editions/5.1/spells.json','editions/5.1/reference.json','example.json'].map(json))
  const names = data.roster
  const ids = Object.keys(names)
  const paired = new Map(data.entries.map(e => [e.sourceId,e]))
  let current = 'srd:5.1:fireball'
  const selected = () => location.hash.startsWith('#spell/') ? (current=location.hash.slice(7)) : current
  el('summary').textContent = ids.length+' SRD spells  ·  '+paired.size+' paired with ORC  ·  '+(ids.length-paired.size)+' awaiting review'
  el('credit').textContent = data.attribution
  function list() {
    const query = el('q').value.trim().toLowerCase()
    const mode = el('filter').selectedIndex
    const results = ids.filter(id => (!mode || paired.has(id) === (mode===1)) &&
      [names[id],id,refs[id].school].join(' ').toLowerCase().includes(query))
    results.sort((a,b) => Number(paired.has(b))-Number(paired.has(a)) || names[a].localeCompare(names[b]))
    el('count').textContent = results.length+' results · paired first'
    el('list').replaceChildren(...results.map(id => {
      const a = document.createElement('a')
      a.href = '#spell/'+id
      a.textContent = names[id]+(paired.has(id)?' · Paired':'')
      if (id===selected()) a.setAttribute('aria-current','page')
      return a
    }))
  }
  function detail() {
    const id=selected(), entry=paired.get(id), ref=refs[id]
    el('load').disabled=!entry
    if (!Object.hasOwn(names,id)) {
      el('detail').textContent='Unknown spell. Choose a spell from the library.'
      return
    }
    const name=names[id], source=data.source+'#page='+ref.page
    document.title=name+' · SRD 5.1 · OpenRollClient'
    const components=entry?.componentsObserved.map(c=>c[0]).join(' ')
    const roll=entry?.damage ? entry.damage.diceNotation+' force, combined' : entry?.roll
    const rows=[
      ['School',ref.school,entry?.family[0].toLowerCase()],
      ['Level',ref.level || 'Cantrip'],
      ['Components',ref.components,components,components!==ref.components?'Partial flags':'Match'],
      ['Base effect',ref.effect,roll,entry?.damage?'Changed grouping':entry?.slug==='sleep'?'Same roll':'Changed notation']
    ]
    const issue=new URL('https://github.com/OpenRollClient/orc-content/issues/new')
    issue.searchParams.set('title','[SRD 5.1] '+name+' · '+(entry?'Correction':'Pairing'))
    issue.searchParams.set('body',[id,source,'ORC slug: '+(entry?.slug||''),'Field and proposed value:','Rights and attribution:','Expected behavior and test:'].join('\n\n'))
    el('detail').innerHTML = `<small>SRD 5.1 · ${entry?'PAIRED':'AWAITING REVIEW'}</small>
      <h2>${name}</h2><a href="#spell/${id}">Permalink</a> · <a href="${source}">SRD p. ${ref.page} ↗</a>
      <p><code>${id}</code></p>
      <table aria-label="Spell field comparison"><thead><tr><th>Field</th><th>SRD 5.1</th><th>ORC</th><th>Status</th></tr></thead><tbody>
      ${rows.map(([key,s,o,status])=>`<tr><th scope=row>${key}</th><td>${s??'Not indexed'}</td><td>${o??'Missing'}</td><td>${o?(status??(s===o?'Match':'Changed')):'Missing'}</td></tr>`).join('')}
      </tbody></table>
      <p>${entry?'Only published fields are shown. Missing fields do not establish game behavior. V = verbal, S = somatic, M = material.':'No public pairing yet. See the cited page for full mechanics.'}</p>
      <a class=action href="${issue}">Propose ${entry?'a correction':'a pairing'} ↗</a>
      ${entry?'<a href="#packs">Build a pack ↓</a>':''}`
  }
  function reset() {
    el('result').textContent=''
    el('download').hidden=true
    URL.revokeObjectURL(el('download').href)
  }
  el('editor').value=JSON.stringify(sample,null,2)
  el('editor').oninput=reset
  el('load').onclick=()=>{
    reset()
    el('editor').value=JSON.stringify({...sample,spells:[selected()]},null,2)
    el('editor').focus()
  }
  el('validate').onclick=()=>{
    reset()
    try {
      const pack=JSON.parse(el('editor').value)
      const entries=resolve(pack,data)
      el('result').textContent='Valid · '+entries.map(e=>names[e.sourceId]).join(', ')
      el('download').href=URL.createObjectURL(new Blob([JSON.stringify(pack,null,2)],{type:'application/json'}))
      el('download').hidden=false
    } catch(error) { el('result').textContent=error.message }
  }
  el('q').oninput=list
  el('filter').onchange=list
  window.onhashchange=()=>{
    if(location.hash.startsWith('#spell/')) {
      list()
      detail()
      el('detail').focus()
    }
  }
  list()
  detail()
}
start().catch(()=>el('summary').textContent='Spell data unavailable. Please reload.')

