'use strict'
const a=require('node:assert/strict'),t=require('node:test')
const {execute}=require('./permissions.cjs')
const result=execute()
for(const [group,n] of [['direct',78],['joined',45],['positive',9],['no-instruction',8]]){
  t('首封干预约束的权属和范围 '+group,()=>{
    const rows=result.rows.filter(r=>r.group===group)
    a.equal(rows.length,n)
    const bad=rows.filter(r=>!r.ok)
    a.equal(bad.length,0,JSON.stringify(bad[0]))
  })
}
