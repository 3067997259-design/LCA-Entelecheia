'use strict';
// Single synthetic library, one writer, SQLite transaction boundaries for E02 only.
const {DatabaseSync}=require('node:sqlite');
const L=require('./library.js');
const {requireThat:must,same}=require('./journal.js');
function connection(path,hook=()=>{}){
  const db=new DatabaseSync(path);
  db.exec(`PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS history(seq INTEGER PRIMARY KEY,request TEXT UNIQUE,receipt TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS current(id TEXT PRIMARY KEY,book TEXT NOT NULL);`);
  const insert=db.prepare('INSERT INTO history VALUES(?,?,?)');
  const update=db.prepare('INSERT OR REPLACE INTO current VALUES(?,?)');
  const reader=()=>db.prepare('SELECT book FROM current ORDER BY id').all().map(r=>JSON.parse(r.book));
  function persist(row,state){
    db.exec('BEGIN IMMEDIATE');
    try{
      insert.run(row.seq,row.cmd.id,JSON.stringify(row));
      hook('receipt',row.seq);
      for(const book of Object.values(state.copies))update.run(book.id,JSON.stringify(book));
      hook('before',row.seq);
      db.exec('COMMIT');
    }catch(e){db.exec('ROLLBACK');throw e;}
    hook('after',row.seq);
  }
  const saved=L.open().save();
  saved.entries=db.prepare('SELECT receipt FROM history ORDER BY seq').all().map(r=>JSON.parse(r.receipt));
  const j=L.restore(saved,persist);
  if(j.head)must(same(reader(),Object.values(j.state().copies)),'inconsistent-durable-state');
  return {j,reader,close:()=>db.close()};
}
if(require.main===module){
  const [path,stop]=process.argv.slice(2);
  const {j,close}=connection(path,(stage,seq)=>{
    if(seq===4&&stage===stop)process.exit(73);
  });
  for(let i=j.head+1;i<=4;i++)L.step(j,i);
  close();
}
module.exports=connection;
