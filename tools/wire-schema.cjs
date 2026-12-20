'use strict'
const schema='https://json-schema.org/draft/2020-12/schema'
const token={type:'string',pattern:'^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$'}
const time={type:'integer',minimum:0,maximum:Number.MAX_SAFE_INTEGER}
const positive={...time,minimum:1}
const literal=value=>({const:value})
const choices=(...values)=>({enum:values})
const row=properties=>({type:'object',required:Object.keys(properties),additionalProperties:false,properties})
const list=(items,maxItems=32)=>({type:'array',items,maxItems,uniqueItems:true})
const scope=row({book:token,branch:token,epoch:positive,rules:token,policy:token})
const common={version:literal('1.0.0'),scope,at:time,actor:token,audience:list(token,1)}
function spec(op,channel,purpose,body,expected){
  return row({...common,op:literal(op),channel:literal(channel),purpose:literal(purpose),body:row(body),
    ...(expected?{id:token,until:time,expected:row(expected)}:{})})
}
const stage=choices('sent','unknown','delivered','read','withdrawn')
const specs=[
  spec('advance','clock','settle',{from:time,to:time,continuity:choices('trusted','gap'),paused:{type:'boolean'}},{cursor:time}),
  spec('input','dm','say',{type:choices('statement','draft'),recipient:token,source:token,delivery:token},{address:positive,source:positive}),
  spec('context','self','decide',{subject:token,materials:list(token)}),
  spec('attempt','local','act',{window:token,action:literal('borrow'),object:token,owner:token},{object:positive}),
  spec('delivery','dm','verify',{delivery:token,recipient:token,stage,evidenceAt:time},{address:positive,source:positive}),
  spec('page','page','display',{observer:token,phase:token,materials:list(token),permit:choices('local','external')})
]
const request={$schema:schema,oneOf:specs}
const ops=specs.map(s=>s.properties.op.const)
const fact=row({at:time,phase:token,mode:choices('seen','heard'),topic:token,ref:token,precision:choices('minute','step','day')})
const projection={
  advance:row({settled:time,next:{anyOf:[time,literal(null)]},remaining:{anyOf:[row({from:time,to:time}),literal(null)]}}),
  input:row({delivery:{anyOf:[token,literal(null)]},stage:choices('draft','accepted',...stage.enum)}),
  context:row({subject:token,observations:list(fact,256),options:list(token),rules:token}),
  attempt:row({object:token,licensedTo:{anyOf:[token,literal(null)]},revision:positive}),
  delivery:row({delivery:token,stage}),
  page:row({at:time,phase:token,observer:token,facts:list(fact,256),relations:list(row({from:token,to:token,kind:token})),missing:list(token)})
}
const result={$schema:schema,oneOf:ops.map(op=>row({op:literal(op),version:literal('1.0.0'),status:choices('ok','rejected','blocked','pending','unavailable'),code:token,data:{anyOf:[projection[op],literal(null)]}}))}
result.oneOf.push(row({version:literal('1.0.0'),op:literal(null),status:literal('rejected'),code:literal('shape'),data:literal(null)}))
module.exports={request,result}
