'use strict'
// Convenience for public tooling only. Execution imports runtime.cjs directly.
// The review modules below have no dependency on the engine or test inputs.
const {variants,applyFields}=require('./variants.cjs')
const {sensitivity}=require('./sensitivity.cjs')
const {compare}=require('./difference.cjs')
module.exports={variants,applyFields,sensitivity,compare,run(...args){return require('./runtime.cjs').run(...args)}}
