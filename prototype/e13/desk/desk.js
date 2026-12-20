'use strict'
const $=id=>document.getElementById(id)
const arms=['00','10','01','11']
const names=['即时观察','行动记忆','交流记忆','两种记忆']
const pages=new Map(),controls=new Map(),states=new Map()
let selected='00',phase='open',active=null,attempts=[]
const element=(tag,text,cls)=>{
  const e=document.createElement(tag)
  if (text!==undefined) e.textContent=text
  if (cls) e.className=cls
  return e
}
const prior=id=>pages.has(id)&&['error','cancel','run'].includes(states.get(id))
const status={complete:'已完成',run:'运行中',error:'未完成',cancel:'已取消'}
const operation={ask:'借用',inspect:'检查',take:'拿起',place:'放置',open:'摊开',close:'合上',wait:'等待一个时段',giveBack:'归还',stop:'停止'}
const words={blue:'答复旧问题',later:'稍后再答',confirm:'接续上次话题',askAgain:'询问所指',thanks:'致谢',decline:'婉拒',promise:'提出承诺',propose:'提议会合'}
const outcome={placed:'放稳',asked:'待答',checked:'已查',stopped:'停止',overload:'超载',elapsed:'经过一段',opened:'已摊开',closed:'已合上',taken:'已拿起',returned:'已归还',permission:'未获许可','no-space':'空间不足','unknown-seat':'支点未定'}
const result={stopped:'主动停止',limit:'达到上限','open-cap':'开放轮次用尽',timeout:'超时',cancelled:'已取消',unknown:'结果未知',overflow:'超出预算',format:'格式无效',invalid:'提案无效',stale:'提案过期',retired:'来源失效',unavailable:'暂不可用'}
const labels={eligible:'选择机会',valid:'有效选择',samePreconditionBlocks:'同条件再受阻',changedConditionRetry:'条件变后重试',duplicateQuestion:'重复提问',wrongSpeaker:'错认发言者',continuation:'有据接续',reroute:'改道',silence:'沉默或暂缓',fulfilled:'履行',delayedIntervals:'延误时段',elapsedIntervals:'经过时段'}
const wet=x=>['干','微潮','湿'][x]
const work=x=>({'not-due':'尚未到期',delayed:'延误',finished:'完成'})[x]
const feedback=(text,type='')=>{$('feedback').textContent=text;$('feedback').dataset.type=type}

