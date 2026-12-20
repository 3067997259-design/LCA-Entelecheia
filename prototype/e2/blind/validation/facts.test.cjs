'use strict'
// All fixtures below are variants of published mechanisms. Nothing in this
// file is used by the evaluator or by the evidence-only certification path.
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {certify}=require('./facts.cjs')
const {World}=require('../../engine.cjs')
const P=require('../../content/paper.cjs')
const L=require('../../content/local.cjs')
const {suite}=require('../../reference/run.cjs')
const clone=x=>JSON.parse(JSON.stringify(x))
const entity=(b,id)=>b.entities.find(e=>e.id===id)
function material(book,w){
  const views=Object.fromEntries(book.entities.filter(e=>e.caps.includes('person')).map(e=>[e.id,w.view(e.id)]))
  return clone({book,now:w.now,events:w.events(),next:w.next,views,tasks:w.tasks()})
}
function authentic(t){
  const saved=clone(t)
  const r=certify(t)
  assert.deepEqual(saved,t)
  assert.deepEqual(clone(r),r)
  return r
}
function reject(t,edit,pattern){
  const copy=clone(t)
  edit(copy)
  assert.notDeepEqual(t,copy)
  assert.throws(()=>certify(copy),pattern)
}
for(const variant of ['base','rename','renumber','permute','restart','split']){
  test('prior public mechanism logs · '+variant,()=>{
    const {traces}=suite(variant)
    assert.equal(traces.length,32)
    for(const entry of traces){
      const w=new World(entry.book)
      for(const step of entry.commands){
        if(step.advance!==undefined)w.advance(step.advance)
        else if(step.proof)w.confirm(w.scope,step.proof,step.id)
        else w.do(step.actor,step.action,step.id)
      }
      const t=material(entry.book,w)
      assert.deepEqual(t.events,entry.events)
      assert.equal(authentic(t).events,entry.events.length)
    }
  })
}
test('S4 · distinguish receipt, retirement, attention and independent observation',()=>{
  const b=P.spring(),w=new World(b)
  w.advance(792)
  w.do('q',{op:'observe',item:'bend'},'look')
  w.do('q',{op:'report',item:'bend',source:'look',to:'t',message:'sample'},'tell')
  const confirm=stage=>w.confirm(w.scope,{to:'t',stage,message:'sample'},'prove-'+stage)
  for(const stage of ['sent','unknown','delivered','read']){
    confirm(stage)
    assert.equal(authentic(material(b,w)).observations,stage==='read'?2:1)
  }
  const t=material(b,w)
  reject(t,x=>x.views.t.observations=[],/terminal-views/)
  reject(t,x=>x.events.at(-1).changes=x.events.at(-1).changes.filter(([k])=>!k.startsWith('o:')),/missing-read/)
  reject(t,x=>x.events.find(r=>r.action.op==='report').action.source='elsewhere',/mail-source/)
  for(const [who,mode] of [['t','heard'],['outsider','seen']]){
    reject(t,x=>{
      const r=x.events.find(r=>r.id==='look')
      const k=['o',who,'look',mode,'gathered','bend'].join(':')
      r.changes.push([k,null,{who,mode,at:r.at,subject:'bend',ref:'look',topic:'gathered'}])
      r.reads.push([k,0]);r.audit.binding.pre.push([k,0])
    },/unsupported-changes/)
  }
  w.advance(805)
  w.do('t',{op:'observe',item:'bend'},'later')
  confirm('withdrawn')
  const end=material(b,w)
  assert.equal(authentic(end).observations,3)
  assert.deepEqual(end.views.t.observations.map(x=>x.mode),['seen'])
  reject(end,x=>x.views.t.observations.push(t.views.t.observations[0]),/terminal-views/)
})
test('S4 · individual extraction is a material index with one physical origin',()=>{
  const b=P.spring(),w=new World(b)
  w.advance(792)
  w.do('q',{op:'collect',item:'bend',to:'bag',instance:'petal'},'pick')
  const t=material(b,w)
  assert.equal(authentic(t).observations,1)
  reject(t,x=>x.events.at(-1).changes.find(([k])=>k==='e:petal')[2].origin.from='tree',/unsupported-value/)
  reject(t,x=>x.events.at(-1).changes.find(([k])=>k==='e:petal')[2].v.mass=1,/unsupported-value/)
  reject(t,x=>{
    const r=x.events[0]
    r.reads.push(['e:ghost',0])
    r.changes.push(['e:ghost',null,{id:'ghost',caps:['material'],v:{},origin:{from:'missing',via:r.id,at:r.at}}])
  },/unsupported-changes/)
})
test('S1 · ownership, negative action, contested possession, and versioned evidence',()=>{
  for(const licensed of [true,false]){
    const b=P.support({licensed}),w=new World(b),take={op:'take',item:'board'}
    w.compete(['owner','artist'].map(id=>w.bind(id,take,'attempt-'+id)),'both')
    const t=material(b,w)
    assert.equal(authentic(t).events,1)
    reject(t,x=>x.events[0].audit.receipts[0].result.status='pending',/simultaneous-contact|invalid-take|uncontested/)
  }
  const b=P.support(),w=new World(b)
  w.do('artist',{op:'take',item:'board'},'pick')
  w.do('artist',{op:'offer',item:'board',to:'owner'},'propose')
  w.do('owner',{op:'receive',item:'board'},'receive')
  const t=material(b,w)
  assert.equal(authentic(t).events,3)
  reject(t,x=>x.events[0].audit.binding.pre=[],/action-binding/)
  reject(t,x=>x.events[1].reads.find(([k])=>k==='r:held:board:artist')[1]++,/read-version/)
  reject(t,x=>x.events[1].changes.find(([k])=>k.startsWith('r:offered'))[2].via='other',/edge-evidence/)
})
test('S3 · pending simultaneous stocks, exact flow sizes and remaining deadlines',()=>{
  for(const amount of [null,1,4]){
    const b=P.catchment({bypass:true}),src=entity(b,'rain')
    src.v.water=amount
    const w=new World(b)
    w.advance(1)
    const t=material(b,w),r=authentic(t)
    assert.equal(r.pending,Number(amount!==4))
    if(amount===4){
      reject(t,x=>x.events[0].audit.streams[0].result.amount++,/flow-evidence/)
      reject(t,x=>x.events[0].changes.find(([k])=>k.startsWith('p:'))[2].due++,/unsupported-value-p/)
    }
    reject(t,x=>x.tasks.pop(),/terminal-tasks/)
  }
})
test('S5 · one location and actual grounding, including the attached variant',()=>{
  const b=P.melt({tied:true})
  b.entities.push(P.entity('left','place'),P.entity('right','place'))
  b.links.push(...P.at('left','form','branch','ground'))
  const w=new World(b)
  w.advance(1)
  const t=material(b,w)
  assert.equal(authentic(t).events,1)
  for(const id of ['branch','ground'])
    reject(t,x=>x.book.links.find(e=>e.kind==='at'&&e.from===id).to='right',/inconsistent-location/)
})
test('Public span · observer and advertisement are different; compare a walk and a route-only discovery',()=>{
  for(const interest of [0,4]){
    const b=L.crossing()
    entity(b,'walker').v.interest=interest
    const w=new World(b)
    w.applyGrant(w.grant({op:'install',unit:'span'},'bridge'))
    w.advance(2)
    const t=material(b,w)
    assert.equal(authentic(t).uses,Number(interest>0))
    assert.equal(t.views.walker.observations.find(o=>o.topic==='station').mode,'posted')
    reject(t,x=>x.views.walker.observations.find(o=>o.topic==='station').mode='seen',/terminal-views/)
    reject(t,x=>x.events[0].audit.selected++,/instance-basis|expansion-basis/)
    reject(t,x=>x.events.at(-1).audit.windows[0].input.private=true,/permitted-choices/)
    reject(t,x=>x.events.at(-1).audit.windows[0].input.perceived[0].distance++,/permitted-choices/)
  }
})
test('Public span · actual inquiry, a stable empty result and sleeping watch groups',()=>{
  for(const empty of [true,false]){
    const b=L.crossing()
    b.cells[0].trigger='action'
    if(empty)b.cells[0].variants=[null]
    Object.assign(entity(b,'walker').v,{onChange:true,delay:1})
    const w=new World(b)
    w.advance(1)
    const sleep=material(b,w)
    assert.equal(authentic(sleep).next,null)
    w.search('visitor','span','enter')
    w.search('builder','span','return')
    const wake=material(b,w)
    assert.equal(authentic(wake).next,empty?null:4)
    w.advance(10)
    assert.equal(authentic(material(b,w)).uses,Number(!empty))
  }
})
test('Public angler · effort changes and task ancestry; adoption cannot license a third rule',()=>{
  const b=L.fishing({interest:6,fatigue:2}),w=new World(b)
  w.advance(3)
  w.applyGrant(w.grant({op:'adopt-effort',edition:2},'adopt'))
  w.advance(9)
  const t=material(b,w)
  assert.equal(authentic(t).opportunities,2)
  reject(t,x=>x.events.find(r=>r.id==='adopt').changes[0][2].edition=3,/unsupported-value-law/)
  reject(t,x=>x.events.find(r=>r.id==='adopt').action.edition=3,/edition/)
  reject(t,x=>x.events.filter(r=>r.action.op==='window').at(-1).audit.edition=1,/window-boundary/)
  reject(t,x=>x.book.entities.find(e=>e.id==='angler').v.interest=-1,/field-interest/)
  reject(t,x=>x.events[0].rule='offline/2',/rule/)
  reject(t,x=>x.next=100,/terminal-next/)
})
test('Public flower stall · unknown stock stays pending; a technical failure remains technical',()=>{
  for(const source of ['vendor','covered','technical']){
    const b=L.flowers()
    if(source==='vendor')entity(b,source).v.units=null
    if(source==='covered')entity(b,source).v.water=null
    const control=source==='technical'?new Map([['vendor:1',{failure:'timeout'}]]):null
    const w=new World(b)
    w.advance(1,{control})
    const t=material(b,w)
    assert.equal(authentic(t).pending,1)
    reject(t,x=>x.events[0].audit.windows[0].outcome='wait',/unjustified-choice/)
  }
})
test('Public angler · duplicate cell options are checked without name or ticket preference',()=>{
  const b=L.fishing()
  b.cells[0].variants[0].v.services.push('rest')
  const t=material(b,new World(b))
  authentic(t)
  for(const edit of [v=>v.services.reverse(),v=>v.ticket++,v=>v.advertised=false]){
    reject(t,x=>{
      const list=x.book.cells[0].variants
      const candidate=clone(list[0]);edit(candidate.v);list.push(candidate)
    },/cell-duplicate/)
  }
})
test('S1/S2 · independently reject a substituted refusal and a fabricated pending quantity',()=>{
  for(const [b,actor,command,code] of [
    [P.support({licensed:false}),'artist',{op:'take',item:'board'},'permission'],
    [P.support({seat:null}),'artist',{op:'inspect',item:'stand'},'unresolved'],
    [P.steep(),'maker',{op:'divide',item:'cup',to:'other',amount:1},'granularity']
  ]){
    const w=new World(b)
    if(command.op==='divide')w.advance(1)
    assert.equal(w.do(actor,command,'ask').code,code)
    const t=material(b,w);authentic(t)
    reject(t,x=>x.events.at(-1).result.code='anything',/result-evidence/)
  }
})
test('S5 · simultaneous replacement of meltwater keeps the surviving clock, later replenishment is withdrawn',()=>{
  for(const period of [1,2])for(const alternate of [false,true]){
    const b=P.melt()
    entity(b,'thaw').v.cycles=3
    entity(b,'form').limits.water=entity(b,'puddle').limits.water=3
    b.entities.push(P.water('feed',1,1),P.water('full',1,1))
    P.flow(b,'fill','water','feed',alternate?'full':'form',{period},alternate?'form':null)
    const w=new World(b)
    w.advance(1)
    const first=material(b,w)
    assert.equal(authentic(first).next,period===1?2:null)
    assert.equal(w.entity('form').v.phase,period===1?'ice':'ended')
    if(period===1)reject(first,x=>x.events[0].audit.streams.find(s=>s.subject==='thaw').result.code='phase-ended',
      /flow-evidence/)
    else reject(first,x=>x.events[0].changes=x.events[0].changes.filter(([k])=>k!=='p:flow:fill'),/unsupported-changes/)
    w.advance(6)
    assert.equal(authentic(material(b,w)).tasks,0)
    assert.equal(w.entity('puddle').v.water,period===1?2:1)
    assert.equal(w.entity('form').v.water,0)
  }
})
test('S5 · cancellation includes suspended and future tasks tied to the same ice source',()=>{
  const b=P.melt()
  entity(b,'thaw').v.period=2
  b.entities.push(P.water('unknown',null,2))
  P.flow(b,'asleep','water','form','unknown')
  P.flow(b,'later','water','form','puddle',{condition:'melt',period:3})
  const w=new World(b)
  w.advance(1)
  assert.equal(authentic(material(b,w)).tasks,3)
  w.advance(4)
  const t=material(b,w)
  assert.equal(authentic(t).tasks,0)
  assert.equal(t.events.filter(r=>r.result.code==='phase-ended').length,1)
  for(const suffix of ['asleep','later'])reject(t,x=>{
    const r=x.events.at(-1)
    r.changes=r.changes.filter(([k])=>k!=='p:flow:'+suffix)
  },/unsupported-changes/)
})
test('Public span · separate the offer from ownership after a move, preserve it after a shared trip',()=>{
  for(const mobile of ['giver','receiver','both']){
    const b=L.crossing()
    b.entities.push(P.entity('parcel','portable articulated',{mass:1,area:1,opened:true}))
    if(mobile==='both'){
      b.entities.push(L.resident('second',32,'rest',{walk:4,delay:2}))
      b.links.push(P.link('at','second','bank'))
      entity(b,'seat').v.capacity=2
    }
    const giver=mobile==='receiver'?'builder':'walker'
    const recipient=mobile==='receiver'?'walker':mobile==='both'?'second':'builder'
    b.links.push(P.link('held','parcel',giver),P.link('owner','parcel',giver))
    const w=new World(b)
    w.do(giver,{op:'offer',item:'parcel',to:recipient},'propose')
    w.applyGrant(w.grant({op:'install',unit:'span'},'authorize'))
    w.advance(2)
    const result=w.do(recipient,{op:'receive',item:'parcel'},'accept')
    const t=material(b,w);authentic(t)
    assert.equal(w.links('owner','parcel')[0].to,giver)
    assert.equal(w.links('held','parcel')[0].to,mobile==='both'?recipient:giver)
    assert.equal(result.code,mobile==='both'?'received':'unavailable')
    assert.ok(t.views[recipient].observations.some(o=>o.ref==='propose'))
    if(mobile!=='both'){
      reject(t,x=>x.events.at(-1).result.code='not-offered',/result-evidence/)
      reject(t,x=>{
        const r=x.events.find(row=>row.action.op==='window')
        r.changes=r.changes.filter(([k])=>!k.startsWith('r:offered:'))
      },/unsupported-changes/)
    }
  }
})
test('Public angler · same-tick withdrawal precedes discovery and choice even across a restart',()=>{
  const b=L.fishing()
  b.entities.push(P.water('drain',0,2))
  P.flow(b,'exit','water','inlet','drain',{period:2})
  entity(b,'angler').v.delay=2
  const w=new World(b)
  w.advance(1)
  assert.equal(w.advance(2,{limit:1}).code,'budget')
  const cold=World.restore(w.save())
  w.advance(8);cold.advance(8)
  const t=material(b,w)
  assert.deepEqual(t,material(b,cold))
  assert.equal(authentic(t).uses,0)
  assert.deepEqual(t.events.filter(e=>e.at===2).map(e=>e.result.code),['flow','threshold','adjudicated'])
  reject(t,x=>x.events.find(r=>r.action.op==='emerge').result.code='found',/result-evidence/)
})
test('S2 × S5 · linked retirement is shared but different stock dimensions are not interchangeable',()=>{
  for(const prefix of ['a','z'])for(const amount of [1,2,3]){
    const b=P.melt(),ice=entity(b,'form')
    ice.caps.push('material')
    ice.v.solute=amount;ice.limits.solute=3
    for(const suffix of ['a','b']){
      const cup='cup-'+suffix
      b.entities.push(P.entity(cup,'material',{solute:0},{solute:2}))
      P.flow(b,prefix+suffix,'solute','form',cup,{cycles:2})
    }
    const w=new World(b)
    w.advance(4)
    const t=material(b,w),proof=authentic(t)
    assert.deepEqual([proof.events,proof.pending,proof.tasks],[1,Number(amount===1),0])
    assert.equal(w.entity('form').v.solute,amount===1?1:amount-2)
    assert.equal(w.entity('form').v.phase,'ended')
    assert.equal(w.entity('puddle').v.water,1)
    reject(t,x=>x.events[0].action.subjects.pop(),/shared-stock-group/)
  }
})
test('S1 × S2 × S5 · exposure is measured before support loss, retired stock loses only its own clocks',()=>{
  for(const dry of ['dry','z-dry'])for(const fixed of [false,true]){
    const b=P.melt(),ice=entity(b,'form'),scarf=entity(b,'scarf-1')
    Object.assign(ice.v,{air:true,warmth:3,work:'due'})
    ice.caps.push('cooling','work','material')
    Object.assign(scarf.v,{opened:true,water:1})
    scarf.caps.push('articulated')
    scarf.limits={water:1}
    b.entities.push(P.water('air',0,2),P.entity('bank','place'),P.entity('shift','work',{work:'due'}))
    b.links.push(P.link('at','form','bank'),P.link('requires','form','ground'),P.link('requires','shift','form'))
    if(fixed){
      b.links=b.links.filter(l=>l.kind!=='on')
      b.links.push(P.link('fixed','scarf-1','form'))
      entity(b,'scarf-1').v.air=true
    }
    P.flow(b,dry,'water','scarf-1','air',{condition:'exposed'})
    b.cells=L.fishing().cells
    b.cells[0].depends='form'
    const w=new World(b)
    w.advance(5)
    const t=material(b,w)
    assert.equal(authentic(t).tasks,0)
    assert.equal(t.events.filter(r=>r.action.op==='resolve').length,1)
    assert.equal(w.entity('form').v.warmth,2)
    assert.equal(w.entity('form').v.work,'due')
    assert.equal(w.entity('shift').v.work,'finished')
    assert.equal(w.entity('air').v.water,1)
    for(const key of ['p:cooling:form','p:work:form','p:emerge:waterfront'])reject(t,x=>{
      const event=x.events.find(r=>r.action.op==='resolve')
      event.changes=event.changes.filter(([k])=>k!==key)
    },/unsupported-changes/)
  }
})
