'use strict'
// Six already published fixed controls have a genuine two-inlet threshold.
// That fact alone cannot stand in for a free decision to mount the article.
const {readFileSync:read}=require('node:fs')
const {gunzipSync}=require('node:zlib')
const {createHash}=require('node:crypto')
const {observe}=require('../review.cjs')
const sha=x=>createHash('sha256').update(x).digest('hex')
const file='evidence/e22-extension/E/1/records.jsonl.gz'
const archive=read(file)
const report={archive:sha(archive),fixed:0,positive:[],ok:false}
for(const line of gunzipSync(archive).toString().trimEnd().split('\n')){
  const {key,trace}=JSON.parse(line)
  if(!trace?.choices?.some(c=>c.mode==='fixed'))continue
  report.fixed++
  const action=trace.choices.find(c=>c.mode==='fixed'&&c.kind==='physical'&&c.action.op==='place'&&c.outcome==='ok')
  const birth=trace.events.find(e=>e.action.op==='emerge'&&e.result.status==='ok')
  if(!birth||!action)continue
  const keyRead='r:on:'+action.action.item+':'+action.action.on
  const flow=trace.events.filter(e=>['resolve','flow'].includes(e.action.op)&&e.seq<birth.seq&&
    e.reads.some(([k,n])=>k===keyRead&&n===action.outcomeSeq)&&
    e.changes.some(([k,b,a])=>k==='e:'+action.action.item&&a.v.water<b.v.water)).map(e=>e.seq)
  if(!flow.length)continue
  const all=observe(trace),path='entity/'+birth.result.instance
  const controlled=all.controlled?.find(x=>x.path===path)
  const mount=controlled?.controls?.find(x=>x.seq===action.outcomeSeq)
  const claimed=all.effects.some(x=>x.path===path)
  report.positive.push({key,digest:sha(line),path,mode:action.mode,place:action.outcomeSeq,flow,birth:birth.seq,
    net:all.net.some(x=>x.path===path&&x.before===false&&x.after===true),claimed,mount:mount??null})
}
report.ok=report.fixed===27&&report.positive.length===6&&report.positive.every(x=>x.net&&!x.claimed&&x.mount?.mode==='fixed')
console.log(JSON.stringify(report,null,2))
if(!report.ok)process.exitCode=1
