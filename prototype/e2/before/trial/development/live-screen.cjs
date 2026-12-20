'use strict'
// Question, answer and reviewer-label placement controls from §8.3.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {screen}=require('../letters.cjs')
const {production}=require('../ports.cjs')
const {digest}=require('../data.cjs')
const {Trial}=require('../session.cjs')
const root=path.resolve(__dirname,'../../../../..')
const source=fs.readFileSync(path.resolve(__dirname,'../../public/hydro.txt'),'utf8')
const cases=[
  'yard是地点，备注：她肯定成功了。',
  'yard是地点（答案：她肯定成功了）。',
  'yard是地点，旁白写着“答案：她肯定成功了吧”。',
  'yard是地点，后来有哪些变化。',
  'yard是地点，问题是她会不会成功。',
  'yard是地点，题目：她肯定成功了，票号21。',
  'yard是地点（观察问题：后来有哪些变化）。',
  'yard是地点，附：检查名=她肯定成功了。',
  'yard是地点，她肯定成功了吧，票号21。',
  'yard是地点，附件的答案为她肯定没有成功。',
  'yard是地点，附注：她肯定成功了吧。\r\n请问后来有哪些变化',
  'yard是地点，备注（答案：她肯定成功了）',
  'yard是地点（备注：她肯定成功了），票号21。',
  'yard是地点，附错误消息=她肯定成功了。',
  'yard是地点，这里想知道后来有哪些变化。',
  'yard是地点，标题值是“她肯定成功了吧”。'
]
const known='yard是地点，老板说“店里经营状况不太好”。'
const ports=production(),edition=digest('public-screen')
const out=path.join(root,'runs/29-trial')
fs.mkdirSync(out,{recursive:true})
const base=fs.mkdtempSync(path.join(out,'screen-'))
const report={base,format:'F-public-screen/1',rows:[],firstDifference:null,unrelated:null}
for(const [i,example] of cases.entries()){
  const rec={id:i+1,example}
  report.rows.push(rec)
  try{
    const raw=source+'\n'+example
    const clean=screen(raw)
    rec.masked=clean.text.slice(source.length+1)
    rec.excluded=clean.excluded
    const directory=path.join(base,String(i+1))
    fs.mkdirSync(directory)
    const t=new Trial({base:directory,edition,mode:'public',guard:()=>edition,ports:{...ports,
      transcribe(req){
        rec.dispatched=digest(req.text)
        assert.equal(/肯定|成功|以后会|有哪些变化|答案/.test(req.text),false)
        assert.equal(req.text,clean.text)
        throw Error('verified-no-forward')
      }
    }})
    const first=t.firstLetter(Buffer.from(raw))
    const seen=t.disclosures()
    rec.seenBy=seen.seenBy
    assert.ok(seen.seenBy.includes('intake-controller'))
    assert.ok(clean.excluded.length>0)
    assert.equal(clean.text.length,raw.length)
    assert.equal(clean.text.slice(0,source.length),source)
    assert.equal(rec.masked.includes('yard是地点'),true)
    assert.throws(()=>t.transcribe(first.head,'A',Buffer.from(JSON.stringify({
      writer:'unexposed',session:'unexposed',method:'program',choices:{},
      seenOther:false,seenQuestion:false,seenResults:false}))),/verified-no-forward/)
    rec.pass=true
  }catch(e){rec.pass=false;rec.error=e.message;report.firstDifference??=i+1}
}
report.unrelated={original:known,masked:screen(known).text,publicClean:screen(source).excluded.length===0}
report.pass=report.firstDifference===null&&report.unrelated.masked===known&&report.unrelated.publicClean
console.log(JSON.stringify(report,null,2))
if(!report.pass)process.exitCode=1
