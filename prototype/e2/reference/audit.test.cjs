'use strict'
// Variants of the public fixtures only. No scene-specific production rules.
const test=require('node:test')
const assert=require('node:assert/strict')
const {World}=require('../engine.cjs')
const P=require('../content/paper.cjs')
const cold=w=>World.restore(JSON.parse(JSON.stringify(w.save())))
const item=(b,id)=>b.entities.find(e=>e.id===id)
const blocked=r=>assert.ok(['blocked','rejected'].includes(r.status),JSON.stringify(r))
const ok=r=>assert.equal(r.status,'ok',JSON.stringify(r))

test('S1 · top surface permit cannot increase the load on an unlicensed lower support',()=>{
  for(const license of [false,true]){
    const b=P.support({licensed:false})
    b.links.push(P.link('permit','board','artist'))
    if(license)b.links.push(P.link('permit','stand','artist'))
    const w=new World(b)
    ok(w.do('owner',{op:'take',item:'board'},'owner-take'))
    ok(w.do('owner',{op:'place',item:'board',on:'stand'},'owner-place'))
    const r=w.do('artist',{op:'place',item:'first',on:'board'},'artist-place')
    if(license)ok(r)
    else blocked(r)
    assert.equal(w.links('on','first','board').length,Number(license))
    assert.equal(w.links('held','first','artist').length,Number(!license))
  }
})

test('S1 · a preloaded handoff cannot outlive a missing original holder',()=>{
  const b=P.support()
  b.links.push(P.link('offered','board','artist'))
  assert.throws(()=>new World(b),/^Error: offer$/)
})

test('S1 · two missing positions are not evidence for a preloaded handoff',()=>{
  for(const bothPresent of [false,true]){
    const b=P.support()
    if(!bothPresent)b.links=b.links.filter(l=>l.kind!=='at'||!['artist','owner'].includes(l.from))
    b.links.push(P.link('offered','first','owner'))
    if(bothPresent)ok(new World(b).do('owner',{op:'receive',item:'first'},'accept'))
    else assert.throws(()=>new World(b),/^Error: offer$/)
  }
})

function nested(outer,inner,position='on'){
  const b=P.support()
  b.links=b.links.filter(l=>!(l.kind==='held'&&l.from==='second')&&!(l.kind==='at'&&l.from==='board'))
  b.links.push(P.link('inside','second','first'),P.link('inside','board','second'))
  item(b,'first').v.opened=outer
  item(b,'second').v.opened=inner
  item(b,'board').caps.push('anchor')
  b.entities.push(P.entity('token','portable',{mass:1,area:1}),P.entity('tag','portable',{mass:1,area:1}))
  b.links.push(P.link('held','token','artist'),P.link(position,'tag','board'))
  return b
}

test('S1 · a closed inner or outer container hides both a support and its dependents',()=>{
  for(const [outer,inner] of [[true,false],[false,true],[false,false]]){
    for(const position of ['on','fixed']){
      let w=cold(new World(nested(outer,inner,position)))
      for(const who of ['artist','owner'])for(const id of ['board','tag'])for(const op of ['inspect','reach','take']){
        const key=[who,id,op].join('-')
        const absent=w.do(who,{op,item:'missing'},'absent-'+key)
        const hidden=w.do(who,{op,item:id},key)
        blocked(hidden)
        assert.deepEqual(hidden,absent)
      }
      w=cold(w)
      for(const who of ['artist','owner'])assert.deepEqual(w.view(who).observations,[])
      assert.equal(w.links(position,'tag','board').length,1)
      assert.equal(w.links('inside','board','second').length,1)
    }
  }
})

test('S1 · a place attempt does not disclose a concealed destination',()=>{
  const w=new World(nested(false,true))
  const attempt=on=>w.do('artist',{op:'place',item:'token',on},'place-'+on)
  const hidden=attempt('board')
  blocked(hidden)
  assert.deepEqual(hidden,attempt('missing'))
  assert.equal(w.links('held','token','artist').length,1)
  assert.equal(w.links('on','token').length,0)
})

test('S1 · observers need access to the contents even when both containers are open',()=>{
  for(const access of [false,true]){
    const b=nested(true,true)
    if(access)for(const x of ['first','second'])b.links.push(P.link('permit',x,'owner'))
    const w=new World(b)
    ok(w.do('artist',{op:'inspect',item:'board'},'inspect'))
    ok(w.do('artist',{op:'reach',item:'board'},'reach'))
    assert.ok(w.view('artist').observations.some(o=>o.ref==='reach'))
    assert.equal(w.view('owner').observations.some(o=>o.subject==='board'),access)
    const direct=w.do('owner',{op:'inspect',item:'board'},'direct')
    if(access)ok(direct)
    else blocked(direct)
  }
})

