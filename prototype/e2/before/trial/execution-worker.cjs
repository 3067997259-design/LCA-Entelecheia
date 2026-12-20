'use strict'
const {main}=require('./child.cjs')
const {request}=require('./input.cjs')
const {run}=require('../execute.cjs')
main('execution',data=>{
  const {setup,seed}=request(data)
  return run(setup,seed)
})
