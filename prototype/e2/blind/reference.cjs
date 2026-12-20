'use strict'
// Resolve the possible type of every endpoint in the admitted content. The
// presence of a capability does not imply success, visibility or occurrence.
const {relations}=require('../rules/ordinary.cjs')
const {identity}=require('../rules/expansion.cjs')
const {decision}=require('./measure/query.cjs')
const {must}=require('./bytes.cjs')
function catalogue(setup){
  const forms=new Map(setup.entities.map(e=>[e.id,[e]]))
  const cells=new Map(),derived=new Set(),collected=new Set()
  for(const c of setup.cells){
    const x=identity(c)
    cells.set(c.unit,c)
    derived.add(x)
    forms.set(x,c.variants.filter(Boolean))
  }
  for(const d of setup.inputs)if(d.action?.op==='collect'){
    const id=d.action.instance
    collected.add(id)
    forms.set(id,[{caps:['material'],v:{}}])
  }
  const has=(id,cap)=>forms.has(id)&&(!cap||forms.get(id).some(e=>e.caps.includes(cap)))
  const routine=id=>has(id,'market')||has(id,'routine')
  const property=(id,field)=>forms.get(id)?.some(e=>Object.hasOwn(e.v,field))||
    field==='warmth'&&has(id,'liquid')&&setup.inputs.some(x=>x.action?.op==='divide'&&x.action.to===id)
  function action(q){
    must(decision(q.id),'check-id')
    if(!q.id.startsWith('@'))return must(setup.inputs.some(x=>x.id===q.id&&x.at<=q.at),'check-id')
    const at=Number(q.id.replace(/^@(batch:|window:)?/,'').split(':')[0])
    must(at>=setup.start&&at<=q.at,'decision-at')
    if(q.id.startsWith('@window:'))return must(setup.entities.some(e=>routine(e.id)),'check-window')
    const [kind,id]=q.id.split(':').slice(-2)
    if(kind==='emerge')must(cells.get(id)?.trigger==='nature','check-emergence')
    else if(kind==='arrive')must(setup.links.some(x=>x.kind==='enroute'&&x.from===id),'check-arrival')
    else if(kind==='release')must(routine(id),'check-usage')
    else must(has(id,kind),'check-process')
  }
  function check(q){
    if(q.kind==='action')return action(q)
    if(q.kind==='window'){
      must(routine(q.subject),'window-subject')
      must(forms.get(q.subject)[0].v.cycles>=q.ordinal,'window-ordinal')
    }else if(q.kind==='saw'){
      const {who,subject:x,mode,topic}=q
      must(has(who,'person'),'check-observer')
      if(topic==='checked-empty')return must(mode==='seen'&&cells.get(x)?.trigger==='action','empty-observation')
      must(has(x),'check-subject')
      if(topic==='found')must(derived.has(x),'check-discovery')
      if(topic==='collected')must(collected.has(x),'check-collection')
      if(['gathered','dispersed'].includes(topic))must(has(x,'aggregate'),'check-aggregate')
      if(['occupied','station','using'].includes(topic))must(has(x,'station'),'check-station')
      if(['lent','refused'].includes(topic))must(mode==='heard','heard-response')
      if(['take','offer','receive','place','open','crease'].includes(topic))must(has(x,'portable'),'check-portable')
    }else if(q.kind==='distance')must([q.from,q.to].every(x=>has(x,'place')),'check-topology')
    else if(q.kind==='link'){
      must(q.from!==q.to,'check-ends')
      if(q.relation==='uses')must(routine(q.from)&&has(q.to,'station'),'check-usage')
      else{
        const [left,right]=relations[q.relation]
        must(has(q.from,left)&&has(q.to,right),'check-ends')
      }
    }else{
      must(has(q.entity),'check-entity')
      if(q.kind==='state')must(property(q.entity,q.field),'check-property')
    }
  }
  function expected(q,value){
    if(q.kind!=='window'||q.field==='outcome')return
    const ids=q.field==='attempt'?(value===null?[]:[value]):value
    must(ids.every(x=>has(x,'station')),'check-target')
  }
  return {check,expected}
}
module.exports={catalogue}
