'use strict'
const a=require('node:assert/strict'),t=require('node:test')
const {extract}=require('./index.cjs')
function read(s){return extract(s+'。').fields.map(f=>[f.path,f.value])}
t('意愿、情态和礼貌动词不能变成另一个主体的名字',()=>{
  for(const id of ['r1','晴汐']){
    for(const word of ['想','或','应','试图','计划','预计','本来想','不想','很想','很可能','想要','想继续','只想','想要继续','本可以','应当','希望','将会']){
      a.deepEqual(read(id+word+'在yard'),[],id+word)
    }
    for(const word of ['请','应当让','未来','明天','最终','以前','之后','据我所知','听说','假定','假使','据推断','曾经','下雨时'])
      a.deepEqual(read(word+id+'在yard'),[],word+id)
  }
})
t('时间状语和复合谓语不能编造成位置，语法外原句按原文标疑',()=>{
  for(const s of ['s1在yard时开放','r1在yard的时候不注意四周','r1在yard停留','r1在yard工作','晴汐在窗台睡觉',
    '晴汐在窗台的时候不注意四周','店主在店里时开放','猫本来想在窗台睡觉']){
    a.deepEqual(read(s),[],s)
    const r=extract(s+'。')
    a.equal(r.claims[0].quote,s)
    a.ok(r.gaps.length||r.claims[0].disposition==='excluded')
  }
})
t('已不和不再仍有否定，不能把否定前缀拼成新名字',()=>{
  for(const id of ['r1','晴汐']){
    const s=id+'已不在yard'
    a.deepEqual(read(s),[['link/at/'+id+'/yard',false]])
    a.deepEqual(read(id+'不再注意四周'),[['entity/'+id+'/v/attention',false]])
  }
  for(const id of ['s1','咖啡馆'])a.deepEqual(read(id+'不再开放'),[['entity/'+id+'/v/active',false]])
})
t('无效许可不被肯定，明确否定不能变成另一个授权人',()=>{
  for(const word of ['还未','没','未曾','根本没','从未','未明确','并没有','不曾','不愿','想','将','打算','计划']){
    const s='店主'+word+'许可晴汐使用画架'
    const r=read(s)
    a.ok(!r.some(([k,v])=>k==='link/permit/画架/晴汐'&&v===true),s)
    a.ok(!r.some(([k,v])=>k.startsWith('authority/')&&v!=='店主'),s)
  }
})
t('明示的姓名、现时归属与许可必须同时保留，未将来时降格成初态',()=>{
  const clauses='晴汐是居民，在河边。老板是外控人，在河边。画架属于老板。老板许可晴汐使用画架'
  const r=new Map(read(clauses))
  for(const k of ['link/at/晴汐/河边','link/at/老板/河边','link/owner/画架/老板','link/permit/画架/晴汐'])a.equal(r.get(k),true,k)
  a.equal(r.get('authority/画架/晴汐'),'老板')
  for(const k of ['未来','当时','明天','假使'])a.deepEqual(read(k+'晴汐是居民'),[])
})
