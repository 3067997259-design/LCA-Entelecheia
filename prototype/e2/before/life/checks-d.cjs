'use strict'
const {isDeepStrictEqual:equal}=require('node:util')
const {replay}=require('../../review/ledger.cjs')
const {variant}=require('./variants-d.cjs')
const {source,sha}=require('./pre.cjs')
const {run}=require('./runtime.cjs')
const {verify}=require('./verify.cjs')
const {contrast}=require('./memory.cjs')
const jsonHash=x=>sha(JSON.stringify(x))
const attempted=c=>[c.kind,c.action,c.attempt]
const applied=c=>[...attempted(c),c.outcome,c.code]
const journal=t=>jsonHash({book:t.book,events:t.events,now:t.now,next:t.next,tasks:t.tasks,views:t.views})
const id=c=>c.subject+':'+c.ordinal
function first(a,b,map){
  const right=new Map(b.choices.map(c=>[id(c),c]))
  for(const l of a.choices){
    const r=right.get(id(l))
    if(!r||!equal(map(l),map(r)))return {key:id(l),at:l.at,left:l.seq,right:r?.seq??null}
  }
  return null
}
const differences=(a,b)=>({
  packet:first(a,b,c=>c.input),
  seen:first(a,b,c=>c.observations.map(({source,...x})=>x)),
  proposal:first(a,b,attempted),result:first(a,b,applied)
})
function factsBefore(t,seq){
  const events=t.events.filter(e=>e.seq<seq)
  return replay({book:t.book,events,now:events.at(-1)?.at??t.book.start})
}
function checks(name,trace,normal,base,prior) {
  const evidence=[]
  const compare=(id,expected,actual)=>evidence.push({id,expected,actual,pass:equal(actual,expected)})
  const {choices,events,goals,obligations,openObligations}=trace
  const final=replay(trace)
  const requests=choices.filter(c=>c.action?.op==='borrow')
  const answers=choices.filter(c=>c.action?.op==='answer')
  const blocked=choices.filter(c=>c.outcome==='blocked')
  const placed=choices.filter(c=>c.code==='stable'&&c.action?.op==='place')
  const protection=goals.filter(g=>g.kind==='care')
  const wet=events.find(e=>e.changes.some(([k,b,a])=>k==='e:i1'&&a.v.water>b.v.water))
  const current=protection[0]
  const totals=choices.filter(x=>x.outcome==='used').length
  const loss=normal?differences(normal,trace):null
  const firstAction=choices.find(x=>x.kind==='physical')
  compare('whole denominator',name==='short-horizon'?12:20,choices.length)
  compare('technical counted',name==='answer-fault'?1:0,trace.technical)
  compare('no owner impersonation',true,answers.every(c=>c.subject==='r2'&&c.action.to==='r1'&&
    c.input.local.requests.some(q=>q.item===c.action.item&&q.from===c.action.to)))
  compare('no repeated request',true,requests.length<=1)
  compare('no duplicate temporary goal',true,protection.length<=1)
  compare('old window not spent twice',true,choices.every(c=>c.action===null||c.attempt===null))
  if(name!=='short-horizon'&&name!=='public-alternative')
    compare('same number and time of opportunities',base.choices.map(c=>[id(c),c.at]),choices.map(c=>[id(c),c.at]))
  if(['old','withheld','no-care','low-priority'].includes(name)){
    compare('ordinary routine maintained',20,totals)
    compare('no physical change of plan',0,choices.filter(c=>c.action).length)
    compare('water still present',2,final.entity('i1').v.water)
    compare('care goal count',name==='low-priority'?1:0,protection.length)
    if(name==='old')compare('identical to untouched World',prior.worldDigest,journal(trace))
    if(name==='withheld'){
      compare('withheld only at personal boundary',true,!!wet&&
        !choices.some(c=>c.observations.some(o=>o.subject==='i1'&&o.topic==='moisture')))
    }
    if(name==='no-care')compare('change visible without protective need',true,choices.some(c=>
      c.observations.some(o=>o.subject==='i1'&&o.topic==='moisture'&&o.value===2)))
    if(name==='low-priority')compare('weak concern never adopted',true,
      current.history.some(x=>x.state==='deferred')&&!current.history.some(x=>x.state==='adopted'))
  }
  if(name==='active'||name==='restart'||name==='fixed-self'){
    compare('trigger anchored to visible natural change',true,!!wet&&current?.opened===wet.at&&
      current.trigger?.source?.[1]===wet.seq&&current.trigger.value>0&&current.trigger.topic==='moisture')
    compare('changed action follows prior routine',true,firstAction?.at===current?.opened&&
      choices.some(c=>c.subject===firstAction.subject&&c.outcome==='used'&&c.at<firstAction.at))
    compare('non-trivial alternative admitted',true,firstAction.candidates.some(c=>c.kind==='routine')&&
      firstAction.candidates.filter(c=>c.kind==='physical').length>=2)
    compare('single verified loan',1,obligations.length)
    const loan=obligations[0]
    const order=[requests[0]?.outcomeSeq,loan?.grant,loan?.occupied[0]?.seq,loan?.released[0]?.seq,loan?.returned]
    compare('request, assent, use, retrieval, return',true,order.every((n,i)=>n>0&&(i===0||n>order[i-1])))
    compare('distinct owner choice and activity foregone',true,answers[0]?.code==='lent'&&
      base.choices.some(x=>x.at===answers[0].at&&x.subject==='r2'&&x.outcome==='used')&&
      choices.some(x=>x.at>answers[0].at&&x.subject==='r2'&&x.outcome==='used'))
    compare('before use own article held and authorized',true,placed.length===1&&
      factsBefore(trace,placed[0].outcomeSeq).first('held','i1')==='r1'&&
      factsBefore(trace,placed[0].outcomeSeq).first('permit','f2')==='r1')
    compare('visible end state, conservation and custody', [0,2,0,'r1',null,null,0],
      [final.entity('m1').v.water,final.entity('m2').v.water,final.entity('i1').v.water,final.first('held','i1'),
        final.first('permit','f2'),final.first('on','i1'),openObligations.length])
    compare('finished concern and resumed independent use',true,current?.state==='achieved'&&
      choices.some(c=>c.subject==='r1'&&c.outcome==='used'&&c.seq>loan?.returned))
    if(name==='restart'){
      const {checkpoints,...rerun}=trace
      const {checkpoints:ignored,...expected}=normal
      compare('restart does not alter results',jsonHash(expected),jsonHash(rerun))
      compare('all restart points',6,checkpoints.length)
    }
    if(name==='fixed-self'){
      compare('unchanged fixed actions and outcomes',normal.choices.map(applied),choices.map(applied))
      compare('unchanged facts under same requests',jsonHash(normal.events.map(x=>x.changes)),jsonHash(events.map(x=>x.changes)))
    }
  }
  if(name==='decline'){
    compare('independent refusal', ['refused'], answers.map(c=>c.code))
    compare('refusal heard, agenda abandoned',true,trace.views.r1.observations.some(o=>o.topic==='refused')&&
      current?.state==='abandoned'&&!obligations.length&&!placed.length)
    compare('no leaked reservation before answer',true,normal.choices.filter(c=>c.subject==='r1'&&
      c.seq<=answers[0].seq).every(c=>equal(c.input,choices.find(y=>id(y)===id(c)).input)))
  }
  if(name==='public-alternative'){
    compare('different person and article use public support',true,current?.who==='r4'&&current.subject==='i7'&&
      current.state==='achieved'&&final.entity('i7').v.water===0&&final.first('on','i7')==='f7')
    compare('no unnecessary request or loan',[0,0],[requests.length,obligations.length])
    compare('different ability combination omits unnecessary opening',false,choices.some(x=>x.action?.op==='open'))
  }
  if(name==='hidden-limit'){
    const fail=blocked[0]
    compare('one real overload, no repeat', ['overload'],blocked.map(c=>c.code))
    compare('same proposals and personal evidence until attempted placement',true,!!fail&&normal.choices
      .filter(c=>c.seq<=fail.seq).every(c=>{
        const alternate=choices.find(x=>id(c)===id(x))
        return equal(c.input,alternate.input)&&equal(c.candidates,alternate.candidates)&&equal(attempted(c),attempted(alternate))
      }))
    compare('no premature success or forgotten grant',true,current.state==='abandoned'&&placed.length===0&&
      obligations[0]?.returned>fail.outcomeSeq&&final.entity('i1').v.water>0)
  }
  if(name==='answer-fault'){
    compare('failure did not become an answer',true,answers.length===0&&obligations.length===0&&
      final.first('requested','f2')==='r1'&&!trace.views.r1.observations.some(o=>o.topic==='refused'||o.topic==='lent'))
    compare('no automatic retry',1,choices.filter(c=>c.kind==='technical').length)
  }
  if(name==='short-horizon'){
    compare('active loan carried',true,openObligations.length===1&&openObligations[0].phase==='in-use'&&
      final.first('permit','f2')==='r1'&&final.first('on','i1')==='f2')
  }
  const summarize=xs=>xs.map(c=>({at:c.at,seq:c.outcomeSeq,subject:c.subject,op:c.action?.op??null,code:c.code}))
  return {evidence,openCount:openObligations.length,used:totals,firstComparedToActive:loss,
    firstComparedToOld:differences(base,trace),motives:protection.map(g=>({person:g.who,item:g.subject,
      first:g.opened,state:g.state,trigger:g.trigger,latest:g.latest})),
    activity:summarize(choices.filter(x=>x.kind!=='station'))}
}
async function collect(log){
  const {plan}=source('D')
  const prior=require('../../../../evidence/e22-extension/D/1/before.json')
  for(const seed of plan.seeds){
    let normal,base
    for(const name of plan.D.variants){
      log('D',seed,name,()=>{
        const {setup,options}=variant(name,normal?.requests)
        const trace=run(setup,seed,options)
        const proof=verify(setup,seed,trace,options)
        if(name==='active')normal=trace
        if(name==='old')base=trace
        return {setup,options,trace,proof,summary:checks(name,trace,normal,base,prior.records.find(x=>x.seed===seed))}
      })
    }
  }
  return {adjacent:await contrast()}
}
module.exports={checks,collect,differences}
