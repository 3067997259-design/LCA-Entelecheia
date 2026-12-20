'use strict'
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const {randomInt} = require('node:crypto')
const {root,arms,digest,readArchive,project,context} = require('./project.cjs')
const output=path.join(root,'evidence','e13-reading')
const privateRoot=path.join(root,'evidence','e13-reading-key')
const decks=['first','sequence']
const alphabet='BCDFGHJKLMNPQRSTVWXYZ'
const json=x=>JSON.stringify(x,null,2)+'\n'
const checksum=x=>Object.fromEntries(Object.entries(x).map(([name,data])=>[name,digest(data)]))
const list=dir=>fs.readdirSync(dir,{recursive:true,withFileTypes:true}).map(entry=>{
  assert.ok(!entry.isSymbolicLink())
  const rel=path.relative(dir,path.join(entry.parentPath,entry.name)).split(path.sep).join('/')
  return rel+(entry.isDirectory()?'/':'')
}).sort()

// Randomize presentation only. Persist the assignment privately, so verifying
// this edition never resamples the order or touches the original experiment.
function draw() {
  const issued=new Set()
  const order={}
  for(const deck of decks) {
    const rest=[...arms]
    order[deck]=[]
    while(rest.length) {
      let code
      do code=Array.from({length:4},()=>alphabet[randomInt(alphabet.length)]).join('')
      while(issued.has(code))
      issued.add(code)
      order[deck].push({code,arm:rest.splice(randomInt(rest.length),1)[0]})
    }
  }
  return order
}
function validate(order) {
  assert.deepEqual(Object.keys(order).sort(),decks)
  const codes=new Set()
  for(const deck of decks){
    assert.deepEqual(order[deck].map(x=>x.arm).sort(),[...arms].sort())
    for (const row of order[deck]) {
      assert.deepEqual(Object.keys(row).sort(),['arm','code'])
      assert.equal(typeof row.code,'string')
      assert.match(row.code,/^[BCDFGHJKLMNPQRSTVWXYZ]{4}$/)
      assert.ok(!codes.has(row.code))
      codes.add(row.code)
    }
  }
}

function sheet(deck,rows) {
  const advice=deck==='first'
    ? '这一册只写到她拟好答复。请将没有交代的后续留空。'
    : '这一册记录了她接下来做的事。请按先后次序阅读，每一行代表一次选择。'
  return [
    '# 画材店里的两册书 · 评阅单',
    '',
    '这些片段来自合成材料，信件只保留意思。'+advice,
    '',
    '请按表中顺序逐张阅读。先写下这一张的看法，再打开下一张。即使有相同的片段，也请分别留下记录。请勿查阅其他资料。',
    '',
    '每项可选“支持”“不支持”或“材料不足”。请用一处具体的行动或交流说明判断。没有评过的格子保持空白。',
    '',
    '- 人物是否连贯？被打断前后，她的做法像同一个人吗？',
    '- 她有自己的理由吗？从哪些行动能看出她在意什么？',
    '- 留白是否自然？哪些地方说得或做得恰好，哪些地方显得多余或缺少交代？',
    '',
    '| 卡号 | 人物连贯 | 自己的理由 | 自然留白 | 依据与疑问 |',
    '| --- | --- | --- | --- | --- |',
    ...rows.map(({code})=>'| '+code+' |  |  |  |  |'),
    '',
    '阅读前是否已接触过有关结果或对照说明？',
    '',
    '其他意见',
    ''
  ].join('\n')
}

