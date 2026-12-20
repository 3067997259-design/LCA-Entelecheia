'use strict'
const test=require('node:test'),a=require('node:assert/strict')
const {World}=require('../engine.cjs')
const P=require('../content/paper.cjs')
const L=require('../content/local.cjs')

test('S1×S2×S5 · 晾干取本区间支撑，失效后不再降温或触发依赖展开',()=>{
  for(const flow of ['dry','z-dry'])for(const fixed of [true,false]){
    const b=P.melt()
    const get=id=>b.entities.find(e=>e.id===id)
    const ice=get('form'),scarf=get('scarf-1')
    ice.caps.push('cooling','material')
    Object.assign(ice.v,{warmth:3,air:true})
    scarf.caps.push('articulated')
    Object.assign(scarf.v,{opened:true,water:1})
    scarf.limits={water:1}
    b.entities.push(P.entity('bank','place'),P.water('air',0,2))
    b.links.push(P.link('at','form','bank'),P.link('at','ground','bank'))
    if(fixed){
      b.links=b.links.filter(e=>e.kind!=='on')
      b.links.push(P.link('fixed','scarf-1','form'))
      // The original exposed rule samples the top surface of an on chain.
      scarf.v.air=true
    }
    b.cells=L.fishing().cells
    b.cells[0].depends='form'
    P.flow(b,flow,'water','scarf-1','air',{condition:'exposed'})
    const w=new World(b)
    w.advance(6)
    const warm=new World(b)
    warm.advance(1,{limit:1})
    const cold=World.restore(warm.save())
    cold.advance(6)
    a.deepEqual(cold.events(),w.events())
    a.equal(w.entity('form').v.warmth,2)
    a.equal(w.entity('air').v.water,1)
    a.equal(w.entity('scarf-1').v.water,0)
    a.equal(w.entity('form').v.phase,'ended')
    a.equal(w.events().filter(e=>e.action.op==='cooling').length,1)
    a.equal(w.events().some(e=>e.action.op==='emerge'),false)
    a.deepEqual(w.tasks(),[])
    a.equal(w.events().filter(e=>e.action.op==='resolve').length,1)
  }
})

test('S2×S5 · 同刻物质先把各自的账算清，再共同退出。同义改名、换序、分段、重开一致',()=>{
  for(const prefix of ['a','z'])for(const reverse of [true,false])for(const n of [1,2,3]){
    const b=P.melt()
    const stock=b.entities.find(e=>e.id==='form')
    stock.caps.push('material')
    stock.v.solute=n
    stock.limits.solute=3
    for(const suffix of ['a','b']){
      const receiver='cup-'+suffix
      b.entities.push(P.entity(receiver,'material',{solute:0},{solute:2}))
      P.flow(b,prefix+suffix,'solute','form',receiver,{cycles:2})
    }
    if(reverse){b.links.reverse();b.entities.reverse()}
    const full=new World(b)
    full.advance(4)
    const w=new World(b)
    w.advance(1,{limit:1})
    const copy=World.restore(w.save())
    copy.advance(4)
    a.deepEqual(copy.events(),full.events())
    a.deepEqual(full.tasks(),[])
    a.equal(full.events().length,1)
    a.equal(full.entity('form').v.phase,'ended')
    a.equal(full.entity('form').v.solute,n<2?n:n-2)
    a.equal(full.entity('puddle').v.water,1)
    for(const id of ['cup-a','cup-b'])a.equal(full.entity(id).v.solute,n<2?0:1)
    a.equal(full.events()[0].result.status,n<2?'pending':'ok')
    a.equal(full.events()[0].audit.streams.length,3)
    a.equal(full.links('on','scarf-1')[0].to,'ground')
  }
})
