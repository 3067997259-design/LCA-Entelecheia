'use strict'
const {open}=require('../kernel/database.cjs')
const test=require('node:test'),assert=require('node:assert/strict')
const {spawnSync}=require('node:child_process')
const os=require('node:os'),fs=require('node:fs'),path=require('node:path')
const {book,agenda}=require('../library/fixture.json')
const {spring}=require('../content/paper.cjs')
const {World}=require('../engine.cjs')
function advance(db,step){
  db.advance(step.at)
  return db.world.do(step.actor,step.action,step.id)
}
if(process.argv[2]==='interrupt'){
  const db=open(process.argv[3],undefined,{interrupt:phase=>{
    if(phase===process.argv[4])process.exit(71)
  }})
  advance(db,agenda[3])
  process.exit(72)
}
function temp(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'entelecheia-e21-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  return path.join(dir,'artificial.sqlite')
}
for(const point of ['before','staged','committed']){
  test('A13 · process interruption '+point,t=>{
    const target=temp(t)
    const db=open(target,book)
    for(const step of agenda.slice(0,3))assert.equal(advance(db,step).status,'ok')
    db.close()
    const child=spawnSync(process.execPath,[__filename,'interrupt',target,point],{encoding:'utf8'})
    assert.equal(child.status,71,child.stderr)
    const post=open(target)
    const committed=point==='committed'
    assert.equal(post.world.head,committed?4:3)
    assert.equal(post.world.links('held','copy-a')[0].to,committed?'t':'q')
    assert.equal(post.world.view('q').observations.length,committed?4:3)
    assert.equal(advance(post,agenda[3]).code,'received')
    post.close()
    const check=open(target)
    assert.equal(check.world.head,4)
    assert.equal(check.world.links('held','copy-a','t').length,1)
    assert.equal(check.world.links('offered','copy-a').length,0)
    assert.equal(check.world.view('t').observations.length,4)
    check.close()
  })
}
test('Only the latest generation can persist; scheduled boundaries survive restart',t=>{
  const p=temp(t)
  const old=open(p,spring())
  old.advance(789)
  const current=open(p)
  assert.equal(current.world.now,789)
  assert.throws(()=>old.advance(790),/stale-writer/)
  assert.equal(old.world.head,0)
  old.close()
  current.advance(810)
  current.close()
  const recovered=open(p)
  const reference=new World(spring())
  reference.advance(810)
  assert.deepEqual(recovered.world.events(),reference.events())
  assert.deepEqual(recovered.world.tasks(),reference.tasks())
  recovered.close()
})
