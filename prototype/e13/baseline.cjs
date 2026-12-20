'use strict'
const {Trial,seed}=require('../e1/bench-core.cjs')
const {instruction}=require('../e1/providers.cjs')
const {play}=require('../e1/blind.js')
const original=require('../../examples/e1-blind.json')
const assert=require('node:assert/strict')

// Extension disabled. Only the old trial's fixed local strategy is reachable.
async function baseline(){
  const pair=1, runs=[]
  const reference=play({},seed)
  for(const arm of ['A','B']){
    const trial=new Trial({mode:'local',basis:'original',arm,cap:24,timeoutSeconds:240},()=>{throw Error('transport')})
    const firstInput=trial.state().next
    assert.deepEqual(firstInput,original)
    const rounds=[]
    while(!trial.end){
      const input=trial.state().next
      const {state:a,row}=await trial.step(trial.index)
      assert.deepEqual(row.proposal,reference.attempts[rounds.length].proposal)
      rounds.push({...row,input,after:{wet:a.wet,loans:a.held,work:a.work,intervals:a.clock}})
    }
    const s=trial.state(),c=trial.c
    assert.equal(s.requests,0)
    assert.equal(s.end,'stopped')
    assert.equal(rounds.length,reference.attempts.length)
    assert.equal(s.work,reference.shopWork)
    assert.equal(s.clock,reference.intervals)
    assert.deepEqual(s.wet,[0,0])
    assert.equal(s.held,0)
    const summary={pair,arm,basis:c.basis,timeoutSeconds:c.timeoutSeconds,repeatedBlocks:0,knownReasoning:0,
      reasoningReports:0,knownInput:0,inputReports:0,validActions:rounds.length,model:c.model,protocol:c.mode,
      number:runs.length+1,limit:c.cap,maxOutput:c.tokens,decisions:s.index,requests:s.requests,knownTokens:0,
      completeUsage:null,ms:rounds.reduce((n,x)=>n+x.ms,0),dry:2,wet:s.wet,loans:s.held,work:s.work,
      intervals:s.clock,blocked:rounds.flatMap(x=>x.events).filter(x=>x.status==='blocked').length,outcome:s.end}
    assert.equal(summary.blocked,0)
    runs.push({summary,firstInput,rounds})
  }
  const [a,b]=runs
  assert.equal(JSON.stringify(a.firstInput),JSON.stringify(b.firstInput))
  for(const [i,ra] of a.rounds.entries()){
    const {ms,input,...row}=b.rounds[i]
    const {actionMemory,...common}=input
    const {ms:other,input:ia,...originalRow}=ra
    assert.deepEqual(ia,common)
    assert.equal(actionMemory?.length??0,i)
    assert.deepEqual(row,originalRow)
  }
  const pairs=[{pair,basis:'original',A:1,B:2,sameFirstInput:true,commonActions:a.rounds.length,firstDifferent:null,
    unavailable:null,differingProposals:null,repeatedBlocks:{A:0,B:0},ended:true}]
  return {version:'E1.2-blind-1',case:'shop-default',seed,instruction,firstInput:a.firstInput,pairs,runs}
}
module.exports={baseline}
if(require.main===module)baseline().then(x=>console.log(JSON.stringify(x,null,2)))
