'use strict'
const {DatabaseSync}=require('node:sqlite')
const {hash,demand}=require('./store.cjs')
const {World}=require('../engine.cjs')
// Single writer. SQLite commits the complete transition, observation basis and
// wake-up list together. Saving an idle time cursor never manufactures an event.
function open(path,book,{interrupt=()=>{}}={}){
  const db=new DatabaseSync(path)
  db.exec('PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS meta (id INTEGER PRIMARY KEY CHECK (id=1), origin TEXT NOT NULL, cursor INTEGER NOT NULL, generation INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS journal (seq INTEGER PRIMARY KEY, decision TEXT UNIQUE NOT NULL, bytes TEXT NOT NULL, digest TEXT NOT NULL)')
  function transaction(fn){
    db.exec('BEGIN IMMEDIATE')
    try{
      const result=fn()
      db.exec('COMMIT')
      return result
    }catch(err){db.exec('ROLLBACK');throw err}
  }
  let world,anchor,closed=false
  try{
    anchor=transaction(()=>{
      const prior=db.prepare('SELECT * FROM meta').get()
      if(!prior){
        const genesis=new World(book).save()
        db.prepare('INSERT INTO meta VALUES(1,?,?,1)').run(JSON.stringify(genesis),genesis.now)
      }else{
        demand(book===undefined,'existing')
        db.exec('UPDATE meta SET generation=generation+1')
      }
      return db.prepare('SELECT * FROM meta').get()
    })
    const origin=JSON.parse(anchor.origin)
    World.restore(origin)
    const events=db.prepare('SELECT * FROM journal ORDER BY seq').all().map(({decision,seq,bytes,digest})=>{
      const r=JSON.parse(bytes)
      demand(hash(r)===digest&&r.seq===seq&&r.id===decision,'journal')
      return r
    })
    function cursor(now){
      const updated=db.prepare('UPDATE meta SET cursor=? WHERE generation=? AND cursor<=?').run(now,anchor.generation,now)
      demand(updated.changes===1,'stale-writer')
    }
    const persist=row=>{
      transaction(()=>{
        interrupt('before',row)
        db.prepare('INSERT INTO journal VALUES(?,?,?,?)').run(row.seq,row.id,JSON.stringify(row),hash(row))
        interrupt('staged',row)
        cursor(row.at)
      })
      interrupt('committed',row)
    }
    const data={version:origin.version,book:origin.book,scope:{...origin.scope,epoch:anchor.generation},events,now:anchor.cursor}
    world=World.restore({...data,checksum:hash(data)},{persist})
    return {world,advance(target,options){
      const r=world.advance(target,options)
      transaction(()=>cursor(world.now))
      return r
    },close(){if(!closed)db.close();closed=true}}
  }catch(e){db.close();throw e}
}
module.exports={open}
