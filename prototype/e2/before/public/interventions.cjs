'use strict'
// Public compiler.test.cjs withOwner and attempt, plus the already independent
// north section from public hydro. No question, engine or private receipt.
const path=require('node:path'),fs=require('node:fs')
const base=path.resolve(__dirname,'..')
const load=k=>require(path.join(base,k))
const {compile,validateTranscription}=load('compile.cjs')
const {digest}=load('source/index.cjs')
const part='从第0格到第4格。yard是地点。r1是外控人，在yard，注意四周。画架是便携物，在yard，面积1方，质量1重。画架明确公用。'
const attempt='干预i001在第3格由r1尝试拿取画架。'
const north='north是地点。'+fs.readFileSync(path.join(base,'public/hydro.txt'),'utf8').split(/\r?\n/).filter(s=>/^(s8在|r8是)/u.test(s)).join('')
const tests=[
  ...['禁止外界干预。','无外界干预。','不许外界干预。','不允许外界干预。','不准外界干预。',
    '禁止在第3格拿取画架。','不得在第3格拿取画架。'].map(extra=>({extra,expect:'blocked'})),
  ...[attempt.replace('3格','2格'),attempt.replace('拿取','借用')].map(extra=>({extra,expect:'conflict'})),
  {extra:'',expect:'positive'}
]
const files=['source/clauses.cjs','source/read.cjs','capacity/prepare.cjs','capacity/graph.cjs','compile.cjs']
const version=Object.fromEntries(files.map(f=>[f,digest(fs.readFileSync(path.join(base,f),'utf8'))]))
const rows=tests.map(({extra,expect})=>{
  const text=part+extra+attempt+north
  const result={extra,expect,digest:digest(text)}
  try{
    const r=compile(text)
    const v=r.variants[0]
    const names=new Map(r.aliases.entities)
    const actual=v.setup?.inputs??[]
    const evidence=r.claims.find(q=>q.quote===extra.slice(0,-1))
    const facts=validateTranscription(text,r)
    const unaffected=['north','s8','r8'].every(x=>v.setup?.entities.some(e=>e.id===names.get(x)))
    const handled=r.gaps.some(g=>g.reason!=='unsupported-clause')
    const expected=(expect==='positive'?actual.length===1:actual.length===0&&handled)
    return {...result,facts,unaffected,submitted:actual.map(x=>x.at),
      scope:evidence&&[evidence.certainty,evidence.authority,evidence.polarity],
      gaps:r.gaps.map(g=>[g.path,g.reason]),pass:!!(expected&&unaffected&&facts)}
  }catch(e){return {...result,error:e.message,pass:false}}
})
console.log(JSON.stringify({version,part,attempt,north,rows},null,2))
process.exitCode=rows.every(r=>r.pass)?0:1
