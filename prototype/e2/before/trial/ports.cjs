'use strict'
// No callback selection from a transcript or external argument.
const {digest}=require('./data.cjs')
const {launch,isolationMap}=require('./isolate.cjs')
function production(){
  const map=isolationMap(require('../worker-files.json'))
  const allow={transcription:digest(map.transcription),execution:digest(map.execution)}
  return Object.freeze({
    allow:Object.freeze(allow),
    transcribe:req=>launch('transcription',req,map),
    execute:req=>launch('execution',req,map),
    compareTranscripts:(a,b)=>require('../compile.cjs').compareTranscripts(a,b),
    verify:(setup,seed,trace)=>require('../review.cjs').verify(setup,seed,trace),
    compare:(a,b)=>require('../review.cjs').compare(a,b),
    observe:(trace,query,at)=>require('../review.cjs').observe(trace,query,at),
    publicPaths:setup=>require('../review.cjs').publicPaths(setup),
    known:setup=>require('../review.cjs').known(setup)
  })
}
module.exports={production}
