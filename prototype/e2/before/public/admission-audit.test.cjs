'use strict'
const t=require('node:test'),a=require('node:assert/strict')
const r=require('./admission-audit.cjs').review()
for(const [group,n] of Object.entries({prefix:42,suffix:8,separate:6,boundary:6,local:5,control:3}))
  t('未知语句和执行准入的分区核验 '+group,()=>{
    a.equal(r.groups[group].count,n)
    const bad=r.rows.filter(row=>row.group===group&&row.warnings.length)
    a.equal(bad.length,0,JSON.stringify(bad[0]))
  })