test('S1 · a nested load still consumes the capacity of the lowest support',()=>{
  for(const limit of [4,5]){
    const b=P.support({limit})
    b.links=b.links.filter(l=>!(l.kind==='held'&&l.from==='second'))
    b.links.push(P.link('inside','second','first'))
    let w=new World(b)
    ok(w.do('artist',{op:'take',item:'board'},'take'))
    ok(w.do('artist',{op:'place',item:'board',on:'stand'},'mount'))
    w=cold(w)
    const attempt=w.do('artist',{op:'place',item:'first',on:'board'},'load')
    // The stand must bear the board, the outer object and its contents.
    const total=['board','first','second'].reduce((s,id)=>s+w.entity(id).v.mass,0)
    assert.equal(total,5)
    if(total>limit)blocked(attempt)
    else ok(attempt)
    assert.equal(w.links('held','first','artist').length,Number(total>limit))
    assert.equal(w.links('on','first','board').length,Number(total<=limit))
    assert.equal(w.links('inside','second','first').length,1)
  }
})

test('S1 · an object cannot rest on its own contents, either at load or by an action',()=>{
  const b=P.support()
  b.links=b.links.filter(l=>!(l.kind==='at'&&l.from==='board'))
  item(b,'board').caps.push('anchor')
  b.links.push(P.link('inside','board','first'))
  const w=new World(b)
  blocked(w.do('artist',{op:'place',item:'first',on:'board'},'cycle'))
  assert.equal(w.links('held','first','artist').length,1)
  assert.equal(w.links('on','first','board').length,0)
  b.links=b.links.filter(l=>!(l.kind==='held'&&l.from==='first'))
  b.links.push(P.link('on','first','board'))
  assert.throws(()=>new World(b),/^Error: cycle$/)
})

test('S1/S2 · permission to manipulate a nearby object does not grant reach across locations',()=>{
  function create(b,actor,remote){
    b.entities.push(P.entity('elsewhere','place'))
    if(remote)b.links.find(l=>l.kind==='at'&&l.from===actor).to='elsewhere'
    return new World(b)
  }
  for(const remote of [true,false]){
    const easel=create(P.support(),'owner',remote)
    ok(easel.do('artist',{op:'take',item:'board'},'take'))
    ok(easel.do('artist',{op:'place',item:'board',on:'stand'},'mount'))
    const removed=easel.do('owner',{op:'remove',item:'board'},'remove')
    if(remote)blocked(removed)
    else ok(removed)
    assert.equal(easel.links('on','board','stand').length,Number(remote))
    const tea=create(P.steep(),'maker',remote)
    tea.advance(1)
    const separated=tea.do('maker',{op:'separate',item:'extract',to:'cup'},'separate')
    if(remote)blocked(separated)
    else ok(separated)
    tea.advance(2)
    assert.equal(tea.links('contact','extract','cup').length,Number(remote))
    assert.equal(tea.entity('cup').v.solute,remote?2:1)
  }
})

test('S2 · an empty cooled vessel becomes active when it receives warm liquid',()=>{
  for(const restart of [true,false]){
    const b=P.steep()
    const other=item(b,'other')
    other.caps.push('cooling')
    other.v.warmth=0
    let w=new World(b)
    w.advance(2)
    ok(w.do('maker',{op:'divide',item:'cup',to:'other',amount:2},'share'))
    for(const id of ['cup','other'])assert.equal(w.entity(id).v.warmth,1)
    if(restart)w=cold(w)
    w.advance(3)
    for(const id of ['cup','other']){
      const {water,solute,warmth}=w.entity(id).v
      assert.deepEqual([water,solute,warmth],[2,1,0])
    }
    assert.equal(w.next,null)
  }
})

test('S3 · competing inlet or outlet claims suspend together while an unrelated process continues',()=>{
  for(const source of [true,false])for(const rename of [true,false]){
    const b=P.catchment({cycles:1,bypass:!source,capacity:source?10:1})
    if(source)item(b,'rain').v.water=1
    b.entities.push(P.entity('vessel','cooling',{warmth:2}))
    if(rename){
      item(b,'a').id='z'
      for(const link of b.links){
        if(link.from==='a')link.from='z'
        if(link.to==='a')link.to='z'
      }
    }
    let w=new World(b)
    w.advance(1)
    assert.equal(w.entity('vessel').v.warmth,1)
    const keys=['p:flow:'+(rename?'z':'a'),'p:flow:b'].sort()
    const flows=()=>w.tasks().filter(([,p])=>p.kind==='flow')
    const stock=()=>['rain','inside','drain'].map(id=>w.entity(id).v.water)
    assert.deepEqual(stock(),[source?1:2,0,0])
    const pending=w.events().filter(e=>e.result.status==='pending')
    assert.equal(pending.length,1)
    assert.equal(pending[0].action.op,'resolve')
    assert.deepEqual(pending[0].action.subjects.sort(),keys)
    assert.deepEqual(flows().map(([k])=>k).sort(),keys)
    const suspended=flows()
    for(const [,p] of suspended){
      assert.equal(p.due,null)
      assert.equal(p.reason,'simultaneous-stock')
    }
    w=cold(w)
    w.advance(9)
    assert.deepEqual(stock(),[source?1:2,0,0])
    assert.deepEqual(flows(),suspended)
    assert.equal(w.entity('vessel').v.warmth,0)
    assert.equal(w.next,null)
  }
})

