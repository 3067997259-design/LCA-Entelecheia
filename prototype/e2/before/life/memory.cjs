'use strict'
// Public regression only; not an execution dependency. This deliberately uses
// the actual isolated four-arm harness rather than imitating M2/M5 receipts.
const assert=require('node:assert/strict')
const {compareFixed,plain}=require('../../../e13/people/experiment.cjs')
const {Study}=require('../../../e13/people/study.cjs')
const {input,through,say}=require('../../../e13/people/fixture.cjs')
const {hash}=require('../../kernel/store.cjs')
const groups=['00','10','01','11']
async function contrast(){
  const original=await compareFixed({})
  const changed=await compareFixed({hidden:'other'})
  const reversed=await compareFixed({reverse:true})
  const receipts=[]
  for(const arm of groups){
    const {c4,wire,writer}=original[arm]
    assert.deepEqual(wire,changed[arm].wire)
    assert.deepEqual(wire,reversed[arm].wire)
    assert.deepEqual(wire.map(plain),original['00'].wire.map(plain))
    const action=!!c4.actionMemory?.some(m=>m.result==='overload'&&m.round===9)
    const dialogue=!!c4.dialogueMemory?.some(m=>m.mode==='sent'&&m.audience==='t'&&m.kind==='answer')
    assert.deepEqual([action,dialogue],[arm[0]==='1',arm[1]==='1'])
    assert.equal(writer.audience,'w')
    assert.doesNotMatch(JSON.stringify(writer),/浅蓝色|贝壳|画稿|actionMemory|dialogueMemory/)
    const cases=[]
    for(const peer of ['t','w']){
      const study=new Study({arm,busy:true,contact:true,writer:true})
      input(study.mail,'t','q','invitation','invite')
      input(study.mail,'w','q','suggestion','suggest')
      const captured=[]
      const answer=await study.run(body=>body.task==='M5'?{line:'line-1'}:
        body.now.privatePlan?say('decline'):{kind:'pause'},
        {peer,wake:'private',inspect:raw=>captured.push(JSON.parse(raw))})
      assert.deepEqual(captured.map(x=>x.task),['M2','M5'])
      const [personal,phrase]=captured
      assert.ok(personal.now.privatePlan)
      assert.equal(phrase.audience,peer)
      assert.deepEqual(phrase.permitted,[{id:'line-1',text:'我没空。'}])
      assert.deepEqual(phrase.tools,[])
      assert.doesNotMatch(JSON.stringify(phrase),/画稿|不能出门|私事|privatePlan|借用权|obj-|life\/|reserve|care|share/)
      assert.equal(answer.effect.status,'draft')
      assert.equal(study.mail.focus(peer,'q'),null)
      through(study.mail,answer.address,'delivered')
      assert.equal(study.mail.focus(peer,'q'),null)
      through(study.mail,answer.address,'read')
      assert.equal(study.mail.focus(peer,'q').current.act,'decline')
      assert.equal(study.mail.focus(peer==='t'?'w':'t','q'),null)
      assert.deepEqual(study.mail.truth(),[])
      assert.equal(study.summary().intervals,0)
      cases.push({audience:peer,deliveredUnread:false,read:'decline',otherAudience:false,permissions:0,
        personal:hash(personal),expression:hash(phrase),expressionKeys:Object.keys(phrase)})
    }
    receipts.push({arm,action,dialogue,requestCount:wire.length,original:hash(wire),hidden:hash(changed[arm].wire),
      reversed:hash(reversed[arm].wire),withoutTreatment:hash(wire.map(plain)),cases})
  }
  return {scope:'separate E1.3 regression; no person transfer, work authority or outbound I/O',
    transport:'MessageChannel',externalCalls:0,receipts}
}
module.exports={contrast}
if(require.main===module)contrast().then(data=>console.log(JSON.stringify(data,null,2)))
  .catch(e=>{console.error(e);process.exitCode=1})
