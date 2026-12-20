'use strict';
const { DatabaseSync }=require('node:sqlite');
const { spawnSync }=require('node:child_process');
const fs=require('node:fs');
const path=require('node:path');
const { Days }=require('./seasons.cjs');
const { must,plan,same,digest }=require('./foundation.cjs');
const { stimuli }=require('./day-fixture.cjs');

const scratch=path.resolve(__dirname,'../../../runs/people');
function read(db) {
  const saved=db.prepare('SELECT data,epoch FROM origin').get();
  const origin=JSON.parse(saved.data);
  const rows=db.prepare('SELECT data FROM entries ORDER BY n').all().map(r=>JSON.parse(r.data));
  return {generation:saved.epoch,origin,rows};
}
function reopen(db,interrupt) {
  const snapshot=read(db);
  const generation=snapshot.generation+1;
  const result=Days.load(snapshot,commit(db,generation,interrupt));
  const lease=db.prepare('UPDATE origin SET epoch=? WHERE epoch=?').run(generation,snapshot.generation);
  must(lease.changes===1,'generation');
  return result;
}
function commit(db,generation,interrupt) {
  return row=>{
    db.exec('BEGIN IMMEDIATE');
    if(db.prepare('SELECT epoch FROM origin').get().epoch!==generation){
      db.exec('ROLLBACK');
      throw Error('generation');
    }
    db.prepare('INSERT INTO entries(n,data) VALUES(?,?)').run(row.n,JSON.stringify(row));
    if(row.command.kind==='deadline' && interrupt==='preDue') process.exit(71);
    db.exec('COMMIT');
    if(row.command.kind==='deadline' && interrupt==='postDue') process.exit(72);
    if(row.command.kind==='delivered' && interrupt==='deliveredBeforeProjection') process.exit(73);
  };
}
function trial(origin,point) {
  must(plan.long.boundaries.includes(point),'point');
  fs.mkdirSync(scratch,{recursive:true});
  const folder=fs.mkdtempSync(path.join(scratch,'c5-'));
  const file=path.join(folder,'study.sqlite');
  const db=new DatabaseSync(file);
  db.exec('CREATE TABLE origin(data TEXT,epoch INTEGER); CREATE TABLE entries(n INTEGER PRIMARY KEY, data TEXT)');
  db.prepare('INSERT INTO origin(data,epoch) VALUES(?,1)').run(JSON.stringify(origin));
  db.close();
  const child=spawnSync(process.execPath,[__filename,'child',file,point],
    {encoding:'utf8',timeout:15000,windowsHide:true});
  must(child.status===71+plan.long.boundaries.indexOf(point),'child-exit');
  const recovered=new DatabaseSync(file);
  const cut=read(recovered);
  const external=stimuli('answered');
  const d=reopen(recovered);
  d.advance(100,external);
  const before=d.review();
  d.advance(100,external);
  const final=read(recovered);
  const applied=reopen(recovered);
  must(cut.generation===2 && d.generation===3 && applied.generation===4,'generation');
  let stale;
  try { d.reunite('obsolete-writer'); } catch(e) { stale=e.message; }
  must(stale==='generation','lease');
  recovered.close();
  must(same(before,applied.review()),'duplicate');
  const check={
    point,childExit:child.status,generations:[cut.generation,d.generation,applied.generation],stale,
    atCrash:cut.rows.map(r=>r.command.kind),
    after:final.rows.map(r=>r.command.kind), head:applied.through,
    countRead:applied.review().views.t.reports.length, digest:digest(applied.review())
  };
  // Each test creates exactly one private database and exits all handles first.
  must(path.dirname(file)===folder && path.dirname(folder)===scratch,'scratch');
  if(fs.existsSync(file+'-journal')) fs.unlinkSync(file+'-journal');
  fs.unlinkSync(file);
  fs.rmdirSync(folder);
  return check;
}
if (require.main===module) {
  const [mode,file,point]=process.argv.slice(2);
  must(mode==='child' && plan.long.boundaries.includes(point) && path.basename(file)==='study.sqlite' &&
    path.dirname(path.dirname(file))===scratch && /^c5-[a-zA-Z0-9]+$/.test(path.basename(path.dirname(file))),'scope');
  const db=new DatabaseSync(file);
  const d=reopen(db,point);
  d.advance(100,stimuli('answered'));
  db.close();
  process.exitCode=70;
}
module.exports={trial};
