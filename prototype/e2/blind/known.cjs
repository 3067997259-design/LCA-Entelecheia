'use strict'
// Known public data only. The pilot reuses prior E2.1 and E2.2 mechanisms
// and records an explicit field-by-field export. It supplies no new question.
// No demonstration claims novelty or is eligible for author sign-off.
const {support,spring,melt}=require('../content/paper.cjs')
const {crossing}=require('../content/local.cjs')
const {json}=require('./bytes.cjs')
const {section}=require('./transcript.cjs')
function setup(b,until,inputs=[]){
  return {start:b.start,until,entities:b.entities.map(({label,...e})=>e),
    links:b.links,cells:b.cells??[],inputs}
}
const act=(at,id,actor,op,item,rest={})=>({at,id,actor,kind:'attempt',action:{op,item,...rest}})
const exact=(id,query,expected)=>({type:'exact',id,query,expected})
function known(){
  const books=[]
  const press=(id,setup,checks)=>books.push({id,setup,checks,newEffects:[]})
  press('S1',setup(support(),1,[
    act(0,'lift','artist','take','board'),
    act(0,'mount','artist','place','board',{on:'stand'}),
    act(0,'one','artist','place','first',{on:'board'}),
    act(0,'two','artist','place','second',{on:'board'})
  ]),[
    {id:'overload',type:'barrier',query:{kind:'action',id:'two',at:0},expected:'overload'},
    exact('seat',{kind:'link',relation:'on',from:'first',to:'board',at:0},true),
    exact('delayed',{kind:'state',entity:'shift',field:'work',at:1},'delayed')
  ])
  press('S5',setup(melt(),1),[
    exact('phase',{kind:'state',entity:'form',field:'phase',at:1},'ended'),
    exact('landing',{kind:'link',relation:'on',from:'scarf-1',to:'ground',at:1},true)
  ])
  for(const draft of [false,true]){
    const inputs=[act(792,'o1','q','observe','bend'),
      act(794,'collect','q','collect','bend',{to:'bag',instance:'single'}),
      act(796,'send','q',draft?'draft':'report','bend',{to:'t',message:'d1',source:'o1'})]
    if(!draft)for(const stage of ['sent','delivered','read'])inputs.push({at:796,id:stage,kind:'receipt',message:'d1',to:'t',stage})
    inputs.push(act(800,'disperse','pilot','disperse','bend',{tool:'hull',to:'loose'}),act(805,'later','t','observe','bend'))
    const saw=(who,mode)=>({kind:'saw',who,mode,topic:'gathered',subject:'bend',at:810})
    press(draft?'H05':'H01',setup(spring(),810,inputs),[
      exact('early',saw('q','seen'),true),exact('report',saw('t','heard'),!draft),
      exact('later',saw('t','seen'),false),exact('individual',{kind:'exists',entity:'single',at:810},true),
      exact('amount',{kind:'state',entity:'loose',field:'units',at:810},3)
    ])
  }
  press('crossing',setup(crossing(),6,[{at:1,kind:'install',unit:'span',id:'build'}]),[
    exact('road',{kind:'distance',from:'bank',to:'islet',at:2},2),
    exact('activity',{kind:'window',subject:'walker',ordinal:1,field:'outcome',at:2},'used')
  ])
  return books
}
function exportKnown(items=known()){
  const worlds={format:'cases/1',cases:items.map(({id,setup})=>({id,setup}))}
  const criteria={format:'criteria/1',cases:items.map(({id,checks,newEffects})=>({id,checks,newEffects}))}
  const mapping={format:'map/1',rows:[],ignored:[{source:'original',from:1,to:1,because:'已公开校准的标题，不是条件'}]}
  const original=['PUBLIC KNOWN CALIBRATION / E2.1 E2.2'],notes=['PUBLIC CHECKS']
  function row(path,value,assessment=false){
    const lines=assessment?notes:original
    const n=lines.push(path+' '+JSON.stringify(value))
    mapping.rows.push({path,source:assessment?'notes':'original',from:n,to:n,because:'公开机制原字段对照'})
  }
  for(const {id,setup,checks,newEffects} of items){
    if(!setup)row(id+'/gap',null)
    else{
      row(id+'/time',{start:setup.start,until:setup.until})
      for(const [k,label] of Object.entries(section))setup[k].forEach((v,i)=>row(id+'/'+label+'/'+i,v))
    }
    checks.forEach((v,i)=>row(id+'/check/'+i,v,true))
    newEffects.forEach((v,i)=>row(id+'/novel/'+i,v,true))
  }
  return {raw:{original:Buffer.from(original.join('\r\n')),notes:Buffer.from(notes.join('\n'))},
    parts:{'worlds.json':json(worlds),'criteria.json':json(criteria),'mapping.json':json(mapping)}}
}
module.exports={known,exportKnown,setup,act,exact}
