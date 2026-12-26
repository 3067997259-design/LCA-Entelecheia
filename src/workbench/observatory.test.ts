import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { WorkbenchStateView } from './presets.ts';
type StateResponse = { state: WorkbenchStateView & { viewVersion: string; sandboxId: string; automaticAllowed: boolean } };
import {
  buildEpistemicSlice,
  buildWorkbenchStateView,
  createMinimalWorkbenchSession,
  createRiverBendSession,
  defaultAdvanceTime,
  defaultExportSnapshots,
  defaultSendDm,
  defaultSetPolicy,
} from './presets.ts';
import { startWorkbenchServer, type RunningWorkbenchServer } from './server.ts';

async function withServer(run: (srv: RunningWorkbenchServer) => Promise<void>) {
  const server = await startWorkbenchServer({ port: 0 });
  try { await run(server); } finally { await server.close(); }
}

function post(server: RunningWorkbenchServer, path: string, input: object, headers: Record<string, string> = {}) {
  return fetch(server.url + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(input) });
}

describe('Local observatory and the separate workbench sandbox', () => {
  it('does not record a source, delivery or reply when a live DM is refused', async () => {
    const session = createRiverBendSession();
    const before = session.store.getLatestSeq();
    await assert.rejects(defaultSendDm(session, {
      to: 't', text: '仅限离线', runtimeModel: { useGateway: true, confirmedByUser: true },
    }));
    assert.equal(session.store.getLatestSeq(), before);
    assert.equal(session.chatLog.length, 0);
    assert.equal(buildEpistemicSlice(session, 't').observations.some(o => o.topic === '仅限离线'), false);
  });

  it('never claims a host-authored DM was delivered in the lone-resident world', async () => {
    const session = createMinimalWorkbenchSession();
    const before = session.store.getLatestSeq();
    await assert.rejects(defaultSendDm(session, { to: 'taozi', text: '不应伪造已读' }));
    assert.equal(session.store.getLatestSeq(), before);
    assert.equal(session.chatLog.length, 0);
  });

  it('keeps a draft out of observations and a question out of evidence about the same question', async () => {
    const session = createRiverBendSession();
    const draft = await defaultSendDm(session, { to: 't', text: '草稿含花筏', deliveryMode: 'draft_only' });
    assert.equal(draft.stage, 'draft');
    assert.equal(buildEpistemicSlice(session, 't').observations.some(o => o.topic === draft.userText), false);
    const answer = await defaultSendDm(session, { to: 't', text: '谁见过花筏？' });
    assert.equal(answer.stage, 'read');
    assert.doesNotMatch(answer.replyText!, /谁见过花筏|听来信说起/);
    assert.equal(buildEpistemicSlice(session, 't').observations.some(o => o.topic === answer.userText), true);
    const bag = await defaultSendDm(session, { to: 't', text: '便笺写了什么？' });
    assert.doesNotMatch(bag.replyText!, /晴汐|牛皮纸袋|回水弯/);
  });

  it('does not carry consent from a lower tier into L4 or label a live snapshot with a different tick', () => {
    const session = createRiverBendSession();
    defaultSetPolicy(session, { ceiling: 'L2', l4Confirmed: true });
    assert.throws(() => defaultSetPolicy(session, { ceiling: 'L4' }));
    defaultSetPolicy(session, { ceiling: 'L4', l4Confirmed: true });
    defaultSetPolicy(session, { ceiling: 'L2' });
    assert.equal(session.policy.l4Confirmed, false);
    const initial = session.store.getCursor();
    defaultAdvanceTime(session, { minutes: 15 });
    assert.throws(() => defaultExportSnapshots(session, { placeId: 'west-bank', at: initial }));
    assert.throws(() => defaultExportSnapshots(session, { placeId: 'missing' }));
    assert.equal(buildWorkbenchStateView(session).calendar.tick, initial + 15);
  });

  it('serves the atlas, keeps the advanced tools and preserves each world until an explicit reset', () => withServer(async server => {
    const entry = await (await fetch(server.url)).text();
    assert.match(entry, /世界观察台/);
    for (const file of ['observatory.css', 'observatory.js', 'atlas.js', 'advanced']) {
      const response = await fetch(server.url + '/' + file);
      assert.equal(response.status, 200);
      assert.ok((await response.text()).length > 400);
    }
    const state = await (await fetch(server.url + '/api/state')).json() as StateResponse;
    const start = state.state.calendar.tick;
    const firstVersion = state.state.viewVersion;
    assert.ok(state.state.sandboxId);
    assert.ok(firstVersion);
    const stepped = await (await post(server, '/api/advance', { minutes: 15, automatic: true }, { 'x-workbench-version': firstVersion })).json() as StateResponse;
    assert.equal(stepped.state.calendar.tick, start + 15);
    assert.ok(stepped.state.residentSlices.some((s: { actorId: string }) => s.actorId === 'k'));
    assert.equal((await post(server, '/api/advance', { minutes: 15, automatic: true }, { 'x-workbench-version': firstVersion })).status, 409);
    const switched = await (await post(server, '/api/world', { cartridge: 'minimal' })).json() as StateResponse;
    assert.equal(switched.state.cartridge, 'minimal');
    assert.notEqual(switched.state.sandboxId, state.state.sandboxId);
    assert.equal(switched.state.residentSlices.length, 1);
    const returned = await (await post(server, '/api/world', { cartridge: 'hanaikada' })).json() as StateResponse;
    assert.equal(returned.state.calendar.tick, start + 15);
    assert.equal(returned.state.sandboxId, state.state.sandboxId);
    assert.notEqual(returned.state.viewVersion, stepped.state.viewVersion);
    const reset = await (await post(server, '/api/reset', { cartridge: 'hanaikada' })).json() as StateResponse;
    assert.notEqual(reset.state.sandboxId, state.state.sandboxId);
    assert.equal(server.getSession().store.getCursor(), start);
  }));

  it('declines stale, cross-site or invalid writes, never mutating the live scene or calling an external service', () => withServer(async server => {
    const session = server.getSession();
    const tick = session.store.getCursor();
    assert.equal((await post(server, '/api/advance', { minutes: 4 }, { origin: 'https://example.invalid' })).status, 403);
    assert.equal((await post(server, '/api/reset', {}, { 'content-type': 'text/plain' })).status, 415);
    assert.equal((await post(server, '/api/advance', { minutes: 0.9 })).status, 400);
    assert.equal((await post(server, '/api/advance', { weather: 'unknown' })).status, 400);
    assert.equal((await post(server, '/api/policy', { modelMode: 'gateway', confirmedByUser: true })).status, 403);
    session.modelMode = 'gateway';
    const state = await (await fetch(server.url + '/api/state')).json() as StateResponse;
    const headers = { 'x-workbench-version': state.state.viewVersion };
    assert.equal((await post(server, '/api/advance', { minutes: 15, automatic: true }, headers)).status, 409);
    assert.equal((await post(server, '/api/dm', { to: 't', text: '演练', runtimeModel: { useGateway: true, confirmedByUser: true } })).status, 403);
    assert.equal(session.store.getCursor(), tick);
    assert.equal(session.chatLog.length, 0);
  }));
});
