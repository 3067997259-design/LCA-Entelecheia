'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const { exercise }=require('./compare.cjs');
test('E1.2 与 E1.3 离线副本并存，切组、取消、导出、清空和轮流重启互不改写', {timeout:30000},async t=>{
  const result=await exercise();
  assert.equal(result.externalCalls,0);
  assert.equal(result.serverCopies,4);
  assert.equal(result.observations.length,5);
  assert.deepEqual(result,require('./result.json'));
  t.diagnostic('同时回环，先后四个临时副本，五组交互，外部调用 0。旧台取消后遗留的一局由夹具另行释放。');
});
