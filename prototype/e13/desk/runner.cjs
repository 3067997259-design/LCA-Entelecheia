'use strict'
const { parentPort,workerData } = require('node:worker_threads')
const { runArm } = require('../people/experiment.cjs')
const { project } = require('./projection.cjs')
// One worker owns exactly one fresh trial. No saved state or raw request is returned.
runArm(workerData).then(({page})=>parentPort.postMessage(project(workerData,page)))
  .catch(()=>parentPort.postMessage(null))
