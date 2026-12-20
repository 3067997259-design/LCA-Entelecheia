'use strict'
// Compare every row and every original archive. The immutable historical
// probes include exact source hashes. Validate the current digests against
// the current files and compare the decoded observations separately.
const fs=require('node:fs'),a=require('node:assert/strict'),path=require('node:path')
const {createHash}=require('node:crypto')
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const base=path.resolve(__dirname,'../evidence/e22-extension/C')
const read=f=>fs.readFileSync(path.join(base,f))
const get=f=>JSON.parse(read(f+'.json'))
const program=f=>fs.readFileSync(path.resolve(__dirname,'../prototype/e2/before',f))
const changes=[],differences=[]
function check(before,after){
  const x=get(before+'/index'),y=get(after+'/index')
  const {cost:xc,files:xf,...xa}=x,{cost:yc,files:yf,...ya}=y
  a.deepEqual(xa,ya)
  a.deepEqual(Object.keys(xf).sort(),Object.keys(yf).sort())
  a.equal(Object.keys(xf).length,9)
  const unchanged=[]
  for(const key of Object.keys(xf)){
    const old=read(before+'/'+key),now=read(after+'/'+key)
    a.equal(sha(old),xf[key])
    a.equal(sha(now),yf[key])
    if(key!=='reports.json'){
      a.ok(old.equals(now),key)
      unchanged.push(key)
    }
  }
  const old=get(before+'/reports'),now=get(after+'/reports')
  a.equal(old.length,141)
  a.equal(now.length,old.length)
  const deltas=[]
  for(const [i,row] of now.entries()){
    const {ordinal,name,arm,kind,seed}=row
    a.equal(ordinal,i+1)
    const prior=old[i]
    a.deepEqual(Object.keys(row).sort(),Object.keys(prior).sort())
    for(const field of Object.keys(row)){
      if(JSON.stringify(row[field])===JSON.stringify(prior[field]))continue
      const was=prior[field],value=row[field]
      if(field==='view'){
        a.equal(name,'activity')
        a.ok((ordinal>=25&&ordinal<=30)||(ordinal>=136&&ordinal<=141))
        a.match(was,/^[a-f0-9]{64}$/)
        a.match(value,/^[a-f0-9]{64}$/)
      }else{
        a.equal(before,'v1')
        a.equal(name,'unbounded')
        a.equal(field,'public')
        a.equal(was,false)
        a.equal(value,true)
        a.ok([130,131,132].includes(ordinal))
      }
      deltas.push({ordinal,name,kind,arm,seed,field,was,now:value})
    }
  }
  if(before==='v1')a.deepEqual(deltas,get('v2/revision').deltas)
  else{
    a.deepEqual(deltas.map(d=>d.ordinal),[25,26,27,28,29,30,136,137,138,139,140,141])
    const annotations=[
      ['099891ca73d9593da95f8272d1c9119c9f286f10e96e4192990b8deeac4984b7','590890448680343e3bfcc428eddaed42a46b6b0302a631cecf8d8ed29d4a70ea'],
      ['9461d42bd528fdc464037ac3e4423c705cb25f9d1381f6af067d23cf9d813e05','c27db3787bc2b0dbdcb8b5c1f26810d854f5b36e8cdc77753a76b7c3331a9004']]
    for(const [i,d] of deltas.entries())a.deepEqual([d.was,d.now],annotations[Math.floor(i/3)%2])
  }
  changes.push({before,after,from:sha(read(before+'/index.json')),to:sha(read(after+'/index.json')),unchanged,deltas})
}
check('v1','v2')
check('v2','v3')
const old=get('review/cross-C'),now=get('review-3/cross')
const {programRevisions:w,inputs:first,...baseline}=old
const {programRevisions:v,inputs:last,...audited}=now
a.deepEqual(baseline,audited)
for(const [name,key] of Object.entries(v))a.equal(sha(program(name)),key,name)
for(const name of Object.keys(w))a.ok(v[name])
a.deepEqual(Object.keys(first),Object.keys(last))
for(const name of Object.keys(first)){
  a.equal(first[name],sha(read('v2/'+name)))
  a.equal(last[name],sha(read('v3/'+name)))
}
const {modules:mi,probes:before,...prior}=get('review/compare-current')
const {modules:mf,probes:after,...current}=get('review-3/paired')
a.deepEqual(prior,current)
a.deepEqual(mi.map(x=>x[0]),mf.map(x=>x[0]))
for(const [name,key] of mf)a.equal(sha(JSON.stringify(program(name).toString('utf8'))),key,name)
a.equal(before.length,15)
a.equal(after.length,15)
for(const [i,trial] of after.entries()){
  const {digest:was,...old}=before[i],{digest:now,...row}=trial
  a.deepEqual(row,old)
  a.ok(row.equal&&!row.changed&&Object.values(row.net).every(n=>!n))
  a.equal(was[0],was[1])
  a.equal(now[0],now[1])
  if(was[0]!==now[0]){
    a.equal(row.name,'activity')
    differences.push({i,was:was[0],now:now[0]})
  }
}
a.deepEqual(differences.map(x=>x.i),[9,10,11,12,13,14])
const {version:vo,...a0}=get('review/interventions-current')
const {version:vn,...a1}=get('permissions/interventions-after')
a.deepEqual(a0,a1)
a.equal(a0.rows.length,10)
const initial=get('admission/before'),lastAdmission=get('admission/after')
a.equal(initial.rows.length,69)
a.equal(lastAdmission.rows.length,70)
a.equal(initial.failed,55)
a.equal(lastAdmission.failed,0)
a.deepEqual(initial.rows.map(r=>r.source),lastAdmission.rows.slice(0,69).map(r=>r.source))
a.equal(get('permissions/before').failed,90)
a.equal(get('permissions/after').failed,0)
a.equal(get('permissions/after').rows.length,140)
const out={scope:'C successive archives + original permission and admission checks',changes,
  original:audited.original,paired:{count:15,differences},interventions:10,permissions:140,admission:{original:69,additional:1}}
console.log(JSON.stringify(out,null,2))
