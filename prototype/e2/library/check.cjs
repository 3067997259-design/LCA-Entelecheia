'use strict'
// Independent reader. No import of the world, rules, driver or projection code.
const {isDeepStrictEqual:equal}=require('node:util')
const criteria=require('./criteria.json')
const archive=require('../../../examples/e1-atelier-w1.json')
const fixture=require('./fixture.json')
const translate=id=>({qingxi:'q',taozi:'t','library-a':'hall'})[id]??id
const keep=(o,keys)=>Object.fromEntries(keys.map(k=>[k,o[k]]))
const pickState=x=>keep(x,['id','label','owner','holder','location','folded','crease'])
function archivedState(c){
  const holder=translate(c.holder)
  return {id:c.id,label:c.label,owner:translate(c.owner),holder,
    location:holder?'hand-'+holder:c.location,folded:c.corner,crease:c.crease}
}
function archivedSlice(p){
  const get=key=>p.facts.find(f=>f.property===key)
  const holder=translate(get('held_by').value)
  const loc=get('location')
  return {
    step:p.moment.step,day:p.moment.day,local:p.moment.local_time,
    observer:translate(p.view.observer??'public'),subject:loc.subject,
    holder,location:holder?'hand-'+holder:loc.value,owner:translate(get('owner').value),
    folded:get('folded_corner').value,crease:get('crease').value,color:get('cover_color').status,
    visible:p.shot.must_show.map(translate),revision:p.scene.revision
  }
}
function comparable(p){
  const {at:step,day,local}=p.moment
  const {holder,location,owner,folded,crease}=p.copy
  return {step,day,local,observer:p.observer,subject:p.copy.id,holder,location,owner,folded,crease,
    color:p.color.status,visible:p.visible,revision:p.revision}
}
function audit(result){
  const comparisons=[]
  let group
  function compare(field,actual,expected){
    comparisons.push({case:group,field,expected,actual,match:equal(actual,expected)})
  }
  const old=Object.fromEntries(archive.caseResults.map(r=>[r.id,r.actual]))
  const all=criteria.cases
  const {E01,E02,E03,E05,E06,E09}=result.cases
  group='E01'
  for(const key of ['before','after']){
    for(const item of fixture.catalog.copies){
      compare(key+'.'+item,pickState(E01[key][item]),archivedState(old.E01[key][item]))
    }
  }
  compare('identity',E01.compare,all.E01.compare)
  compare('old identity',E01.compare.slice(0,3),old.E01.compare)
  group='E02'
  compare('original four states',E02.states.map(pickState),old.E02.states.map(archivedState))
  for(const field of ['holder','support','offer']){
    compare(field,E02.states.map(s=>s[field]),all.E02[field])
  }
  compare('owner',E02.states.map(s=>s.owner),Array(4).fill(all.E02.owner))
  compare('unchanged second copy',E02.second.map(pickState),Array(4).fill(archivedState(old.E01.before['copy-b'])))
  compare('performed',E02.receipts.map(r=>r.status),Array(all.E02.receipts).fill('ok'))
  compare('replayed receipt',E02.replayed,E02.receipts.at(-1))
  for(const reader of fixture.catalog.roles){
    const seen=E02.observers[reader]
    compare(reader+' observations',seen.map(o=>[o.topic,o.subject,o.at,o.mode,o.ref]),
      all.E02.seen.map((op,i)=>[op,'copy-a',i+1,'seen','visit-'+(i+1)]))
    compare(reader+' receives',seen.filter(x=>x.topic==='receive').length,all.E02.receiveCount)
  }
  compare('semantic states after cold replay',E02.afterReplay,E02.states.at(-1))
  for(const id of all.E02.forbidden){
    const n=E02.rejections[id]
    compare(id+' refused',n.status==='rejected'||n.status==='blocked',true)
    compare(id+' unchanged control',n.after,n.before)
  }
  group='E03'
  compare('original',comparable(E03.old),archivedSlice(old.E03.old))
  compare('corrected',comparable(E03.corrected),archivedSlice(old.E03.corrected))
  compare('day 100',pickState(E03.today),archivedState(old.E03.today))
  compare('new color',E03.corrected.color.value,all.E03.newColor)
  compare('old color',E03.old.color.status,all.E03.originalColor)
  compare('old and new revisions',[E03.old.revision,E03.corrected.revision],all.E03.revision)
  compare('prior revision after correction',E03.originalAgain,E03.old)
  compare('untouched next step',E03.next.color.status,all.E03.originalColor)
  compare('other copy unchanged',E03.other.crease,all.E03.otherCrease)
  compare('late to archive',E03.late,old.E03.late)
  compare('new current',E03.current,'candidate')
  group='E05'
  compare('four distinctions + caught up',E05.outcomes.map(a=>a.status),old.E05.map(a=>a.status))
  compare('positive query',E05.known.id,all.E05.confirmed)
  compare('earlier inventory',E05.before.id,'copy-a')
  group='E06'
  compare('snapshot count',result.snapshots.length,all.E06.snapshots)
  for(const page of archive.snapshots){
    const expected=archivedSlice(page)
    const found=result.snapshots.find(x=>x.moment.at===expected.step&&x.observer===expected.observer)
    compare('archived step '+expected.step+' '+expected.observer,found?comparable(found):null,expected)
  }
  for(const entry of E06.cuts){
    compare('cut '+entry.at+' owner presence',entry.ownerHasNote,[true,false,true])
    compare('cut '+entry.at+' recipient variants',new Set(entry.recipientHashes).size,1)
    for(const reader of all.E06.observers){
      for(const channel of all.E06.channels){
        const hashes=entry.surfaces[reader][channel]
        compare('cut '+entry.at+' '+reader+' '+channel,[hashes.length,new Set(hashes).size],[3,1])
      }
    }
  }
  compare('cuts',E06.cuts.map(c=>c.at),all.E06.at)
  const text=JSON.stringify(result)
  for(const marker of fixture.markerVariants.filter(Boolean))compare('no private text',text.includes(marker),false)
  group='E09'
  const m=all.E09.modes
  compare('independent receipt rows',m.map(k=>E09[k].orders.length),old.E09.visualRows)
  compare('fixed history across modes',E09.now.states,E09.late.states)
  compare('disabled history',E09.now.states,E09.off.states)
  compare('late event log',E09.late.world,E09.now.world)
  compare('off event log',E09.off.world,E09.now.world)
  compare('late order event log',E09.late.orders,E09.now.orders)
  compare('receipt belongs to first page',E09.late.orders[0].at,all.E09.originalPage)
  compare('no external transport',result.externalCalls,all.E09.externalCalls)
  return comparisons
}
module.exports={audit}
