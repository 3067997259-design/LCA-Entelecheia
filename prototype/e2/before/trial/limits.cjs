'use strict'
// Hard upper bounds for one world letter. The controller is local and trusted.
// Measured usage is kept separately from these precommitted maxima.
const KiB=1024,MiB=1024*KiB
const limits=Object.freeze({
  format:'trial/2',runtime:'v24.14.0',arch:'x64',platform:'win32',
  seeds:Object.freeze([17,43,107]),worlds:1,maxVariants:12,maxPrograms:24,
  rounds:5,reviews:8,checks:48,lines:4096,letterBytes:64*KiB,
  requestBytes:512*KiB,descriptorBytes:64*KiB,transcriptBytes:6*MiB,
  draftBytes:9*MiB,comparisonBytes:16*MiB,worldBytes:16*MiB,
  rulesBytes:512*KiB,inputBytes:64*KiB,outputBytes:4*MiB,
  slotBytes:6*MiB,detailBytes:8*MiB,scoreBytes:24*MiB,
  events:192,opportunities:128,elapsedSteps:256,
  timeoutMs:15000,controllerMs:1800000,heapMiB:192,
  turns:1,retries:0,models:0,external:0,
  diskBytes:2048*MiB,transcription:'bounded-choices/2',policy:'one-first-one-cold/2'
})
function cost(programs,variants,kernel=false){
  const slots=programs*limits.seeds.length
  // Both phases reserve at most six MiB per slot. Only one post-run
  // observation is persisted. Metadata includes all tickets, sources, gates,
  // inventories and disclosures, with more than a factor of two slack.
  const transcriptionProcesses=kernel?0:3*limits.rounds
  const storage={outcomes:2*slots*limits.slotBytes,observations:slots*limits.detailBytes,
    drafts:kernel?0:2*limits.rounds*limits.draftBytes,comparisons:kernel?0:limits.rounds*limits.comparisonBytes,
    world:limits.worldBytes,criteria:limits.reviews*2*limits.rulesBytes,report:limits.scoreBytes,
    metadata:64*MiB}
  const reservedBytes=Object.values(storage).reduce((a,b)=>a+b,0)
  if(reservedBytes>limits.diskBytes)throw Error('storage-budget')
  return {variants,programs,slots,attempts:slots*2,wallMsPerPhase:slots*limits.timeoutMs,
    transcriptionProcesses,transcriptionWallMs:transcriptionProcesses*limits.timeoutMs,
    workerWallMs:(transcriptionProcesses+slots*2)*limits.timeoutMs,storage,reservedBytes,
    maximumEventsPerPhase:slots*limits.events,maximumOpportunitiesPerPhase:slots*limits.opportunities,
    bytesPerSlot:limits.slotBytes,bytesPerReview:limits.detailBytes,
    dataRootLimit:limits.diskBytes,controllerMsPerPhase:limits.controllerMs,
    heapMiBPerWorker:limits.heapMiB,external:0}
}
module.exports={limits,cost}
