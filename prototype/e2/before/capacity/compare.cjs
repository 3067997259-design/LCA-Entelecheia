'use strict'
const {isDeepStrictEqual:equal}=require('node:util')
const {codeOrder}=require('../source/terms.cjs')
const comparable=f=>!f.path.startsWith('display/')&&!f.path.endsWith('/minutes')
function normalized(f,choices){
  if(!f)return null
  const {source,type,unit,domain=null,reason=null,rule=null}=f
  const value=Array.isArray(f.value)&&unit==='uses'?[...f.value].sort():f.value
  return {source,type,unit,domain,value,reason,rule,proposed:Object.hasOwn(choices,f.path)?choices[f.path]:null}
}
function compareTranscripts(a,b){
  const fields=d=>new Map(d.fields.filter(comparable).map(f=>[f.path,f]))
  const left=fields(a),right=fields(b)
  const quotes=d=>new Map(d.claims.map(c=>[c.id,c.quote]))
  const aQuotes=quotes(a),bQuotes=quotes(b)
  const keys=[...new Set([...left.keys(),...right.keys()])].sort(codeOrder)
  const delta=[],equivalent=[],sharedDefaults=[],sharedUnresolved=[],commonCandidates=[],unmatched=[]
  let count=0
  for(const path of keys){
    const f=left.get(path),g=right.get(path)
    const x=normalized(f,a.choices??{}),y=normalized(g,b.choices??{})
    if(!f||!g){
      const item=f??g
      unmatched.push({path,side:f?'A':'B',category:item.source==='unknown'?'gap':
        !item.claims?.length&&!item.rule?'unsupported-addition':'one-sided',source:item.source})
      continue
    }
    count++
    if(!equal(x,y)){
      let category=x.source==='candidate'||y.source==='candidate'?'candidate-choice':
        x.source==='unknown'||y.source==='unknown'?'gap':x.unit!==y.unit?'unit':x.source==='explicit'&&y.source==='explicit'?'explicit-conflict':'different-rule'
      if(x.unit===y.unit&&equal(x.value,y.value)&&x.reason===y.reason&&x.proposed===y.proposed&&
        [x.source,y.source].every(k=>k==='explicit'||k==='derived')){
        equivalent.push({path,how:'normalized-unit'})
        continue
      }
      delta.push({path,category,left:x,right:y})
    }else if(x.source==='rule')sharedDefaults.push(path)
    else if(x.source==='unknown')sharedUnresolved.push(path)
    else if(x.source==='candidate')commonCandidates.push(path)
    else if(!equal(f.claims.map(k=>aQuotes.get(k)),g.claims.map(k=>bQuotes.get(k))))
      equivalent.push({path,how:'synonym-or-equivalent'})
  }
  const extras=d=>d.gaps.filter(g=>g.reason==='missing-law'||g.reason==='unsupported-clause').map(g=>({path:g.path,reason:g.reason}))
  return {format:'comparison/2',basis:'stable first-letter keys and normalized units',total:keys.length,comparable:count,
    differing:delta.length,delta,equivalent,unmatched,sharedDefaults,sharedUnresolved,commonCandidates,missing:{A:extras(a),B:extras(b)},
    displayOnly:[a,b].map(d=>d.fields.filter(f=>f.path.startsWith('display/')).map(f=>f.path)),
    compilerShared:true,independentUnderstanding:'pending',unverifiedAgreement:true}
}
module.exports={compareTranscripts}
