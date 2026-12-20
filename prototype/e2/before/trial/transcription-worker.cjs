'use strict'
const {main}=require('./child.cjs')
const {compile,validateTranscription}=require('../compile.cjs')
main('transcription',(text,options)=>{
  const draft=compile(text,options)
  if(validateTranscription(text,draft,options)!==true)throw Error('draft')
  return draft
})
