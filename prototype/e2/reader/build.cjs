'use strict'
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {createHash}=require('node:crypto')
const {readSource,compile,sha}=require('./data.cjs')
const edition=require('./edition.json')
const target=path.join(__dirname,'index.html')
const local=name=>fs.readFileSync(path.join(__dirname,name),'utf8').replace(/\r\n?/g,'\n')
function build(){
  const source=readSource()
  const data=compile(source)
  const script=local('app.js')
  const style=local('style.css')
  const digest=createHash('sha256').update(script).digest('base64')
  assert.ok(!/<\/script/i.test(script)&&!/<\/style/i.test(style))
  const records=JSON.stringify(data).replaceAll('<','\\u003c')
  const substitutions={SCRIPT:script,STYLE:style,DATA:records,SCRIPT_SHA:digest}
  const count={}
  const html=local('shell.html').replace(/__([A-Z_]+)__/g,(_,k)=>{
    assert.ok(Object.hasOwn(substitutions,k))
    count[k]=(count[k]||0)+1
    return substitutions[k]
  })
  assert.deepEqual(count,{SCRIPT:1,STYLE:1,DATA:1,SCRIPT_SHA:1})
  const bytes=Buffer.from(html)
  assert.ok(bytes.length<=edition.maxPageBytes,'HTML exceeds edition size limit')
  return {bytes,receipt:{
    source:edition.version,indexSha256:edition.indexSha256,
    archiveObjects:source.index.vaultKeys.length,executions:source.index.runs,
    projectedPages:data.pages.length,projectedReviews:data.reviews.length,
    registrations:data.items.length,opportunities:data.stats.all.opportunities,
    effect:data.stats.all.effect,registered:data.stats.all.registeredEffects,
    fixed:data.stats.all.alsoFixed,bytes:bytes.length,sha256:sha(bytes)
  }}
}
if(require.main===module){
  const [flag='--verify',...extras]=process.argv.slice(2)
  assert.ok(['--write','--verify'].includes(flag)&&!extras.length,'use --write or --verify')
  const {bytes,receipt}=build()
  if(flag==='--write'){
    assert.ok(!fs.existsSync(target)||fs.lstatSync(target).isFile())
    fs.writeFileSync(target,bytes)
  }
  assert.ok(bytes.equals(fs.readFileSync(target)),'stale index.html')
  console.log(JSON.stringify(receipt,null,2))
}
module.exports={build,target}
