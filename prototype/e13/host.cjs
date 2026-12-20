'use strict'
// This is a trusted in-process test harness. grant is supplied by the caller's
// host binding, never decoded from a model, renderer, or request field.
const {isDeepStrictEqual:equal}=require('node:util')
const request=require('../../contracts/v1/request.schema.json')
const copy=structuredClone
const version='1.0.0'
const layouts=new Map(request.oneOf.map(x=>[x.properties.op.const,x]))
const valid=(s,x)=>{
  if('const' in s)return x===s.const
  if(s.enum)return s.enum.includes(x)
  switch(s.type){
    case 'integer':return Number.isSafeInteger(x)&&x>=s.minimum&&x<=s.maximum
    case 'boolean':return typeof x==='boolean'
    case 'string':return typeof x==='string'&&new RegExp(s.pattern).test(x)
    case 'array':return Array.isArray(x)&&x.length<=s.maxItems&&new Set(x).size===x.length&&x.every(v=>valid(s.items,v))
    case 'object':return !!x && Object.getPrototypeOf(x)===Object.prototype &&
      Object.keys(x).length===s.required.length&&s.required.every(k=>Object.hasOwn(x,k)&&valid(s.properties[k],x[k]))
    default:return false
  }
}
const allowed={accepted:['sent','unknown','withdrawn'],sent:['delivered','unknown','withdrawn'],
  unknown:['delivered','sent','withdrawn'],delivered:['read','withdrawn'],read:['withdrawn'],withdrawn:[]}
