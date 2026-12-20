'use strict'
// Reject new fields and unknown values rather than disclosing them on a new surface.
function requireField(value) {
  if (!value) throw new Error('projection')
}
function exact(object, names) {
  requireField(object && Object.getPrototypeOf(object) === Object.prototype &&
    Object.keys(object).length === names.length && names.every(k => Object.hasOwn(object,k)))
}
const natural = value => Number.isSafeInteger(value) && value >= 0
const wet = value => Array.isArray(value) && value.length === 2 && value.every(x => [0,1,2].includes(x))
const item = value => typeof value === 'string' && /^obj-[1-6]$/.test(value)
const work = value => ['not-due','delayed','finished'].includes(value)
const actions = {
  inspect:['item'], ask:['ids'], take:['item'], open:['item'], close:['item'],
  place:['item','on'], giveBack:['item'], wait:[], stop:[]
}
const reasons = [
  'asked','checked','taken','opened','closed','placed','returned','elapsed','stopped',
  'overload','permission','not-ready','inspect-first','not-grounded','unknown-seat','no-plane',
  'no-space','already-answered','in-use','not-in-hand','immovable'
]
const metrics = ['eligible','valid','samePreconditionBlocks','changedConditionRetry','duplicateQuestion',
  'wrongSpeaker','continuation','reroute','silence','fulfilled','delayedIntervals','elapsedIntervals','wireBytes']
function action(a) {
  requireField(a && typeof a.op==='string' && Object.hasOwn(actions,a.op))
  exact(a,['op',...actions[a.op]])
  if (a.op === 'ask') {
    requireField(Array.isArray(a.ids) && a.ids.length>0 && a.ids.length<=3 && a.ids.every(item))
  } else requireField(actions[a.op].every(k => item(a[k])))
}
function validateRound(row,index) {
  const names=['round','kind','status']
  requireField(row.round===index+1)
  if (row.kind==='physical') {
    names.push('action','reason')
    action(row.action)
    requireField(['ok','blocked','unresolved','pending'].includes(row.status) && reasons.includes(row.reason))
    if (Object.hasOwn(row,'keeper')) {
      names.push('keeper')
      requireField(row.action.op==='ask' && ['lent','refused'].includes(row.keeper))
    }
  } else if (row.kind==='say') {
    names.push('act','peer')
    if (row.status==='draft'){
      names.push('delivery')
      requireField(['read-confirmed','unconfirmed'].includes(row.delivery))
    }
    requireField(['draft','silent'].includes(row.status) &&
      ['blue','later','confirm','askAgain','thanks','decline','promise','propose'].includes(row.act))
  } else {
    requireField(row.kind==='pause' && row.status==='paused')
  }
  if (Object.hasOwn(row,'peer')) {
    if (!names.includes('peer')) names.push('peer')
    requireField(['w','t'].includes(row.peer))
  }
  exact(row,names)
}

function project(arm,page) {
  // JSON normalization strips prototypes and prevents getters reaching the response.
  const p=JSON.parse(JSON.stringify(page))
  exact(p,['revision','purpose','strategy','seed','arm','firstInputSha256','checkpoint','prefix',
    'summary','metrics','rounds','local','externalCalls'])
  requireField(p.revision==='E1.3-extension/1' && p.purpose==='synthetic-interruption' &&
    p.strategy==='greedy-visible-v1' && p.seed===17 && p.local===true && p.externalCalls===0)
  requireField(p.arm===arm && typeof arm==='string' && /^[01]{2}$/.test(arm))
  requireField(typeof p.firstInputSha256==='string' && /^[0-9a-f]{64}$/.test(p.firstInputSha256))
  const c=p.checkpoint,s=p.summary,m=p.metrics
  exact(c,['wet','work','recent','visibleOverload','visibleExchange'])
  requireField(wet(c.wet) && work(c.work) && reasons.includes(c.recent) &&
    typeof c.visibleOverload==='boolean' && typeof c.visibleExchange==='boolean')
  exact(s,['end','choices','intervals','wet','work','debt','occupied','scope'])
  exact(s.scope,['book','branch'])
  requireField(s.scope.book==='synthetic-shop' && s.scope.branch==='trial')
  requireField(['stopped','limit','open-cap','timeout','cancelled','unknown','overflow','format','invalid',
    'stale','retired','unavailable'].includes(s.end))
  requireField(wet(s.wet) && work(s.work) && natural(s.choices) && natural(s.intervals) &&
    natural(s.debt) && typeof s.occupied==='boolean')
  exact(m,[...metrics,'wallMs','reportedUsage'])
  requireField(metrics.every(k=>natural(m[k])) && Number.isFinite(m.wallMs) &&
    m.wallMs>=0 && m.reportedUsage===null && m.valid<=m.eligible)
  requireField(Array.isArray(p.rounds) && p.rounds.length<=32 && p.rounds.length===s.choices &&
    natural(p.prefix) && p.prefix+m.valid===p.rounds.length)
  p.rounds.forEach(validateRound)
  return p
}
module.exports={project}
