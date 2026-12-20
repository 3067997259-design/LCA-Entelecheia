'use strict';
// W1: no transport. The JSON output is only for local human review.
const L=require('./library.js');
const A=require('./acceptance.js');
const S=require('./shop.js');
const B=require('./blind.js');
const {version}=require('./journal.js');
function bundle(){
  const library=L.visit();
  const cases=A.run();
  if(cases.length!==6||cases.some(c=>!c.pass))throw Error('Acceptance incomplete');
  const snapshots=[1,2,3,4].flatMap(step=>['taozi','qingxi','public'].map(who=>L.packet(library,step,who).snapshot));
  return {version,distribution:'local_only',externalCalls:0,caseResults:cases,snapshots};
}
function blind(){return B.turn(S.open(),17).input;}
module.exports={bundle,blind};
if(require.main===module){
  const cmd=process.argv[2];
  if(cmd!=='blind'&&cmd!=='w1')throw Error('Use blind or w1');
  console.log(JSON.stringify(cmd==='blind'?blind():bundle(),null,2));
}
