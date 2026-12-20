'use strict'
;(() => {
const $=id=>document.getElementById(id)
const {items,stats,pages,reviews}=JSON.parse($('records').textContent)
const domains={hydrology:'水流',trading:'经营',scarcity:'竞争'}
const kinds={ordinary:'普通初态',quiet:'无交汇对照',delete:'删去前因',restore:'还原前因'}
const conditions={none:'无干扰',visitor:'无关访客',reader:'只读旁观',presentation:'展示输出',focus:'调整焦点',wish:'书写者愿望',all:'合并干扰'}
const results={effect:'预指定有后效',extra:'仅补充有后效',interaction:'有候选，未见后效',quiet:'无交汇候选'}
const lanes={trace:'原局',free:'删因自由',fixed:'删因固定',solo:'单因对照'}
const uses={reading:'阅读',rest:'休息',work:'工作',wash:'清洗',display:'陈列',angling:'垂钓'}
const places={north:'北区',south:'南区',yard:'院内'}
const reasons={
  'same-process':'同一过程再次出现','no-constraint-change':'没有改变可用条件',
  'co-location-only':'仅在同一地点','spare-capacity':'同时申请，余位充足',
  'not-this-deletion':'未删去这次交汇的起因','not-reproduced-at-crossing':'交汇处没有复现对应差异',
  'missing-solo-witness':'单因对照未复现起因','no-later-mediated-change':'交汇成立，未测到传给后来者的变化'}
const stamp=n=>'第 '+n+' 段'
const label=s=>s==='channel'?'水流':s==='basin'?'水池':s.toUpperCase()
const actor=d=>label(d.who)+' · '+uses[d.need]
const choices=d=>d.options.length?'可选 '+d.options.map(label).join('、'):'无可选场地'
function action(d) {
  if (d.outcome==='wait') return '等待'
  const site=label(d.attempt)
  if (d.outcome==='used') return '使用 '+site
  if (d.outcome==='blocked') return '申请 '+site+'，条件不符'
  return '申请 '+site+'，竞争落选'
}
const result=r=>r.label==='effect'&&!r.registered?'extra':r.label
const caption=r=>domains[r.domain]+' · '+kinds[r.kind]+' · 种子 '+r.seed
const decisions=page=>page.events.flatMap(e=>e.wins||[])
const atId=(page,id)=>decisions(page).find(d=>d.id===id)
const node=(tag,text='',cls='')=>{
  const el=document.createElement(tag)
  if(text!=='') el.textContent=text
  if(cls) el.className=cls
  return el
}
function add(parent,tag,text,cls) {
  const el=node(tag,text,cls)
  parent.append(el)
  return el
}
function button(parent,text,cls,handler,pressed,description) {
  const b=add(parent,'button',text,cls)
  b.type='button'
  b.onclick=handler
  if(pressed!==undefined) b.setAttribute('aria-pressed',String(pressed))
  if(description) {
    b.title=description
    b.setAttribute('aria-label',description)
  }
  return b
}
const msg=(id,t)=>$(id).textContent=t
function line(parent,parts,head=false){
  const tr=add(parent,'tr')
  for(const text of parts) add(tr,head?'th':'td',text)
}
function overview(){
  const all=stats.all
  for(const [k,t] of Object.entries({runs:'份登记',effect:'有后效',interaction:'仅有候选',quiet:'无候选'})){
    const span=add($('split'),'span')
    add(span,'b',all[k])
    span.append(t)
  }
  const ordinary=items.filter(r=>r.kind==='ordinary'&&r.change==='none')
  for(const [domain,title] of Object.entries(domains)){
    const rows=ordinary.filter(r=>r.domain===domain)
    const n=k=>rows.filter(r=>result(r)===k).length+' / '+rows.length
    line($('domains').tBodies[0],[title,n('effect'),n('extra')])
  }
  const extra=ordinary.filter(r=>r.domain==='scarcity'&&result(r)==='extra')
  msg('caution','竞争组只在种子 '+extra.map(r=>r.seed).join('、')+' 的补充删因中观察到后效，预指定删因均未观察到。')
  if(extra.length===1){
    $('inspect').hidden=false
    $('inspect').onclick=()=>{
      for(const filter of filters)filter.value=''
      selected=extra[0]
      refresh()
      document.querySelector('.title').focus({preventScroll:true})
      document.querySelector('.title').scrollIntoView()
    }
  }
  const table=add($('scopes'),'table')
  line(table,['统计范围','登记','有后效','预指定','固定也有'],true)
  for(const [k,t] of Object.entries({all:'全体',primary:'无干扰',distinctBooks:'初态去重',distinctBase:'无干扰去重'})){
    const s=stats[k]
    line(table,[t,s.runs,s.effect,s.registeredEffects,s.alsoFixed])
  }
  msg('errors','固定也有指至少一次相同的后续机会仍有差异，可行选项变化也计入。全部登记中，失败 '+all.failed+'，超时 '+all.timeout+'，超预算 '+all.budget+'，未决 '+all.pending+'。')
}
let selected,review,proof,visible,lane,at
const horizon=12
const variant=key=>pages[key==='trace'?selected.trace:proof[key]]
const filters=[]
function initFilters(){
  const seeds=Object.fromEntries([...new Set(items.map(r=>r.seed))].map(n=>[n,n]))
  for(const [key,title,map] of [['domain','起因',domains],['kind','初态',kinds],['seed','种子',seeds],['change','干扰',conditions],['outcome','观察结果',results]]){
    const select=add(add($('filters'),'label',title),'select')
    select.name=key
    select.add(new Option('全部',''))
    for(const [value,text] of Object.entries(map)) select.add(new Option(text,value))
    select.onchange=refresh
    filters.push(select)
  }
  $('filter').onclick=()=>{
    $('facets').hidden=!$('facets').hidden
    $('filter').setAttribute('aria-expanded',String(!$('facets').hidden))
  }
  $('reset').onclick=$('show-all').onclick=()=>{
    for(const control of filters) control.value=''
    refresh()
    $('cases').focus()
  }
  $('prev').onclick=()=>choose(visible.indexOf(selected)-1)
  $('next').onclick=()=>choose(visible.indexOf(selected)+1)
  $('cases').onchange=()=>choose($('cases').selectedIndex)
  $('remove').onchange=()=>chooseProof($('remove').selectedIndex)
  $('back').onclick=()=>go(at-1)
  $('forward').onclick=()=>go(at+1)
  $('show-same').onchange=matrix
}
function refresh(){
  const active=filters.filter(s=>s.value!=='')
  visible=items.filter(row=>active.every(s=>String(s.name==='outcome'?result(row):row[s.name])===s.value))
  msg('filter','筛选条件'+(active.length?' ('+active.length+')':''))
  $('cases').replaceChildren(...visible.map(r=>new Option(caption(r)+' · '+conditions[r.change]+' · '+results[result(r)],r.id)))
  $('cases').disabled=$('record').hidden=!visible.length
  $('nothing').hidden=!!visible.length
  choose(Math.max(0,visible.indexOf(selected)))
}
function choose(i){
  selected=visible[i]
  $('cases').selectedIndex=selected?i:-1
  $('prev').disabled=i<=0
  $('next').disabled=i>=visible.length-1
  msg('position',(selected?i+1:0)+' / '+visible.length)
  if(!selected){msg('notice','没有匹配的登记');return}
  const r=selected
  review=reviews[r.review]
  const tag=result(r)
  msg('name',caption(r))
  msg('outcome',results[tag])
  $('outcome').className='badge '+tag
  msg('identity',r.id)
  const setup={ordinary:'保留全部原始过程',restore:'恢复 '+label(r.removed)+'，重建原始输入',delete:'起始时已去掉 '+label(r.removed),quiet:'控制交汇条件，观察空结果'}
  msg('description',conditions[r.change]+' · '+setup[r.kind]+'。'+(r.pictures||r.narrated?'叙述 '+r.narrated+' 次，图片 '+r.pictures+' 次。仅模拟计数，未外发。':''))
  if(r.controls.length){
    const names={replay:'原尝试复演',restart:'分段恢复',permutation:'更名换序'}
    $('description').append(' '+r.controls.map(key=>names[key]).join('、')+'的事件投影一致。')
  }
  $('counts').replaceChildren(...[r.attempts+' 次申请',r.used+' 次使用','各删因去重后核实 '+r.verified+' 处交汇',r.later+' 处有后效'].map(t=>node('span',t)))
  $('remove').hidden=!review.proofs.length
  $('remove').replaceChildren(...review.proofs.map(p=>new Option(
    (p.primary?'预指定':'补充')+' · 去掉 '+label(p.removed)+' · '+(p.results.some(x=>x.later)?'有后效':'未见后效'),p.removed)))
  chooseProof(Math.max(0,review.proofs.findIndex(p=>p.primary)))
}
function chooseProof(i){
  proof=review.proofs[i]
  $('remove').selectedIndex=proof?i:-1
  $('comparison').hidden=!proof
  const later=proof?.results.find(x=>x.later)?.later[0]
  const start=later?atId(variant('trace'),later.id).at:
    review.edges.find(e=>e.source===proof?.removed)?.at??review.edges[0]?.at??variant('trace').events[0]?.at??0
  go(start,'trace')
}

function go(t,key=lane,focus){
  at=Math.max(0,Math.min(t,horizon))
  lane=key
  renderTime()
  renderProof()
  matrix()
  msg('notice',caption(selected)+'，'+lanes[lane]+'，'+stamp(at))
  if(focus) {
    document.querySelector(focus)?.focus({preventScroll:true})
    const panel=$('timeline')
    if(panel.getBoundingClientRect().top<0||$('current').getBoundingClientRect().bottom>innerHeight)
      panel.scrollIntoView({block:'start'})
  }
}
function chart(page){
  const box=$('chart')
  box.replaceChildren()
  $('sites').replaceChildren()
  const line=add(box,'div','','line')
  add(line,'span','时段','name')
  const scale=add(line,'div','','track scale')
  for(let t=0;t<=horizon;t++){
    const happened=page.events.some(e=>e.at===t)
    button(scale,t,'tick'+(happened?' happened':''),()=>go(t,lane,'.tick[aria-pressed=true]'),t===at,stamp(t)+(happened?'，有事件':'，无事件'))
  }
  const grants=decisions(page).filter(d=>d.outcome==='used')
  for(const site of page.stations) {
    const row=add(box,'div','','line')
    const name=add(row,'div',label(site.id),'name')
    const track=add(row,'div','','track')
    const usesHere=grants.filter(d=>d.attempt===site.id)
    const current=usesHere.filter(d=>d.at<=at&&at<d.end)
    add(name,'small',current.length+'/'+site.capacity)
    const slots=[]
    for(const d of usesHere){
      let n=slots.findIndex(t=>t<=d.at)
      if(n===-1)n=slots.length
      slots[n]=d.end
      const l=actor(d)+'，'+label(site.id)+'，'+stamp(d.at)+'开始，'+stamp(d.end)+'归还'
      const band=button(track,label(d.who),'band '+d.who+(current.includes(d)?' hot':''),()=>go(d.at,lane,'.tick[aria-pressed=true]'),undefined,l)
      band.style.gridColumn=(d.at+1)+' / span '+(d.end-d.at)
      band.style.gridRow=String(n+1)
    }
    for(let t=0;t<=horizon;t++){
      const bg=add(track,'div','',t===at?'slot active':'slot')
      bg.style.gridColumn=String(t+1)
      bg.style.gridRow='1 / span '+Math.max(1,slots.length)
    }
    const water=page.events.filter(e=>e.op==='flow'&&e.dest===site.id&&e.at<=at).at(-1)?.after??site.water
    const p=add($('sites'),'p')
    add(p,'b',label(site.id)+' · '+places[site.place]+'　')
    p.append(site.services.map(k=>uses[k]).join('、')+'。水量 '+water+'，空位 '+(site.capacity-current.length)+' / '+site.capacity+'。')
    if(current.length) p.append(current.map(d=>label(d.who)+' 在用，'+stamp(d.end)+'归还').join('。')+'。')
  }
  msg('at-note','数字下的点表示有事件。选择数字或占用条查看当时的决定。左列为已占 / 总量。')
}
function resource(e){
  if(e.op==='flow')return '蓄水处 '+e.from+' → '+e.remaining+'，'+label(e.dest)+' 水量 '+e.before+' → '+e.after
  return label(e.who)+' 归还 '+label(e.site)
}
function renderTime(){
  const page=variant(lane)
  const controls=$('variants')
  controls.replaceChildren()
  for(const key of proof?Object.keys(lanes):['trace'])
    button(controls,lanes[key],'',()=>go(at,key,'#variants [aria-pressed=true]'),key===lane)
  const remove=proof&&label(proof.removed)
  msg('mode',{
    trace:'先看原局。每个人按当时自己的可选场地提出申请。',
    free:'去掉 '+remove+'，其余人重新选择。',
    fixed:'去掉 '+remove+'，其余人照旧申请，条件不符时会被挡住。',
    solo:'只保留 '+remove+' 及其物理环境，核对该起因。'
  }[lane])
  msg('clock-note',page.events.length+' 起事件 · '+decisions(page).length+' 次决定')
  chart(page)
  msg('moment',stamp(at))
  $('back').disabled=at===0
  $('forward').disabled=at===horizon
  const current=$('current')
  current.replaceChildren()
  const now=page.events.filter(e=>e.at===at)
  if(!now.length)add(current,'p',at?'这段没有新事件，已有占用持续到归还时。':'初始时刻，各场地尚未使用。','empty')
  for(const e of now){
    if(e.op!=='window'){add(current,'p',resource(e),'current-event');continue}
    const card=add(current,'div','','current-event')
    for(const d of e.wins){
      const row=add(card,'div','','decision')
      const resident=add(row,'div')
      add(resident,'strong',actor(d))
      if(d.end)add(resident,'small',stamp(d.end)+'归还','note')
      add(row,'span',choices(d))
      add(row,'span',action(d),'result'+(d.outcome==='used'?'':' warn'))
    }
  }
  const whole=$('whole')
  whole.replaceChildren()
  msg('whole-caption','全程事件 ('+page.events.length+')')
  for(const event of page.events){
    const info=event.op==='window'?event.wins.map(d=>label(d.who)+' '+action(d)).join('，'):resource(event)
    const el=button(whole,stamp(event.at)+'　'+info,'history',()=>go(event.at,lane,'.tick[aria-pressed=true]'))
    el.setAttribute('aria-current',String(event.at===at))
  }
}
function sourceOf(edge){
  const source=label(edge.source), site=label(edge.site)
  switch(edge.type){
    case 'entry':return source+' 开始用 '+site
    case 'release':return source+' 归还 '+site
    case 'competition':return source+' 竞争得到 '+site
    case 'flow':return '水流进入 '+site
  }
}
function evidence(detail){
  const who=detail.source?label(detail.source):''
  const where=detail.target?label(detail.target):''
  return {water:where+' 的水量',occupied:who+' 对 '+where+' 的占用',
    interest:who+' 的兴趣变化',contest:who+' 对 '+where+' 的竞争'}[detail.via||detail.how]
}
function difference(base,d){
  const distinct=a=>[...a].sort().join(',')
  const changed=[]
  if(distinct(base.options)!==distinct(d.options))changed.push('选项')
  if(base.attempt!==d.attempt)changed.push('申请')
  if(base.outcome!==d.outcome)changed.push('结果')
  return changed.length?changed.join('、')+'变化':''
}
function renderProof(){
  const {proofs,edges,excluded}=review
  const ordinary=variant('trace')
  const panel=$('causes')
  panel.replaceChildren()
  msg('power',proofs.length+' 项删因对照')
  const step=(container,t,heading,info,phase)=>{
    const el=button(container,'','step',()=>go(t,'trace','.tick[aria-pressed=true]'),lane==='trace'&&t===at)
    el.dataset.phase=phase
    add(el,'time',stamp(t))
    const text=add(el,'span')
    add(text,'strong',heading)
    add(text,'small',info)
  }
  const compare=(id,phase,via,container)=>{
    const d=atId(ordinary,id),f=atId(variant('free'),id)
    const who=label(d.who)
    const title=actor(d)+'　'+action(d)
    const mechanism=via.length?'经由 '+via.map(evidence).join('、')+'。':''
    step(container,d.at,title,mechanism+'原局'+choices(d)+'。删因自由时，'+who+' '+choices(f)+'，'+action(f)+'。',phase)
  }
  if(!proof) {
    add(panel,'p','这局没有交汇候选，未安排额外删因复演。','empty')
  } else {
    const positives=proof.results.filter(r=>r.later)
    const ok=proof.results.filter(r=>r.verified)
    add(panel,'div',positives.length?'影响传到了后来者':ok.length?'交汇已核实，未见后效':'未找到对应的已核实交汇','focus-title')
    if(!proof.primary)add(panel,'p','此项属于补充检查，不计入预指定结果。','annotation')
    if(!positives.length) {
      const edgesHere=edges.filter(e=>e.source===proof.removed)
      const msg=edgesHere.length?'下方列出每一处交汇候选和保留或排除它的依据。':'原局没有以 '+label(proof.removed)+' 为起因的交汇候选。'
      add(panel,'p',msg+' 其余人的 '+proof.changes.length+' 次机会在对照中有差异。')
      if(proof.primary&&proofs.some(p=>!p.primary&&p.results.some(x=>x.later)))
        add(panel,'p','该局仅补充检查有后效。可切换上方删因项检查差异。','annotation')
    }
    proof.results.forEach((outcome,i)=>{
      if(!outcome.later)return
      const edge=edges[i]
      const chain=add(panel,'div','','chain')
      const cause=edge.type==='flow'?
        resource(ordinary.events.find(e=>e.op==='flow'&&e.at===edge.start&&e.dest===edge.site)):
        edge.type==='competition'?'同一时段申请相同场地，当时的空位不够。':
        edge.type==='release'?'归还后可以重新申请这个位置。':'从这时到归还前，'+label(edge.site)+' 少一个可用位置。'
      step(chain,edge.start,sourceOf(edge),cause,'start')
      compare(edge.recipient,'cross',[],chain)
      for(const next of outcome.later)compare(next.id,'after',next.via,chain)
      const repeats=outcome.again.filter(x=>outcome.later.some(y=>x.id===y.id)).map(x=>{
        const d=atId(variant('fixed'),x.id)
        return stamp(d.at)+' '+label(d.who)+' '+difference(atId(ordinary,x.id),d)+'。'+choices(d)+'，'+action(d)
      })
      add(panel,'p',repeats.length?'固定复演仍有差异。'+repeats.join('。')+'。':'固定复演没有在同一次后续机会里重现差异。','annotation')
    })
  }
  const cross=$('cross')
  cross.replaceChildren()
  msg('edge-title','原局交汇候选 ('+edges.length+')')
  if(!edges.length)add(cross,'p','无交汇候选。')
  edges.forEach((e,i)=>{
    const d=atId(ordinary,e.recipient)
    const test=proof.results[i]
    const el=add(cross,'div','',test.verified?'edge active':'edge')
    add(el,'b',stamp(e.start)+' '+sourceOf(e)+' → '+stamp(e.at)+' '+actor(d))
    add(el,'span',test.later?'核实交汇，并有后效。':reasons[test.exception]+'。','text')
  })
  msg('except-title','未计入候选的记录 ('+excluded.length+')')
  const except=$('exclusions')
  except.replaceChildren()
  for(const [reason,t,site,person,other] of excluded)
    add(except,'p',stamp(t)+' · '+label(site)+' · '+label(person)+(other?' 与 '+label(other):'')+'　'+reasons[reason])
}

function matrix(){
  const box=$('matrix')
  box.replaceChildren()
  if(!proof)return
  const showAll=$('show-same').checked
  const removal=label(proof.removed)
  msg('compare-note','去掉 '+removal+' 后，按同一人、同一次机会对齐。'+(proof.removed==='channel'?'':removal+' 自身不参与比较。')+
    '差异可能只在可选场地。选择一格，回看当时的场地占用。')
  const header=add(box,'div','','grid compare-head')
  const columns=['trace','free','fixed']
  for(const col of columns)add(header,'span',lanes[col])
  const entries=decisions(variant('trace')).filter(d=>d.who!==proof.removed)
  let count=0
  for(const base of entries){
    const change=proof.changes.find(c=>c.id===base.id)
    if(!change&&!showAll)continue
    count++
    const row=add(box,'div','',at===base.at?'matrix-row active':'matrix-row')
    const text=add(row,'div','','row-label')
    add(text,'b',stamp(base.at)+'　'+actor(base))
    const why=[...new Set([...(change?.free||[]),...(change?.fixed||[])].map(evidence))]
    add(text,'span',change?'涉及'+why.join('、'):'本次相同','note')
    const cells=add(row,'div','','grid')
    for(const key of columns){
      const d=atId(variant(key),base.id)
      const detail=difference(base,d)
      const title=lanes[key]+(detail?' · '+detail:'')
      const point=button(cells,'',change?.[key]?'point changed':'point',()=>go(d.at,key,'.tick[aria-pressed=true]'),
        at===d.at&&lane===key,stamp(d.at)+'，'+actor(d)+'，'+title+'，'+choices(d)+'，'+action(d))
      add(point,'span',lanes[key],'point-title')
      add(point,'strong',action(d))
      add(point,'small',choices(d)+(detail?' · '+detail:''))
    }
  }
  if(!count)add(box,'p','其余人没有可比差异。勾选「包括相同选择」查看相同的决定。','empty')
}
overview()
initFilters()
refresh()
})()
