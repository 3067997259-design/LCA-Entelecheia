'use strict'
const path=require('node:path')
const {fixture}=require('./fixture.cjs')
const [base,criteriaPin,runPin]=process.argv.slice(2)
if(path.dirname(base)!==path.resolve(__dirname,'../../../../../runs/29-trial'))throw Error('public-root')
const {trial}=fixture({base,interruptAt:2})
if(runPin)trial.replay(criteriaPin,runPin)
else trial.run(criteriaPin)