const business=r=>({...r,scope:{...r.scope,epoch:0}})
class TrialHost {
  #s
  constructor(initial){
    this.#s=copy({...initial,decisions:[],mail:[],retired:[],events:[],used:[]})
  }
  snapshot(){return copy(this.#s)}
  static resume(state,epoch){
    if(!Number.isSafeInteger(epoch)||epoch<=state.scope.epoch)throw Error('epoch')
    const h=new TrialHost(state)
    h.#s=copy(state)
    h.#s.scope.epoch=epoch
    return h
  }
  issue(grant,r){
    const s=this.#s,op=layouts.has(r?.op)?r.op:null
    const response=(status,code,data=null)=>copy({version,op,status,code,data})
    const reject=code=>response('rejected',code)
    const good=(code,data)=>response('ok',code,data)
    if(!op)return reject('shape')
    if(r?.version!==version)return reject('version')
    if(!layouts.has(op)||!valid(layouts.get(op),r))return reject('shape')
    if(!equal(r.scope,s.scope)||!equal(grant?.scope,s.scope))return reject('scope')
    if(!['actor','purpose','channel','audience'].every(k=>equal(grant[k],r[k])))return reject('binding')
    const b=r.body
    const audience=who=>equal(r.audience,who?[who]:[])
    const permits=ref=>Array.isArray(grant.materials)&&grant.materials.includes(ref)
    if(op==='page'||op==='context'){
      const page=op==='page'
      if((page?b.observer:b.subject)!==r.actor||!audience(page?r.actor:null))return reject('binding')
      if((page&&(grant.display!==true||b.permit!=='local'))||!b.materials.every(permits))return reject('permit')
      if(r.at>s.now)return reject('future')
      if(!s.indexed)return response('unavailable','index')
      const facts=s.observations.filter(o=>o.observer===r.actor&&o.at<=r.at&&b.materials.includes(o.ref)&&
        !s.retired.includes(o.ref)&&(!o.binding||s.sources.some(z=>equal(z,o.binding)))&&(!page||(o.at===r.at&&o.phase===b.phase)))
        .map(({at,phase,mode,topic,ref,precision})=>({at,phase,mode,topic,ref,precision}))
      if(facts.length>256)return response('unavailable','capacity')
      if(page)return good('slice',{at:r.at,phase:b.phase,observer:r.actor,facts,relations:[],missing:[]})
      const options=r.at===s.now?s.windows.filter(w=>w.actor===r.actor&&w.from<=r.at&&w.until>=r.at&&
        !s.used.includes(w.ref)&&w.objects.some(k=>permits(k)&&b.materials.includes(k))).map(w=>w.ref):[]
      if(options.length>32)return response('unavailable','capacity')
      return good('view',{subject:r.actor,observations:facts,options,rules:s.scope.rules})
    }
    // Reauthorize first. Do not use a cached receipt as a capability.
    const msg=s.mail.find(m=>m.delivery===b.delivery)
    const ref=op==='delivery'?msg?.source:b.source
    const src=s.sources.find(z=>z.ref===ref)
    if(op==='delivery'||op==='input'){
      if(!audience(b.recipient)||!src||src.to!==b.recipient||src.channel!==r.channel||
         r.actor!==(op==='delivery'?'host':src.from)||!permits(ref))return reject('binding')
      if(msg&&(op==='delivery'||msg.source===ref)&&(!equal(msg.bound,src)||msg.address!==s.address))return reject('source')
      if(r.expected.address!==s.address||r.expected.source!==src.revision||
         (s.retired.includes(ref)&&!(op==='delivery'&&b.stage==='withdrawn')))return reject('source')
    }
    if(op==='attempt'&&(!audience(b.owner)||!permits(b.object)))return reject('binding')
    if(op==='advance'&&(r.actor!=='clock'||!audience(null)))return reject('binding')
    const old=s.decisions.find(x=>x.id===r.id)
    if(old){
      if(!equal(old.business,business(r)))return reject('id-conflict')
      if(op==='input'&&b.type!=='draft')return good('accepted',{delivery:b.delivery,stage:msg.stage})
      if(op==='delivery')return response(msg.stage==='unknown'?'pending':'ok',msg.stage==='unknown'?'unconfirmed':'recorded',{delivery:b.delivery,stage:msg.stage})
      return copy(old.result)
    }
    if(r.at!==s.now||r.until<s.now)return reject('expired')
    const draft=copy(s)
    const commit=(result,event=true)=>{
      draft.decisions.push({id:r.id,business:business(r),result:copy(result)})
      if(event)draft.events.push({id:r.id,op,at:r.at,code:result.code})
      this.#s=copy(draft)
      return result
    }
    if(op==='advance'){
      if(b.paused||b.continuity!=='trusted'||b.from!==s.now||r.expected.cursor!==s.now||b.to<b.from||b.to>r.until)return reject('clock')
      // J0 has no domain process executor. Stop before crossing a due process.
      const settled=s.next===null?b.to:Math.min(s.next,b.to)
      draft.now=settled
      return commit(good('settled',{settled,next:s.next,remaining:settled<b.to?{from:settled,to:b.to}:null}),settled>s.now)
    }
    if(op==='input'){
      if(b.type==='draft')return commit(good('draft',{delivery:null,stage:'draft'}),false)
      if(msg||s.mail.some(m=>m.source===ref))return reject('duplicate-source')
      draft.mail.push({bound:copy(src),address:s.address,source:ref,delivery:b.delivery,stage:'accepted',at:r.at,trail:[{at:r.at,stage:'accepted'}]})
      return commit(good('accepted',{delivery:b.delivery,stage:'accepted'}))
    }
    if(op==='delivery'){
      const {stage,evidenceAt,delivery}=b
      if(evidenceAt<msg.at||evidenceAt>r.at||(stage!==msg.stage&&!allowed[msg.stage].includes(stage)))return reject('stage')
      const changed=stage!==msg.stage
      if(changed){
        const m=draft.mail.find(x=>x.delivery===delivery)
        Object.assign(m,{stage,at:evidenceAt})
        m.trail.push({at:evidenceAt,stage})
        if(stage==='read')draft.observations.push({binding:copy(src),observer:src.to,at:evidenceAt,phase:stage,mode:'heard',topic:src.topic,ref,precision:src.precision??'minute'})
        if(stage==='withdrawn')draft.retired.push(ref)
      }
      return commit(stage==='unknown'?response('pending','unconfirmed',{delivery,stage}):good('recorded',{delivery,stage}),changed)
    }
    const w=s.windows.find(w=>w.ref===b.window&&w.actor===r.actor)
    if(!w||w.from>s.now||s.now>w.until||s.used.includes(w.ref)||!w.objects.includes(b.object))return reject('window')
    const obj=draft.items.find(x=>x.ref===b.object&&x.owner===b.owner)
    if(!obj||obj.revision!==r.expected.object||obj.licensedTo!==null)return reject('precondition')
    draft.used.push(w.ref)
    // Fixed owner's prior policy, separate from the requester's intent.
    const approved=obj.reply==='lend'
    if(approved&&obj.revision>=Number.MAX_SAFE_INTEGER)return response('unavailable','capacity')
    if(approved){obj.licensedTo=r.actor; obj.revision++}
    const data={object:obj.ref,licensedTo:obj.licensedTo,revision:obj.revision}
    return commit(approved?good('licensed',data):response('blocked','refused',data))
  }
}
module.exports={TrialHost}
