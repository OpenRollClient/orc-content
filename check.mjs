import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {resolve} from './pack.mjs'
const read=path=>JSON.parse(readFileSync(path,'utf8'))
const data=read('editions/5.1/spells.json'), refs=read('editions/5.1/reference.json'), pack=read('example.json')
const ids=Object.keys(data.roster)
assert.equal(ids.length,319)
assert.deepEqual(Object.keys(refs).sort(),ids.sort())
for(const id of ids) {
  const r=refs[id]
  assert.equal(id,'srd:5.1:'+data.roster[id].toLowerCase().replace(/’/g,'').replace(/[^a-z]+/g,'-'))
  assert(r.page>=114 && r.page<=193 && r.school && Number.isInteger(r.level) && r.level>=0 && r.level<=9)
}
assert.equal(new Set(data.entries.map(e=>e.slug)).size,data.entries.length)
for(const e of data.entries) {
  assert.equal(e.sourceId,'srd:5.1:'+e.slug)
  assert.equal(e.page,refs[e.sourceId].page)
  assert.equal(e.family[0].toLowerCase(),refs[e.sourceId].school)
  assert.equal(resolve({...pack,spells:[e.sourceId]},data)[0],e)
}
assert.equal(resolve(pack,data).length,2)
for(const bad of [{edition:'5.2'},{spells:[]},{spells:['missing']},{spells:['srd:5.1:aid']},{spells:[...pack.spells,...pack.spells]},{extra:true}])
  assert.throws(()=>resolve({...pack,...bad},data))
assert.throws(()=>resolve(pack,{...data,entries:[...data.entries,...data.entries]}))
console.log(ids.length,'references,',data.entries.length,'paired,',ids.length-data.entries.length,'pending. Pack checks passed.')