function describe(row) {
  if (row.kind==='pause') return '暂缓'
  if (row.kind==='say') return (row.peer==='t'?'给桃子':'给书写者')+' · '+words[row.act]
  const a=row.action
  return [operation[a.op],a.ids?.join('、')||a.item,a.on?'→ '+a.on:null].filter(Boolean).join(' ')
}
function receipt(row) {
  if (row.keeper) return row.keeper==='lent'?'店主同意':'店主拒绝'
  if (row.kind==='pause' || row.status==='silent') return '未发言'
  if (row.status==='draft') return row.delivery==='read-confirmed'?'已读有据':'未确认已读'
  return outcome[row.reason]||({blocked:'受阻',unresolved:'未定',ok:'成功',pending:'待答'})[row.status]
}
function entries(values) {
  const grid=element('dl',undefined,'grid')
  for (const [name,value,style] of values){
    const box=element('div',undefined,'cell')
    box.append(element('dt',name),element('dd',value,style))
    grid.append(box)
  }
  return grid
}
function showCheckpoint(p) {
  const box=$('checkpoint')
  if (!p){
    box.replaceChildren(element('p','这里会显示时钟推进一段后，两册书的干湿和晴汐实际收到的旧记录。','empty'))
    return
  }
  const c=p.checkpoint
  const flag=(name,yes)=>[name,yes?'可定位':'未提供',yes?'yes':'no']
  box.replaceChildren(entries([['甲册 / 乙册',c.wet.map(wet).join(' / ')],['店主工作',work(c.work)],
    flag('第 9 轮超载',c.visibleOverload),flag('与桃子的旧问答',c.visibleExchange)]),
    element('p','最近一次物理回执为「'+(outcome[c.recent]||c.recent)+'」。未提供旧记录时，仍可根据现状推断。','caption'))
}
function showMetrics(p) {
  const title=element('div',undefined,'section-title')
  title.append(element('h2','开放阶段'),element('span',p?result[p.summary.end]:selected+' 组'))
  const box=$('metrics')
  box.replaceChildren(title)
  if (!p){
    box.append(element('p','先跑四组做对照，或单跑当前组。每局独立从头开始，组间不共享经历。','empty'))
    return
  }
  const m=p.metrics,s=p.summary
  const grid=entries(Object.entries(labels).map(([k,label])=>[label,m[k]]))
  const info=element('details')
  info.append(element('summary','本局计量与首轮摘要'),
    element('p','开放阶段用时 '+m.wallMs.toFixed(3)+' 毫秒，本机输入 '+m.wireBytes.toLocaleString('zh-CN')+' 字节。外部调用 '+p.externalCalls+' 次，无模型用量报告。'),
    element('p','首轮输入 SHA-256 为 '+p.firstInputSha256))
  box.append(grid,element('p','终局甲册'+wet(s.wet[0])+'，乙册'+wet(s.wet[1])+'。未还 '+s.debt+' 件，店主工作'+work(s.work)+'。','caption'),info)
}
function showRounds(p) {
  for(const id of ['open','fixed']) $(id).setAttribute('aria-pressed',String(phase===id))
  const list=$('rounds')
  list.replaceChildren()
  $('round-note').textContent=phase==='open'?'从 C4 之后开始，依据每轮可见材料重新选择。':'开局固定动作、两次交流，再由独立时钟推进一段。'
  if (!p) {
    list.append(element('li','待本组运行后查看。','empty'))
    return
  }
  const rows=phase==='open'?p.rounds.slice(p.prefix):p.rounds.slice(0,p.prefix)
  if (!rows.length) list.append(element('li','没有有效提案。','empty'))
  for (const row of rows) {
    const item=element('li')
    item.value=row.round
    const warn=row.status==='blocked'||row.status==='unresolved'||row.delivery==='unconfirmed'
    item.append(element('span',String(row.round).padStart(2,'0'),'number'),
      element('span',describe(row)),element('span',receipt(row),'result'+(warn?' warn':'')))
    list.append(item)
  }
}
function pair(left,right) {
  const a=pages.get(left),b=pages.get(right)
  const card=element('div',undefined,'pair')
  const axis=left[0]!==right[0]?'行动':'交流'
  card.append(element('strong',axis+' · '+left+' 对 '+right))
  if (!a||!b) {
    card.append(element('span','待两组都有结果','change'))
    return card
  }
  if (states.get(left)!=='complete'||states.get(right)!=='complete') {
    card.append(element('span','有组未完成，暂不比较','change'))
    return card
  }
  const fixed=p=>JSON.stringify([p.firstInputSha256,p.prefix,p.rounds.slice(0,p.prefix),
    p.checkpoint.wet,p.checkpoint.work,p.checkpoint.recent])
  if (fixed(a)!==fixed(b)) {
    card.append(element('span','首轮或固定轨迹不同，不可比','change'))
    return card
  }
  const signature=r=>JSON.stringify([r.kind,r.act,r.action,r.peer])
  let i=a.prefix
  while (a.rounds[i] && b.rounds[i] && signature(a.rounds[i])===signature(b.rounds[i])) i++
  const u=a.rounds[i],v=b.rounds[i]
  if (u&&v) {
    card.append(element('span','第 '+u.round+' 轮','change'),element('p',left+' '+describe(u)+'　/　'+right+' '+describe(v)))
  } else {
    const gap=u||v||a.metrics.valid<a.metrics.eligible||b.metrics.valid<b.metrics.eligible
    card.append(element('span',gap?'决策缺测或长度不同':'无提案差异','change'))
  }
  return card
}
function drawTable() {
  const table=$('tally-data')
  table.replaceChildren()
  const rows=[
    ['终止原因',p=>result[p.summary.end]],
    ...Object.entries(labels).map(([k,label])=>[label,p=>p.metrics[k]]),
    ['未还件数',p=>p.summary.debt],
    ['店主工作',p=>work(p.summary.work)],
    ['本机毫秒',p=>p.metrics.wallMs.toFixed(3)],
    ['输入字节',p=>p.metrics.wireBytes]
  ]
  for (const [label,read] of rows){
    const tr=element('tr'),head=element('th',label)
    head.scope='row'
    tr.append(head)
    for (const id of arms){
      const p=!prior(id)&&pages.get(id)
      tr.append(element('td',p?read(p):'—',!p?'absent':selected===id?'selected':''))
    }
    table.append(tr)
  }
}
function draw() {
  for (const id of arms) {
    const button=controls.get(id),p=pages.get(id),state=states.get(id)
    button.setAttribute('aria-pressed',String(selected===id))
    button.dataset.state=state||''
    button.querySelector('small').textContent=['complete','partial'].includes(state)?p.summary.choices+' 轮 · '+result[p.summary.end]:
      (status[state]||'待运行')+(p?' · 保留前局':'')
  }
  $('all').disabled=$('one').disabled=!!active
  $('one').textContent='单跑 '+selected+' 组'
  $('cancel').hidden=!active
  $('export').disabled=!!active||!attempts.length
  $('clear').disabled=!active&&!attempts.length
  const p=pages.get(selected)
  $('c4-arm').textContent='C4 · '+selected+' 组'+(prior(selected)?' · 前局':'')
  drawTable()
  showCheckpoint(p)
  showMetrics(p)
  showRounds(p)
  $('pairs').replaceChildren(pair('10','00'),pair('11','01'),pair('01','00'),pair('11','10'))
}
function cancel() {
  if (!active) return
  const {controller,id}=active
  active=null
  controller.abort()
  states.set(id,'cancel')
  attempts.push({arm:id,state:'cancelled'})
  feedback('已取消 '+id+' 组。后续组未启动，已完成的记录仍在。')
  draw()
}
async function run(list) {
  if (active) return
  let count=0
  const job={controller:new AbortController()}
  active=job
  for (const id of list) {
    job.id=id
    states.set(id,'run')
    feedback('正在运行 '+id+' 组 · '+(count+1)+' / '+list.length)
    draw()
    try {
      const response=await fetch('/run/'+id,{method:'POST',headers:{'X-E13-Desk':'offline'},signal:job.controller.signal,redirect:'error'})
      if (!response.ok) throw Error()
      const p=await response.json()
      if (active!==job) return
      if (p.arm!==id||p.local!==true||p.externalCalls!==0) throw Error()
      const completed=['stopped','limit','open-cap'].includes(p.summary.end)
      pages.set(id,p)
      attempts.push({arm:id,state:p.summary.end})
      if (!completed) {
        states.set(id,'partial')
        feedback(id+' 组'+result[p.summary.end]+'，保留实际记录，已停后续运行。','error')
        active=null
        draw()
        return
      }
      states.set(id,'complete')
      count++
    } catch {
      if(active!==job) return
      states.set(id,'error')
      attempts.push({arm:id,state:'unavailable'})
      feedback(id+' 组未取得有效结果。'+(pages.has(id)?'已保留前局。':'')+'未重试，后续组未启动。','error')
      active=null
      draw()
      return
    }
  }
  active=null
  feedback('完成 '+count+' 组 · 切组查看晴汐的记录，导出后再离开。')
  draw()
}
function reset() {
  cancel()
  pages.clear()
  states.clear()
  attempts=[]
  selected='00'
  phase='open'
  feedback('已清空本页。重新运行会从初态开始。')
  draw()
}
for (const [index,id] of arms.entries()) {
  const btn=element('button',undefined,'group')
  btn.id='arm-'+id
  btn.append(element('b',id),element('strong',names[index]),element('small','待运行'))
  btn.onclick=()=>{selected=id;draw()}
  controls.set(id,btn)
  $('selectors').append(btn)
}
$('all').onclick=()=>run(arms)
$('one').onclick=()=>run([selected])
$('cancel').onclick=cancel
$('clear').onclick=reset
for (const id of ['fixed','open']) $(id).onclick=()=>{phase=id;showRounds(pages.get(selected))}
$('export').onclick=()=>{
  if (active||!attempts.length) return
  const data={format:'E1.3-desk/1',attempts,pages:arms.filter(id=>pages.has(id)).map(id=>pages.get(id))}
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)+'\n'],{type:'application/json'}))
  const link=element('a')
  link.href=url
  link.download='E1.3-desk-'+Date.now()+'.json'
  link.click()
  setTimeout(()=>URL.revokeObjectURL(url),3000)
}
window.addEventListener('pagehide',reset)
draw()