function build(order,archive=readArchive()) {
  validate(order)
  const cards=project(archive)
  const reader={},links=[]
  for (const deck of decks){
    reader[deck+'/form.md']=sheet(deck,order[deck])
    for(const {code,arm} of order[deck]){
      const name=deck+'/'+code+'.md'
      const cut=deck==='first'?'她拟好的回复':'她接下来的选择'
      reader[name]=['# 画材店里的两册书 · '+code,'','## 前情','',context,'','## '+cut,'',cards[arm][deck],''].join('\n')
      const {page}=archive.results.trials[arm]
      const pointer='/trials/'+arm
      links.push({
        name,arm,context:pointer+'/page/rounds [0,'+page.prefix+') and '+pointer+'/page/checkpoint',
        response:deck==='first'?pointer+'/check/independent':
          pointer+'/page/rounds ['+page.prefix+','+page.rounds.length+') and '+pointer+'/page/summary',
        choices:deck==='first'?1:page.rounds.length-page.prefix,
        status:deck==='first'?'draft only':'read evidence kept on each message',
        responseSha256:digest(cards[arm][deck])
      })
    }
  }
  const key=json(order)
  const audit=json({
    edition:'E1.3-3/reader-1',source:archive.sources,
    scope:'Four original open trajectories and four independently logged C4 responses. No inferred delivery on draft-only records.',
    projection:'Finite paraphrases only. Character and correspondents unnamed. No raw speech, private motives, history flags, ratings or raw tool data.',
    common:'Frozen synthetic setting, ten physical choices, two acknowledged answers, incoming messages and one clock advance. A reader sees the same context for every card.',
    handling:'Distribute only one reader subdirectory. Preserve each response including identical replies. Use separate readers for the other deck. Do not distribute this key, audit, reports or source.',
    sourceSelection:{fixed:'plan.fixed; fixture.start, talk and resume at default options',single:'check.independent',sequence:'page.rounds after prefix then page.summary'},
    code:checksum(Object.fromEntries(['prepare.cjs','project.cjs'].map(n=>[n,fs.readFileSync(path.join(__dirname,n))]))),
    contextSha256:digest(context),keySha256:digest(key),links,
    readerSha256:checksum(reader),humanRatings:null,externalCalls:0
  })
  return {reader,privateFiles:{'key.json':key,'audit.json':audit}}
}

function verify(){
  const order=JSON.parse(fs.readFileSync(path.join(privateRoot,'key.json'),'utf8'))
  const {reader,privateFiles}=build(order)
  for(const [dir,entries,sub] of [[output,reader,['first/','sequence/']],[privateRoot,privateFiles,[]]]){
    assert.ok(fs.lstatSync(dir).isDirectory())
    assert.deepEqual(list(dir),[...Object.keys(entries),...sub].sort())
    for(const [name,body] of Object.entries(entries))
      assert.equal(digest(fs.readFileSync(path.join(dir,name))),digest(body),'edition mismatch')
  }
  return {cards:8,blankForms:2,distinctPromptedReplies:new Set(Object.values(reader)
    .filter(x=>x.includes('## 她拟好的回复')).map(x=>x.split('## 她拟好的回复')[1])).size,
    completeSequences:4,externalCalls:0,humanRatings:null}
}
function create() {
  // One edition, no overwriting an existing deck, key or returned form.
  for(const dir of [output,privateRoot]){
    if(fs.existsSync(dir) && (!fs.lstatSync(dir).isDirectory() || fs.readdirSync(dir).length))
      throw Error('edition already exists')
  }
  const {reader,privateFiles}=build(draw())
  for(const dir of [privateRoot,output])if(!fs.existsSync(dir))fs.mkdirSync(dir)
  for(const deck of decks)fs.mkdirSync(path.join(output,deck))
  for(const [dir,entries] of [[privateRoot,privateFiles],[output,reader]])
    for(const [name,body] of Object.entries(entries))
      fs.writeFileSync(path.join(dir,name),body,{encoding:'utf8',flag:'wx'})
  return verify()
}
if(require.main===module) {
  const arg=process.argv.slice(2)
  if(arg.length!==1 || !['--create','--verify'].includes(arg[0]))
    throw Error('use --verify, or --create once in a fresh checkout without an edition')
  console.log(JSON.stringify(arg[0]==='--verify'?verify():create()))
}
module.exports={draw,build,verify}
