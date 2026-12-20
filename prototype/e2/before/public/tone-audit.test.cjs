'use strict'
const a=require('node:assert/strict'),t=require('node:test')
const {rescan}=require('./tone-audit.cjs')
const result=rescan()
for(const [key,count] of [['mixed',13],['framing',32],['authority',21]]){
  t('原稿语气与实际申请交叉核对 '+key,()=>{
    const rows=result.rows.filter(r=>r.family===key)
    a.equal(rows.length,count)
    const failed=rows.filter(r=>r.warnings.length)
    a.equal(failed.length,0,JSON.stringify(failed[0]))
  })
}
