'use strict'
// The restricted child sees one structural setup, its seed and optionally a
// list of previously requested uses. No headers, hypotheses or observers.
const {run}=require('./runtime.cjs')
const {readFileSync}=require('node:fs')
const path=require('node:path')
function runOne(line){
  const {keys}=require('../../kernel/store.cjs')
  const data=JSON.parse(line)
  keys(data,['setup','seed'],['fixed'])
  const trace=run(data.setup,data.seed,Object.hasOwn(data,'fixed')?{fixed:data.fixed}:{})
  return JSON.stringify(trace)
}
if(require.main===module){
  try{
    if(!process.permission||process.permission.has('fs.write',__filename)||
      process.permission.has('fs.read',path.resolve(__dirname,'truth.cjs'))||
      process.permission.has('child')||process.permission.has('worker'))throw Error('isolation')
    const json=runOne(readFileSync(0,'utf8'))
    const runtime=Object.keys(require.cache).map(file=>path.relative(path.resolve(__dirname,'../..'),file)
      .split(path.sep).join('/')).sort()
    const {userCPUTime,systemCPUTime,maxRSS}=process.resourceUsage()
    process.stderr.write(JSON.stringify({runtime,userCPUTime,systemCPUTime,maxRSS}))
    process.stdout.write(json)
  }catch(error){
    const reason=String(error.message)
    process.stderr.write(JSON.stringify({error:/^[A-Za-z0-9_-]{1,80}$/.test(reason)?reason:'invalid-packet'}))
    process.exitCode=1
  }
}
module.exports={runOne}
