'use strict'
// Dispatcher for structured synthetic and sealed anonymous programs.
// Formal input admission and process isolation are separate trial boundaries.
const classic=require('./pairs/runtime.cjs')
const goals=require('./life/runtime.cjs')
function run(setup,seed,options={}){
  return (Object.hasOwn(setup,'life')?goals:classic).run(setup,seed,options)
}
module.exports={run}