test('S4 · a hull may disturb the river but may not populate a private container',()=>{
  const w=new World(P.spring())
  w.advance(800)
  const action={op:'disperse',item:'bend',tool:'hull',to:'bag'}
  blocked(w.do('pilot',action,'not-an-outlet'))
  assert.equal(w.entity('bag').v.units,0)
  assert.equal(w.entity('bend').v.units,4)
  ok(w.do('pilot',{...action,to:'loose'},'cross'))
  assert.equal(w.entity('loose').v.units,4)
})

test('S4 · no dispersion is credited when the receiving group has no capacity',()=>{
  for(const capacity of [0,4]){
    const b=P.spring()
    item(b,'loose').limits.units=capacity
    const w=new World(b)
    w.advance(800)
    const moved=w.do('pilot',{op:'disperse',item:'bend',tool:'hull',to:'loose'},'dispatch')
    if(capacity)ok(moved)
    else blocked(moved)
    assert.equal(w.entity('bend').v.units,4-capacity)
    assert.equal(w.entity('loose').v.units,capacity)
  }
})

test('S4 · access to the location does not reveal the individually tracked contents of a private bag',()=>{
  const b=P.spring()
  item(b,'pilot').v.attention=true
  let w=new World(b)
  w.advance(794)
  ok(w.do('q',{op:'collect',item:'bend',to:'bag',instance:'single'},'pick'))
  w.advance(800)
  w=cold(w)
  const control=new World(b)
  control.advance(800)
  for(const op of ['inspect','reach','take']){
    const before=w.view('pilot')
    const action={op,item:'single'}
    const hidden=w.do('pilot',action,'try-'+op)
    blocked(hidden)
    assert.deepEqual(hidden,control.do('pilot',action,'try-'+op))
    assert.deepEqual(w.view('pilot'),before)
  }
  assert.equal(w.links('inside','single','bag').length,1)
  assert.equal(w.entity('bag').v.units,1)
  assert.ok(w.view('q').observations.some(o=>o.subject==='single'))
  for(const who of ['pilot','t'])assert.deepEqual(w.view(who),control.view(who))
})

test('S5 · the recipient of a broken tie must be rechecked, even when it was not resting on the support',()=>{
  for(const alsoTied of [false,true]){
    const b=P.melt({tied:alsoTied})
    b.links.find(l=>l.kind==='on').kind='fixed'
    const w=new World(b)
    w.advance(1)
    assert.equal(w.entity('form').v.phase,'ended')
    assert.equal(w.links('fixed','scarf-1','form').length,0)
    assert.equal(w.links('on','scarf-1','ground').length,Number(!alsoTied))
    assert.equal(w.links('fixed','scarf-1','branch').length,Number(alsoTied))
    assert.equal(w.entity('puddle').v.water,1)
  }
})

test('S4 · a duplicate unknown confirmation is still pending; reloading never revives an unavailable report',()=>{
  let w=new World(P.spring())
  w.advance(792)
  ok(w.do('q',{op:'observe',item:'bend'},'observe'))
  const action={op:'report',item:'bend',to:'t',message:'m',source:'observe'}
  ok(w.do('q',action,'say'))
  const confirm=(stage,id=stage)=>w.confirm(w.scope,{message:'m',to:'t',stage},id)
  ok(confirm('sent'))
  assert.equal(confirm('unknown').status,'pending')
  const old=w.scope
  w=cold(w)
  assert.deepEqual(w.confirm(old,{message:'m',to:'t',stage:'unknown'},'unknown'),{status:'rejected',code:'scope'})
  assert.equal(confirm('unknown','recheck').status,'pending')
  assert.equal(confirm('unknown').status,'pending')
  assert.equal(w.do('q',action,'say').status,'pending')
  assert.deepEqual(w.view('t').observations,[])
  ok(confirm('delivered'))
  ok(confirm('read'))
  assert.equal(w.view('t').observations.length,1)
  const read=w.save()
  for(const r of [w.do('q',action,'say'),confirm('unknown'),confirm('sent')]){
    assert.deepEqual(r,{status:'ok',code:'read'})
  }
  assert.deepEqual(w.save(),read)
  ok(confirm('withdrawn'))
  w=cold(w)
  const before=w.save()
  for(const receipt of [confirm('read'),confirm('unknown'),w.do('q',action,'say')]){
    assert.deepEqual(receipt,{status:'rejected',code:'source'})
  }
  assert.deepEqual(w.view('t').observations,[])
  assert.deepEqual(w.save(),before)
})
