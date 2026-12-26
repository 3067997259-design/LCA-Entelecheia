import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  advanceMessageDelivery,
  auditSliceOfLifeOntology,
  buildCharacterFeatureCode12,
  buildVisualConstraintsFromAnchor,
  collectExistingCharacterAnchors,
  computeFeatureCodeOverlap,
  connectPlaces,
  createMinimalLivingGenesis,
  createVaultModelGateway,
  createWindowsDpapiAdapter,
  DEFAULT_CAUSAL_WHITELIST,
  DEFAULT_SLICE_OF_LIFE_ONTOLOGY,
  detectCodeProseContradictions,
  Draft,
  ensurePlace,
  EntelecheiaProviderVault,
  EntelecheiaRuntime,
  executeAction,
  explainM2Validation,
  exportVisualSnapshotV2,
  getAmbientField,
  getCalendarAt,
  getPhysicsOperatorPolicy,
  isActorEligibleForReactiveInterrupt,
  isClicheCharacterCombination,
  location,
  looksLikeApiKey,
  ModelCallError,
  ModelGateway,
  PotentialCompiler,
  proposePromise,
  queryObservationsAt,
  agreePromise,
  registerProcess,
  resolveProcessSpecAt,
  runM2Decision,
  runM5GroundedSpeech,
  sampleOrthogonalLifeAnchor,
  saveDraftMessage,
  setConsequencePolicy,
  setPhysicsOperatorPolicy,
  setWeather,
  sliceForDecision,
  sliceForSpeech,
  SqliteWorldStore,
  startWorkbenchServer,
  stepAutonomousEcology,
  submitMessage,
  TAOZI_BASELINE_ANCHOR,
  tryAcquireReactiveInterruptSlot,
  upgradeProcessSpec,
  validateBlueprint,
  validateCharacterBandpass,
  validateCustomOperatorAst,
  World,
} from '../index.ts';
import type {
  CharacterIdentityAnchor,
  CompileInput,
  EntityState,
  PotentialBlueprint,
  ProcessSpec,
} from '../types.ts';

function makeTempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function safeRm(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignore Windows handle release delay
  }
}

test('Phase 0.1: minimal genesis splits clean baseline and active ecology discovers places, emerges P2 residents, and fossilizes preserving lent props', async () => {
  const world = createMinimalLivingGenesis({
    seed: 'phase01-eco-test',
    initialAt: 480,
    startSeason: 'spring',
  });

  // 1. Verify strictly pure minimal genesis (ONLY room/coast/swing + taozi, ZERO preset side characters/shops)
  const initialPlaces = world.tables
    .listGroup<EntityState>('cap:place')
    .map((p) => p.id)
    .sort();
  assert.deepEqual(initialPlaces, ['coast', 'room', 'swing']);

  const initialPersons = world.tables
    .listGroup<EntityState>('cap:person')
    .map((p) => p.id)
    .sort();
  assert.deepEqual(initialPersons, ['taozi']);
  assert.equal(world.tables.getRecord('e:linwan'), null);
  assert.equal(world.tables.getRecord('e:qingxi'), null);
  assert.equal(world.tables.getRecord('e:shopkeeper'), null);
  assert.equal(world.tables.getRecord('e:shop'), null);

  const frontiers = world.tables
    .listGroup<EntityState>('entities:all')
    .filter((e) => e.tags?.includes('frontier_anchor'));
  assert.equal(frontiers.length, 3);

  // 2. Move taozi to coast and call exploreFrontier 3 times to trigger discovery
  world.mutate('move-taozi-coast', (d) => {
    d.unlink('at', 'taozi', null);
    d.link('at', 'taozi', 'coast');
  });
  for (let i = 0; i < 3; i++) {
    world.mutate(`explore-${i}`, (d) => {
      const res = executeAction(d, 'taozi', 'exploreFrontier', {
        frontierId: 'frontier_north_seawall',
      });
      assert.equal(res.status, 'ok');
    });
  }
  assert.notEqual(world.tables.getRecord('ecology:pendingFrontier:frontier_north_seawall'), null);

  // 3. Step autonomous ecology -> discovers connected place (travelTicks >= 4) & emerges P2 resident + stool
  const compiler = new PotentialCompiler();
  const eco1 = await stepAutonomousEcology(world, compiler, { allowLlmCompile: false });
  assert.ok(eco1.discoveredPlaces.length >= 1, 'frontier discovery should spawn a connected place');
  assert.ok(eco1.emergedResidents.length >= 1, 'P0->P2 ecology should emerge a resident');

  const newPlaceId = eco1.discoveredPlaces[0];
  const routesFromCoast = world.tables
    .listGroup<{ to: string; travelTicks: number }>('routes:coast')
    .filter((r) => r.to === newPlaceId);
  assert.ok(routesFromCoast.length >= 1 && routesFromCoast[0].travelTicks >= 4);

  const emergedId = eco1.emergedResidents[0];
  const emergedEnt = world.tables.getRecord<EntityState>(`e:${emergedId}`);
  assert.ok(emergedEnt && emergedEnt.precision === 'P2' && emergedEnt.identityAnchor);

  // 4. Taozi borrows the emerged resident's personal gear prop, then advance 30 days so unrooted visitor errand finishes -> L2 fossilization
  const stool = world.tables
    .listGroup<EntityState>('entities:all')
    .find((e) => e.tags?.includes('resident_gear'));
  assert.ok(stool, 'emerged resident should have a portable gear prop');

  world.mutate('borrow-emerged-stool', (d) => {
    const resPlace = location(d, emergedId)!;
    d.unlink('at', 'taozi', null);
    d.link('at', 'taozi', resPlace);
    const b = executeAction(d, 'taozi', 'borrow', { itemId: stool.id });
    assert.equal(b.status, 'ok');
    const ans = executeAction(d, emergedId, 'answerBorrow', {
      itemId: stool.id,
      borrowerId: 'taozi',
      decision: 'approve',
    });
    assert.equal(ans.status, 'ok');
  });

  // Fast-forward 25 days (36,000 ticks) so 2-day metabolism drains enthusiasm 55 -> <= 10 and triggers L2 fossilization
  world.stepUntilDecision(world.now + 25 * 1440, { fastForwardQuietIntervals: true });
  const emergedAfter = world.tables.getRecord<EntityState>(`e:${emergedId}`);
  assert.ok(
    emergedAfter && (emergedAfter.lifecycle === 'retired' || emergedAfter.lifecycle === 'dormant'),
    `expected emerged resident to retire/fossilize, got ${emergedAfter?.lifecycle}`
  );
  // Lent stool and loan relation survive resident fossilization intact!
  const stoolAfter = world.tables.getRecord<EntityState>(`e:${stool.id}`);
  assert.equal(stoolAfter?.lifecycle, 'active');
  const loanEdges = world.tables.listGroup<{ from: string; to: string }>(`g:loan:${stool.id}:*`);
  assert.ok(loanEdges.length >= 1, 'loan obligation must survive resident fossilization');
});

test('Phase 0.2: modern slice-of-life ontology & 4-layer anti-homogeneity bandpass filter, M5 bannedPhrases, and VisualSnapshotV2 anchor without H08 leak', async () => {
  const compiler = new PotentialCompiler();
  const baseContext = {
    registeredQuantities: new World().quantityRegistry.list(),
    consequenceCeiling: 'L2' as const,
    causalWhitelist: [...DEFAULT_CAUSAL_WHITELIST],
    existingCharacters: [TAOZI_BASELINE_ANCHOR],
    ontology: DEFAULT_SLICE_OF_LIFE_ONTOLOGY,
  };

  // Layer 0A: Reject supernatural / isekai / cybernetic ontology
  const magicAudit = auditSliceOfLifeOntology('来自异世界的魔法少女挥动法杖施放治愈魔法', undefined);
  assert.equal(magicAudit.valid, false);
  assert.ok(magicAudit.violations.some((v) => v.includes('ontology-supernatural')));

  // Layer 0B: Reject ungrounded fantasy/period costume crossover
  const ungroundedAudit = auditSliceOfLifeOntology(
    '穿着中世纪骑士铠甲与宫廷礼服的神秘旅人突然降临在海堤',
    undefined
  );
  assert.equal(ungroundedAudit.valid, false);
  assert.ok(ungroundedAudit.violations.some((v) => v.includes('ontology-ungrounded-costume')));

  // Layer 0C: Explicitly PASS grounded university anime-club cosplay shoot
  const groundedCosplayAudit = auditSliceOfLifeOntology(
    '大学动漫社社员周末穿着自己缝制的布料三角帽与披风在海堤拍漫展外景，一边拍还担心待会儿下雨和周一早八赶不上',
    undefined
  );
  assert.equal(groundedCosplayAudit.valid, true, `expected grounded cosplay to pass, got ${groundedCosplayAudit.violations.join(',')}`);

  // Layer 1-3: Sample 6 orthogonal characters alongside Taozi -> all pairwise 12-slot overlaps <= 3 & soft_loose_long <= 25%
  const cast: CharacterIdentityAnchor[] = [TAOZI_BASELINE_ANCHOR];
  for (let i = 0; i < 6; i++) {
    const sampled = sampleOrthogonalLifeAnchor(cast, {
      seed: `cast-diversity-${i}`,
      placeId: i % 2 === 0 ? 'coast' : 'swing',
      season: 'spring',
    });
    const check = validateCharacterBandpass(sampled, cast, { description: sampled.livelihoodLabel });
    assert.equal(check.valid, true, `sampled #${i} failed bandpass: ${check.errors.join('; ')}`);
    for (const prev of cast) {
      const overlap = computeFeatureCodeOverlap(sampled.featureCode12, prev.featureCode12);
      assert.ok(
        overlap.overlapCount <= 3,
        `overlap ${overlap.overlapCount} > 3 between ${sampled.livelihoodId} and ${prev.livelihoodId}`
      );
    }
    cast.push(sampled);
  }
  const softLooseCount = cast.filter(
    (c) => c.visual.facialBoneAndFeatures.hairStyleCategory === 'soft_loose_long'
  ).length;
  assert.ok(softLooseCount / cast.length <= 0.25, `soft_loose_long ratio exceeded 25%: ${softLooseCount}/${cast.length}`);

  // Layer 2-3 Rejection: cliché combo & vague filler adjectives
  const clicheAnchor: CharacterIdentityAnchor = {
    ...TAOZI_BASELINE_ANCHOR,
    livelihoodId: 'cliche_girl',
    livelihoodLabel: '清秀温柔女生',
    personaFingerprint: {
      socialTemperature: 'absorbed_delayed',
      actionTempo: 'steady_unhurried',
      speechCadence: '轻声细语',
      bannedPhrases: ['清秀', '好看'],
    },
    visual: {
      ...TAOZI_BASELINE_ANCHOR.visual,
      facialBoneAndFeatures: {
        ...TAOZI_BASELINE_ANCHOR.visual.facialBoneAndFeatures,
        jawDescription: '清秀精致',
        hairStyleCategory: 'soft_loose_long',
      },
      layeredAttireAndValueBlock: {
        ...TAOZI_BASELINE_ANCHOR.visual.layeredAttireAndValueBlock,
        outerLayer: '米白针织开衫',
        midOrBaseLayer: '纯白衬衫',
        footwearAndLower: '百褶裙配小白鞋',
      },
    },
  };
  clicheAnchor.featureCode12 = buildCharacterFeatureCode12(clicheAnchor);
  assert.equal(isClicheCharacterCombination(clicheAnchor), true);
  const clicheValidation = validateCharacterBandpass(clicheAnchor, [TAOZI_BASELINE_ANCHOR], {
    description: '清秀好看精致的温柔女孩',
  });
  assert.equal(clicheValidation.valid, false);
  assert.ok(clicheValidation.errors.some((e) => e.includes('cliche-character-combination')));
  assert.ok(clicheValidation.errors.some((e) => e.includes('vague-filler')));

  // M5 Speech Guard: enforces personaFingerprint.bannedPhrases
  const world = createMinimalLivingGenesis({ seed: 'phase02-snap', initialAt: 500 });
  const sampledRes = sampleOrthogonalLifeAnchor(collectExistingCharacterAnchors(world.tables), {
    seed: 'm5-speaker-1',
    placeId: 'coast',
    season: 'spring',
  });
  sampledRes.personaFingerprint.bannedPhrases = ['作为AI', '顺其自然'];
  world.mutate('spawn-m5-speaker', (d) => {
    d.spawnEntity({
      id: 'speaker_a',
      label: sampledRes.livelihoodLabel,
      kind: sampledRes.livelihoodId,
      caps: ['person'],
      precision: 'P3',
      v: {},
      profile: { standingHeightCm: sampledRes.visual.somaticAndPose.standingHeightCm },
      identityAnchor: sampledRes,
    });
    d.link('at', 'speaker_a', 'coast');
    d.unlink('at', 'taozi', null);
    d.link('at', 'taozi', 'coast');
    // Private pouch held by speaker_a (H08 test!)
    d.spawnEntity({
      id: 'secret_pouch',
      label: '密封帆布袋',
      kind: 'pouch',
      caps: ['portable', 'pouch'],
      precision: 'P3',
      v: {},
    });
    d.spawnEntity({
      id: 'secret_diary',
      label: '绝密私藏账本XYZ',
      kind: 'note',
      caps: ['portable'],
      precision: 'P3',
      v: { privateTo: 'speaker_a', secretNote: '绝密私藏账本XYZ' },
    });
    d.link('held', 'secret_pouch', 'speaker_a');
    d.link('inside', 'secret_diary', 'secret_pouch');
    d.link('owner', 'secret_diary', 'speaker_a');
  });

  const speechSlice = sliceForSpeech(world.tables, 'speaker_a', ['taozi'], 'say', world.now);
  assert.ok(speechSlice.speakerPersona?.bannedPhrases.includes('顺其自然'));

  const badDelegateGw = new ModelGateway(
    { mode: 'delegate', model: 'mock-m5' },
    {
      delegate: async () => ({
        text: '顺其自然吧，海风吹着挺舒服。',
        citations: [],
      }),
    }
  );
  const m5Out = await runM5GroundedSpeech(
    { speechSlice, promptOrQuestion: '今天风挺大呀' },
    badDelegateGw,
    { fallbackToOffline: true }
  );
  assert.ok(
    !m5Out.output.text.includes('顺其自然'),
    `M5 guard must block banned phrase from surviving in text, got: ${m5Out.output.text}`
  );
  assert.equal(m5Out.receipt.fallbackUsed, true);

  // VisualSnapshotV2 exports visualIdentityAnchor + shot.must_constraints with ZERO H08 leak
  const snapV2 = exportVisualSnapshotV2(world.tables, {
    scope: { world: 'phase02', branch: 'main', epoch: 1 },
    at: world.now,
    placeId: 'coast',
    viewMode: 'first_person',
    observer: 'taozi',
  });
  const speakerInSnap = snapV2.entities.find((e) => e.id === 'speaker_a');
  assert.ok(speakerInSnap?.visualIdentityAnchor, 'VisualSnapshotV2 must carry visualIdentityAnchor');
  assert.ok((snapV2.shot.must_constraints?.length ?? 0) >= 2, 'shot.must_constraints must be populated');
  const rawSnapJson = JSON.stringify(snapV2);
  assert.ok(!rawSnapJson.includes('绝密私藏账本XYZ'), 'H08 private pouch item must never leak');
  void compiler;
  void baseContext;
});

test('Phase 0.2: VisualSnapshotV2 keeps all hard attire constraints within Atelier wire limits', () => {
  const anchor = structuredClone(TAOZI_BASELINE_ANCHOR);
  const short = buildVisualConstraintsFromAnchor('长衣角色', anchor.visual);
  assert.equal(short.must.filter((line) => line.includes('衣着廓形与明度块')).length, 1);

  const outfit = anchor.visual.layeredAttireAndValueBlock;
  outfit.outerLayer = '外层边缘的缝线'.repeat(12) + '外末';
  outfit.midOrBaseLayer = '内侧织物的褶皱'.repeat(12) + '内末';
  outfit.footwearAndLower = '裤脚和鞋履的轮廓'.repeat(11) + '鞋末';
  outfit.weatheredMarks = ['旧化斑点和磨痕'.repeat(3) + '旧末', '肩部磨白'];
  outfit.luminanceDescription = '强光下暗部保持边缘'.repeat(4) + '光末';
  const world = createMinimalLivingGenesis({ seed: 'phase02-wire-budget', initialAt: 500 });
  const params = {
    scope: { world: 'phase02', branch: 'main', epoch: 1 },
    at: world.now,
    placeId: 'coast',
    viewMode: 'first_person' as const,
    observer: 'taozi',
  };
  function addCast(from: number, to: number) {
    world.mutate('spawn-wire-cast', (draft) => {
      draft.unlink('at', 'taozi', null);
      draft.link('at', 'taozi', 'coast');
      for (let i = from; i < to; i += 1) {
        draft.spawnEntity({
          id: `wire_actor_${i}`,
          label: `长衣角色${i}`,
          kind: 'person',
          caps: ['person'],
          precision: 'P3',
          v: {},
          identityAnchor: anchor,
        });
        draft.link('at', `wire_actor_${i}`, 'coast');
      }
    });
  }
  addCast(0, 1);
  const snapshot = exportVisualSnapshotV2(world.tables, params);
  const constraints = snapshot.shot.must_constraints ?? [];
  assert.ok(constraints.length > 0 && constraints.length <= 32);
  assert.ok(constraints.every((line) => Array.from(line).length <= 320));
  const attire = constraints.filter((line) => line.startsWith('长衣角色0衣着廓形与明度块：'));
  assert.ok(attire.length > 1);
  for (const value of [
    outfit.outerLayer, outfit.midOrBaseLayer, outfit.footwearAndLower,
    ...outfit.weatheredMarks, outfit.luminanceDescription,
  ]) {
    assert.ok(attire.some((line) => line.includes(value)), `missing complete clause: ${value}`);
  }
  const tooLong = structuredClone(anchor.visual);
  tooLong.layeredAttireAndValueBlock.outerLayer = '布'.repeat(321);
  assert.throws(() => buildVisualConstraintsFromAnchor('长衣角色', tooLong), /超过 320 字/);

  addCast(1, 7);
  assert.throws(() => exportVisualSnapshotV2(world.tables, params), /超过 32 条/);
});

test('Phase 0.3: salience>=2 reactive_interrupt triggers on sudden weather, process observation, promise_due, and message delivery with cooldown/dedupe and non-stalling', () => {
  const world = new World({ seed: 'phase03-interrupts', initialAt: 600 });

  world.mutate('setup-p03', (d) => {
    ensurePlace(d, {
      id: 'coast',
      label: '海堤',
      kind: 'outdoor',
      caps: ['place', 'anchor', 'surface'],
      traits: { outdoor: true },
    });
    ensurePlace(d, {
      id: 'room',
      label: '房间',
      kind: 'room',
      caps: ['place', 'anchor', 'surface', 'shelter'],
      traits: { outdoor: false, indoor: true },
    });
    connectPlaces(d, { from: 'coast', to: 'room', travelTicks: 10, bidirectional: true });

    // Eligible outdoor P2 actor
    d.spawnEntity({
      id: 'actor_out',
      label: '海堤摄影生',
      kind: 'resident',
      caps: ['person'],
      precision: 'P2',
      v: { warmth: 18 },
    });
    d.link('at', 'actor_out', 'coast');

    // Excluded indoor P2 actor
    d.spawnEntity({
      id: 'actor_in',
      label: '室内整理员',
      kind: 'resident',
      caps: ['person'],
      precision: 'P2',
      v: {},
    });
    d.link('at', 'actor_in', 'room');

    // Excluded dshManaged actor outdoors
    d.spawnEntity({
      id: 'taozi',
      label: '桃子',
      kind: 'resident',
      caps: ['person'],
      precision: 'P3',
      v: { dshManaged: true },
    });
    d.link('at', 'taozi', 'coast');

    // Excluded occupied actor outdoors
    d.spawnEntity({
      id: 'actor_busy',
      label: '专注绘图员',
      kind: 'resident',
      caps: ['person'],
      precision: 'P2',
      v: {},
    });
    d.link('at', 'actor_busy', 'coast');

    // Excluded enroute actor
    d.spawnEntity({
      id: 'actor_walk',
      label: '赶路同学',
      kind: 'resident',
      caps: ['person'],
      precision: 'P2',
      v: { enrouteTo: 'room' },
    });
    d.link('at', 'actor_walk', 'coast');
  });

  world.setOccupation('actor_busy', {
    kind: 'pomodoro_focus',
    since: 600,
    lockAutonomousMove: true,
  });

  // 1. Sudden rain triggers reactive_interrupt ONLY for outdoor eligible P2 actor_out
  world.mutate('sudden-rain', (d) => {
    setWeather(d, { weather: 'rain', temperatureC: 10 });
  });
  const stepRain = world.stepUntilDecision(605);
  assert.equal(stepRain.pendingWindows.length, 1);
  assert.equal(stepRain.pendingWindows[0].kind, 'reactive_interrupt');
  assert.equal(stepRain.pendingWindows[0].actorId, 'actor_out');
  assert.equal(stepRain.pendingWindows[0].interruptTrigger?.source, 'weather');

  // Unanswered window must NOT stall next stepUntilDecision call!
  const stepNoStall = world.stepUntilDecision(615);
  assert.equal(stepNoStall.cursor, 615);

  // 2. Delivered/read DM triggers reactive_interrupt for recipient
  world.mutate('send-dm-interrupt', (d) => {
    const draftMsg = saveDraftMessage(d, {
      id: 'msg_int_1',
      book: 'b1',
      branch: 'main',
      channel: 'dm',
      from: 'actor_in',
      to: 'actor_out',
      body: '海堤风浪大，快回檐下避雨',
    });
    submitMessage(d, draftMsg.id);
    advanceMessageDelivery(d, draftMsg.id, 'sent');
    advanceMessageDelivery(d, draftMsg.id, 'delivered');
  });
  const stepMsg = world.stepUntilDecision(620);
  assert.ok(
    stepMsg.pendingWindows.some(
      (w) =>
        w.kind === 'reactive_interrupt' &&
        w.actorId === 'actor_out' &&
        w.interruptTrigger?.source === 'message'
    ),
    'delivered DM should open reactive_interrupt window'
  );

  // 3. Process salience>=2 observation & promise_due open reactive_interrupt immediately
  world.mutate('promise-and-proc', (d) => {
    const p = proposePromise(d, {
      id: 'prom_int_1',
      proposer: 'actor_in',
      counterparty: 'actor_out',
      content: '六点半在海堤石阶碰头',
      dueAt: 640,
      sourceRef: 'src:prom_int_1',
    });
    agreePromise(d, p.id, 'actor_out');
  });
  const stepProm = world.stepUntilDecision(645);
  assert.ok(
    stepProm.pendingWindows.some(
      (w) =>
        w.kind === 'reactive_interrupt' &&
        w.interruptTrigger?.source === 'promise'
    ),
    'promise_due should open reactive_interrupt window'
  );

  // 4. Cooldown / Dedupe (30 ticks), Burst Cap (3/10 ticks), Ping-Pong Cap (2/15 ticks), Eligibility checks
  // Advance past tick 640's 10-tick burst window so actor_in starts with a clean rate-limit window
  world.stepUntilDecision(670);
  world.mutate('verify-rate-limits', (d) => {
    assert.equal(isActorEligibleForReactiveInterrupt(d, 'taozi'), false);
    assert.equal(isActorEligibleForReactiveInterrupt(d, 'actor_busy'), false);
    assert.equal(isActorEligibleForReactiveInterrupt(d, 'actor_walk'), false);
    assert.equal(isActorEligibleForReactiveInterrupt(d, 'actor_in'), true);

    const first = tryAcquireReactiveInterruptSlot(d, 'actor_in', {
      dedupeKey: 'weather:rain',
      fromActorId: 'actor_out',
    });
    assert.equal(first.allowed, true);

    // Same dedupe key within 30 ticks -> blocked!
    const dup = tryAcquireReactiveInterruptSlot(d, 'actor_in', {
      dedupeKey: 'weather:rain',
    });
    assert.equal(dup.allowed, false);
    assert.equal(dup.reason, 'dedupe-active');

    // Ping-pong cap (2 per 15 ticks with same counterparty)
    const pair2 = tryAcquireReactiveInterruptSlot(d, 'actor_in', {
      dedupeKey: 'msg:2',
      fromActorId: 'actor_out',
    });
    assert.equal(pair2.allowed, true);
    const pair3 = tryAcquireReactiveInterruptSlot(d, 'actor_in', {
      dedupeKey: 'msg:3',
      fromActorId: 'actor_out',
    });
    assert.equal(pair3.allowed, false);
    assert.equal(pair3.reason, 'ping-pong-throttled');

    // Burst cap (3 per 10 ticks across all triggers)
    const burst3 = tryAcquireReactiveInterruptSlot(d, 'actor_in', { dedupeKey: 'obs:3' });
    assert.equal(burst3.allowed, true);
    const burst4 = tryAcquireReactiveInterruptSlot(d, 'actor_in', { dedupeKey: 'obs:4' });
    assert.equal(burst4.allowed, false);
    assert.equal(burst4.reason, 'burst-throttled');
  });

  // 5. Issue #3: Alternating A -> B -> A ping-pong shares ONE unordered-pair bucket (max 2 per 15 ticks)
  world.stepUntilDecision(700);
  world.mutate('verify-pair-pingpong-shared-1', (d) => {
    const ab1 = tryAcquireReactiveInterruptSlot(d, 'actor_out', {
      dedupeKey: 'pp:ab:1',
      fromActorId: 'actor_in',
    });
    assert.equal(ab1.allowed, true);
  });
  world.stepUntilDecision(702);
  world.mutate('verify-pair-pingpong-shared-2', (d) => {
    const ba2 = tryAcquireReactiveInterruptSlot(d, 'actor_in', {
      dedupeKey: 'pp:ba:2',
      fromActorId: 'actor_out',
    });
    assert.equal(ba2.allowed, true);
  });
  world.stepUntilDecision(704);
  world.mutate('verify-pair-pingpong-shared-3', (d) => {
    // 3rd alternating trigger for pair (actor_in <-> actor_out) within 15 ticks must be blocked!
    const ab3 = tryAcquireReactiveInterruptSlot(d, 'actor_out', {
      dedupeKey: 'pp:ab:3',
      fromActorId: 'actor_in',
    });
    assert.equal(ab3.allowed, false);
    assert.equal(ab3.reason, 'ping-pong-throttled');

    // Unrelated third actor -> actor_out is still allowed (recipient burst cap is independent)
    const cb = tryAcquireReactiveInterruptSlot(d, 'actor_out', {
      dedupeKey: 'pp:cb:1',
      fromActorId: 'actor_third',
    });
    assert.equal(cb.allowed, true);
  });
  world.stepUntilDecision(716);
  world.mutate('verify-pair-pingpong-window-expired', (d) => {
    const abAfterWindow = tryAcquireReactiveInterruptSlot(d, 'actor_out', {
      dedupeKey: 'pp:ab:after',
      fromActorId: 'actor_in',
    });
    assert.equal(abAfterWindow.allowed, true);
  });
});

test('Phase 0.4A: Tier-1 extended physics operators (coupled_exchange, spatial_diffusion, wave_cycle, versioned upgrade) and Tier-2 custom_ast sandbox + SQLite WAL replay', () => {
  const dir = makeTempDir('entelecheia-p04-phys-');
  try {
    const dbPath = join(dir, 'phys.sqlite');
    const store1 = SqliteWorldStore.open(dbPath, {
      scope: { world: 'phys-test', branch: 'main', epoch: 1, rulesVersion: '2.0.0', policyVersion: 1 },
      initialAt: 0,
    });
    const world = new World({ store: store1, seed: 'p04-phys', initialAt: 0 });

    world.mutate('init-phys', (d) => {
      ensurePlace(d, {
        id: 'p_north',
        label: '北坡',
        kind: 'place',
        caps: ['place', 'anchor', 'surface'],
        traits: { water: 100, warmth: 10 },
      });
      ensurePlace(d, {
        id: 'p_south',
        label: '南坡',
        kind: 'place',
        caps: ['place', 'anchor', 'surface'],
        traits: { water: 20, warmth: 10 },
      });
      connectPlaces(d, { from: 'p_north', to: 'p_south', travelTicks: 4, bidirectional: true });

      d.spawnEntity({
        id: 'kettle',
        label: '铜壶',
        kind: 'vessel',
        caps: ['portable', 'liquid'],
        precision: 'P2',
        v: { water: 80, warmth: 40, mass: 2, area: 1 },
        limits: { water: 100, warmth: 100 },
      });
      d.spawnEntity({
        id: 'cup',
        label: '陶杯',
        kind: 'vessel',
        caps: ['portable', 'liquid', 'surface'],
        precision: 'P2',
        v: { water: 20, warmth: 20, seat: 'flat', area: 2, limit: 10 },
        limits: { water: 100, warmth: 100, load: 10 },
      });
      d.link('at', 'kettle', 'p_north');
      d.link('at', 'cup', 'p_north');
      d.link('path', 'kettle', 'cup');

      // Tier 1A: spatial_diffusion (conserved water between adjacent places)
      registerProcess(
        d,
        {
          id: 'diff_water',
          kind: 'spatial_diffusion',
          subjectId: 'p_north',
          quantity: 'water',
          diffusionRate: 0.25,
          intervalTicks: 5,
        },
        ['p_north']
      );

      // Tier 1B: coupled_exchange (conserved transfer kettle <-> cup)
      registerProcess(
        d,
        {
          id: 'couple_water',
          kind: 'coupled_exchange',
          subjectId: 'kettle',
          quantity: 'water',
          viaRelation: 'path',
          couplingMode: 'conserved_transfer',
          exchangeRatio: 0.25,
          ratePerStep: 10,
          intervalTicks: 5,
        },
        ['kettle']
      );

      // Tier 1C: wave_cycle (non-conserved warmth diurnal cycle, version 1)
      registerProcess(
        d,
        {
          id: 'wave_warmth',
          kind: 'wave_cycle',
          subjectId: 'p_south',
          quantity: 'warmth',
          periodTicks: 40,
          amplitude: 6,
          baseline: 15,
          phaseTicks: 0,
          intervalTicks: 10,
          version: 1,
          effectiveAt: 0,
        },
        ['p_south']
      );

      // Tier 2: custom_ast (default OFF -> must NOT execute until enabled!)
      registerProcess(
        d,
        {
          id: 'ast_warm_boost',
          kind: 'custom_ast',
          subjectId: 'cup',
          intervalTicks: 5,
          customAst: {
            astVersion: 1,
            maxSteps: 64,
            bindings: [
              {
                name: 'step',
                expr: {
                  op: 'clamp',
                  value: { op: 'const', value: 3 },
                  min: { op: 'const', value: 0 },
                  max: { op: 'const', value: 5 },
                },
              },
            ],
            effects: [
              {
                kind: 'set_delta',
                quantity: 'warmth',
                delta: { op: 'var', name: 'step' },
              },
            ],
          },
        },
        ['cup']
      );
    });

    // Advance 10 ticks: Tier-1 runs & conserves totals; Tier-2 custom_ast is BLOCKED because policy is OFF!
    assert.equal(getPhysicsOperatorPolicy(world.tables).allowCustomPhysicsAst, false);
    world.stepUntilDecision(10, { fastForwardQuietIntervals: true });

    const pn10 = world.tables.getRecord<EntityState>('e:p_north')!;
    const ps10 = world.tables.getRecord<EntityState>('e:p_south')!;
    assert.ok(Math.abs((pn10.v.water as number) + (ps10.v.water as number) - 120) < 1e-5, 'spatial_diffusion must conserve total water');
    assert.ok((ps10.v.water as number) > 20, 'spatial_diffusion should transfer water to south');

    const k10 = world.tables.getRecord<EntityState>('e:kettle')!;
    const c10 = world.tables.getRecord<EntityState>('e:cup')!;
    assert.ok(Math.abs((k10.v.water as number) + (c10.v.water as number) - 100) < 1e-5, 'coupled_exchange must conserve total water');
    assert.ok((c10.v.water as number) > 20);

    // Wave cycle at t=10 (quarter period of 40 -> sin(pi/2) = 1 -> 15 + 6 = 21)
    assert.equal(ps10.v.warmth, 21);
    // custom_ast did NOT mutate cup warmth while default OFF
    assert.equal(c10.v.warmth, 20);

    // Versioned upgrade: wave_warmth v1 -> v2 at effectiveAt=20; historical t=10 still resolves v1!
    world.mutate('upgrade-wave-v2', (d) => {
      const v2 = upgradeProcessSpec(d, 'wave_warmth', {
        kind: 'wave_cycle',
        subjectId: 'p_south',
        quantity: 'warmth',
        periodTicks: 40,
        amplitude: 12,
        baseline: 20,
        phaseTicks: 0,
        intervalTicks: 10,
        effectiveAt: 20,
      });
      assert.equal(v2.version, 2);
      assert.equal(resolveProcessSpecAt(d, 'wave_warmth', 10)?.version, 1);
      assert.equal(resolveProcessSpecAt(d, 'wave_warmth', 20)?.version, 2);
    });

    // Enable Tier-2 custom_ast -> now cup warmth increments cleanly on ticks 15 & 20
    world.mutate('enable-custom-ast', (d) => {
      setPhysicsOperatorPolicy(d, { allowCustomPhysicsAst: true });
    });
    world.stepUntilDecision(20, { fastForwardQuietIntervals: true });
    const c20 = world.tables.getRecord<EntityState>('e:cup')!;
    assert.ok((c20.v.warmth as number) > 20, `expected custom_ast to raise cup warmth, got ${String(c20.v.warmth)}`);

    // Static AST security validation: rejects conserved set_delta & depth overflow & disabled blueprint
    const qMap = new Map(world.quantityRegistry.list().map((q) => [q.name, q]));
    const badConservedAst = validateCustomOperatorAst(
      {
        astVersion: 1,
        effects: [{ kind: 'set_delta', quantity: 'water', delta: { op: 'const', value: 10 } }],
      },
      qMap
    );
    assert.equal(badConservedAst.valid, false);
    assert.ok(badConservedAst.errors.some((e) => e.includes('conservation-violation')));

    const bpWithAst: PotentialBlueprint = {
      blueprintId: 'bp_ast_test',
      sourceDescription: '测试算子',
      entities: [{ localKey: 'x', label: '茶杯', kind: 'cup', caps: ['portable'], v: { warmth: 15 }, limits: { warmth: 100 } }],
      relations: [],
      processes: [
        {
          id: 'p_ast_x',
          kind: 'custom_ast',
          subjectId: 'x',
          customAst: {
            astVersion: 1,
            effects: [{ kind: 'set_delta', quantity: 'warmth', delta: { op: 'const', value: 1 } }],
          },
        } as ProcessSpec,
      ],
      newAffordances: [],
      gaps: [],
      compilerMode: 'template',
    };
    const vOff = validateBlueprint(bpWithAst, {
      registeredQuantities: world.quantityRegistry.list(),
      consequenceCeiling: 'L2',
      causalWhitelist: [...DEFAULT_CAUSAL_WHITELIST],
      allowCustomPhysicsAst: false,
    });
    assert.equal(vOff.valid, false);
    assert.ok(vOff.errors.some((e) => e.includes('custom-physics-ast-disabled')));

    const vOn = validateBlueprint(bpWithAst, {
      registeredQuantities: world.quantityRegistry.list(),
      consequenceCeiling: 'L2',
      causalWhitelist: [...DEFAULT_CAUSAL_WHITELIST],
      allowCustomPhysicsAst: true,
    });
    assert.equal(vOn.valid, true);

    // Deterministic SQLite WAL close & reopen replay
    const seqFinal = world.seq;
    const cupWarmthFinal = c20.v.warmth;
    store1.close();

    const store2 = SqliteWorldStore.open(dbPath);
    const replayed = new World({ store: store2 });
    assert.equal(replayed.seq, seqFinal);
    assert.equal(replayed.tables.getRecord<EntityState>('e:cup')?.v.warmth, cupWarmthFinal);
    assert.equal(getPhysicsOperatorPolicy(replayed.tables).allowCustomPhysicsAst, true);
    store2.close();
  } finally {
    safeRm(dir);
  }
});

test('Phase 0.4B: real Windows DPAPI 3-slot vault round-trip, binding tamper check, ModelGateway 3-slot/maxParallel/paused, and Workbench endpoints', async () => {
  const dir = makeTempDir('entelecheia-p04-dpapi-');
  // Local zero-cost loopback mock provider to test 3-slot routing, syncModels, maxParallel, and paused!
  const hitModels: string[] = [];
  let inFlightNow = 0;
  let maxObservedInFlight = 0;
  const mockLlmServer = createServer(async (req, res) => {
    const url = req.url ?? '/';
    if (req.method === 'GET' && url.endsWith('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          data: [{ id: 'model-compile-pro' }, { id: 'model-mind-fast' }, { id: 'model-narr-lite' }],
        })
      );
      return;
    }
    inFlightNow += 1;
    maxObservedInFlight = Math.max(maxObservedInFlight, inFlightNow);
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c as Uint8Array));
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { model?: string };
    hitModels.push(String(parsed.model ?? 'unknown'));
    await new Promise((r) => setTimeout(r, 40));
    inFlightNow -= 1;

    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        id: 'cmpl_mock_1',
        choices: [
          {
            finish_reason: 'stop',
            message: { content: JSON.stringify({ ok: true, routedModel: parsed.model }) },
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      })
    );
  });

  await new Promise<void>((resolve) => mockLlmServer.listen(0, '127.0.0.1', () => resolve()));
  const mockAddr = mockLlmServer.address();
  const mockPort = typeof mockAddr === 'object' && mockAddr ? mockAddr.port : 0;
  const mockBaseUrl = `http://127.0.0.1:${mockPort}/v1`;

  let wb: Awaited<ReturnType<typeof startWorkbenchServer>> | null = null;
  try {
    // 1. Real Windows CurrentUser DPAPI round-trip
    const secretKey = 'sk-real-dpapi-roundtrip-secret-987654321';
    assert.equal(looksLikeApiKey(secretKey), true);
    assert.equal(looksLikeApiKey('DeepSeek 官方网关'), false);

    const vault = new EntelecheiaProviderVault({
      vaultDir: join(dir, 'vault'),
      dpapiAdapter: createWindowsDpapiAdapter(),
    });

    // Reject accidental key pasted into public name field
    assert.throws(
      () =>
        vault.upsertConnection({
          name: secretKey,
          protocol: 'chat-completion',
          baseUrl: mockBaseUrl,
        }),
      /SECRET_IN_PUBLIC_FIELD/
    );

    const v1 = vault.upsertConnection({
      id: 'local_mock',
      name: '本地模拟三槽端点',
      protocol: 'chat-completion',
      baseUrl: mockBaseUrl,
      localEndpoint: true,
      apiKey: secretKey,
      defaultModel: 'model-mind-fast',
    });
    assert.equal(v1.storageBackend, 'windows-dpapi');
    assert.equal(v1.connections.length, 1);
    assert.equal(v1.connections[0].hasSavedKey, true);

    // Verify plaintext secret NEVER appears in providers.json OR raw .dpapi bytes
    const rawProvidersJson = readFileSync(join(dir, 'vault', 'providers.json'), 'utf8');
    const rawDpapiBytes = readFileSync(join(dir, 'vault', 'key_local_mock.dpapi'));
    assert.ok(!rawProvidersJson.includes(secretKey), 'providers.json must never store plaintext key');
    assert.ok(!rawDpapiBytes.toString('utf8').includes(secretKey), '.dpapi blob must be encrypted');

    // Sync models via local loopback server
    const synced = await vault.syncModels('local_mock');
    assert.deepEqual(synced.models, ['model-compile-pro', 'model-mind-fast', 'model-narr-lite']);

    // Configure 3 distinct models across 3 slots + maxParallel = 1
    vault.updateRouting({
      slots: {
        compileSlot: { connectionId: 'local_mock', model: 'model-compile-pro' },
        mindSlot: { connectionId: 'local_mock', model: 'model-mind-fast' },
        narrationSlot: { connectionId: 'local_mock', model: 'model-narr-lite' },
      },
      safetyValve: {
        mode: 'live',
        paused: false,
        maxRequests: 10,
        maxTotalTokens: 1000,
        maxParallel: 1,
        confirmedByUser: true,
      },
      allowCustomPhysicsAst: false,
    });

    // Reopen vault from disk -> DPAPI decrypts cleanly and binds strictly
    const reopenedVault = new EntelecheiaProviderVault({
      vaultDir: join(dir, 'vault'),
      dpapiAdapter: createWindowsDpapiAdapter(),
    });
    assert.equal(reopenedVault.resolveTaskEndpoint('COMPILE')?.config.apiKey, secretKey);
    assert.equal(reopenedVault.resolveTaskEndpoint('COMPILE')?.config.model, 'model-compile-pro');
    assert.equal(reopenedVault.resolveTaskEndpoint('M2')?.config.model, 'model-mind-fast');
    assert.equal(reopenedVault.resolveTaskEndpoint('M6')?.config.model, 'model-narr-lite');

    // Verify ModelGateway 3-slot routing + maxParallel=1 concurrency serialization + per-slot usage
    const gw = createVaultModelGateway(reopenedVault);
    const [rCompile, rMind, rNarr] = await Promise.all([
      gw.callJson<{ routedModel: string }>({ task: 'COMPILE', systemPrompt: 's', userPayload: { a: 1 } }),
      gw.callJson<{ routedModel: string }>({ task: 'M2', systemPrompt: 's', userPayload: { a: 2 } }),
      gw.callJson<{ routedModel: string }>({ task: 'M6', systemPrompt: 's', userPayload: { a: 3 } }),
    ]);
    assert.equal(rCompile.data.routedModel, 'model-compile-pro');
    assert.equal(rMind.data.routedModel, 'model-mind-fast');
    assert.equal(rNarr.data.routedModel, 'model-narr-lite');
    assert.equal(maxObservedInFlight, 1, `maxParallel=1 must serialize concurrent calls, observed ${maxObservedInFlight}`);

    const slotUsage = gw.getPerSlotUsage();
    assert.equal(slotUsage.compile.requests, 1);
    assert.equal(slotUsage.mind.requests, 1);
    assert.equal(slotUsage.narration.requests, 1);

    // Paused circuit breaker blocks immediately
    reopenedVault.updateRouting({ safetyValve: { paused: true } });
    await assert.rejects(
      () => gw.callJson({ task: 'M5', systemPrompt: 's', userPayload: {} }),
      (err: unknown) => err instanceof ModelCallError && err.code === 'paused'
    );
    reopenedVault.updateRouting({ safetyValve: { paused: false } });

    // Tamper binding check: mutating baseUrl in providers.json without re-encrypting rejects decryption!
    const tamperedDir = join(dir, 'vault_tamper');
    const tamperVault = new EntelecheiaProviderVault({
      vaultDir: tamperedDir,
      dpapiAdapter: createWindowsDpapiAdapter(),
    });
    tamperVault.upsertConnection({
      id: 'c_tamper',
      name: 'Tamper Check',
      protocol: 'chat-completion',
      baseUrl: mockBaseUrl,
      localEndpoint: true,
      apiKey: secretKey,
      defaultModel: 'm1',
    });
    tamperVault.updateRouting({
      slots: { mindSlot: { connectionId: 'c_tamper', model: 'm1' } },
      safetyValve: { mode: 'live' },
    });
    const cfgPath = join(tamperedDir, 'providers.json');
    const tamperedCfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
    tamperedCfg.connections[0].baseUrl = 'https://evil.example.com/v1';
    writeFileSync(cfgPath, JSON.stringify(tamperedCfg, null, 2), 'utf8');
    const reloadedTamper = new EntelecheiaProviderVault({
      vaultDir: tamperedDir,
      dpapiAdapter: createWindowsDpapiAdapter(),
    });
    assert.throws(() => reloadedTamper.resolveTaskEndpoint('M2'), /DPAPI_BINDING_MISMATCH/);

    // Forget wipes .dpapi file and clears slot refs
    reopenedVault.forgetConnection('local_mock');
    assert.equal(existsSync(join(dir, 'vault', 'key_local_mock.dpapi')), false);
    assert.equal(reopenedVault.getPublicView().slots.compileSlot.connectionId, null);

    // 2. Workbench HTTP endpoints (/api/providers, /api/routing, /api/reset cartridge='minimal')
    wb = await startWorkbenchServer({ port: 0, vaultDir: join(dir, 'wb_vault') });

    const pPost = await fetch(`${wb.url}/api/providers`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        action: 'upsert',
        id: 'wb_conn',
        name: '工作台测试连接',
        protocol: 'chat-completion',
        baseUrl: mockBaseUrl,
        localEndpoint: true,
        apiKey: secretKey,
        defaultModel: 'model-mind-fast',
      }),
    });
    assert.equal(pPost.status, 200);
    const pText = await pPost.text();
    assert.ok(!pText.includes(secretKey), '/api/providers must never echo API key');

    const rPost = await fetch(`${wb.url}/api/routing`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        slots: {
          compileSlot: { connectionId: 'wb_conn', model: 'model-compile-pro' },
        },
        safetyValve: { maxRequests: 12, maxParallel: 1, mode: 'offline' },
        allowCustomPhysicsAst: true,
      }),
    });
    assert.equal(rPost.status, 200);
    const rJson = (await rPost.json()) as {
      ok: boolean;
      vault: { allowCustomPhysicsAst: boolean; safetyValve: { maxRequests: number } };
    };
    assert.equal(rJson.ok, true);
    assert.equal(rJson.vault.allowCustomPhysicsAst, true);
    assert.equal(rJson.vault.safetyValve.maxRequests, 12);
    assert.equal(getPhysicsOperatorPolicy(wb.getSession().tables).allowCustomPhysicsAst, true);

    // Reset workbench into minimal cartridge
    const resetRes = await fetch(`${wb.url}/api/reset`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cartridge: 'minimal' }),
    });
    assert.equal(resetRes.status, 200);
    const resetJson = (await resetRes.json()) as {
      ok: boolean;
      state: { cartridge: string; places: Array<{ id: string }> };
    };
    assert.equal(resetJson.state.cartridge, 'minimal');
    assert.deepEqual(
      resetJson.state.places.map((p) => p.id).sort(),
      ['coast', 'room', 'swing']
    );
  } finally {
    if (wb) await wb.close();
    await new Promise<void>((resolve) => mockLlmServer.close(() => resolve()));
    safeRm(dir);
  }
});

test('Phase 0.1+Runtime: EntelecheiaRuntime.advanceWithAgents steps minimal ecology across multi-day heartbeat without manual hooks', async () => {
  const world = createMinimalLivingGenesis({
    seed: 'runtime-eco-loop',
    initialAt: 480,
    startSeason: 'spring',
  });
  const runtime = new EntelecheiaRuntime({
    tables: world.tables,
    store: world.store,
    seed: world.seed,
  });

  // Trigger one frontier by footfall and advance 12 hours -> advanceWithAgents runs ecology heartbeat automatically
  runtime.world.mutate('nudge-frontier', (d) => {
    d.alter('frontier_old_lane', { discoveryFootfall: 3 });
  });
  await runtime.advanceWithAgents(480 + 720, { fastForwardQuietIntervals: true });

  const placesAfter = runtime.world.tables
    .listGroup<EntityState>('cap:place')
    .filter((p) => p.lifecycle === 'active')
    .map((p) => p.id);
  assert.ok(placesAfter.length >= 4, `expected frontier discovery via advanceWithAgents, places=${placesAfter.join(',')}`);

  const personsAfter = runtime.world.tables
    .listGroup<EntityState>('cap:person')
    .filter((p) => p.lifecycle === 'active')
    .map((p) => p.id);
  assert.ok(personsAfter.length >= 2, `expected P2 resident emergence via advanceWithAgents, persons=${personsAfter.join(',')}`);

  const compileInput: CompileInput = runtime.buildCompileInput('coast', '海堤新长椅');
  assert.equal(compileInput.allowCustomPhysicsAst, false);
  assert.equal(compileInput.ontology?.setting, 'modern_coastal_university_town');
  assert.ok((compileInput.existingCharacters?.length ?? 0) >= 2);
  void getAmbientField;
  void getCalendarAt;
  void setConsequencePolicy;
});

test('Stage 1 Prep: 7-resident cast bandpass overlap<=3, conserved counter validation, and ecology pacing/no-fallback guards', async () => {
  // 1. TAOZI_BASELINE_ANCHOR + 7 emerged orthogonal residents -> all pairwise overlaps <= 3 & soft_loose_long <= 25%
  const cast: CharacterIdentityAnchor[] = [TAOZI_BASELINE_ANCHOR];
  for (let i = 0; i < 7; i++) {
    const sampled = sampleOrthogonalLifeAnchor(cast, {
      seed: `stage1-7cast-${i}`,
      placeId: i % 2 === 0 ? 'coast' : 'swing',
      season: (['spring', 'summer', 'autumn', 'winter'] as const)[i % 4],
    });
    const check = validateCharacterBandpass(sampled, cast, { description: sampled.livelihoodLabel });
    assert.equal(check.valid, true, `7-cast resident #${i} failed bandpass: ${check.errors.join('; ')}`);
    assert.deepEqual(
      detectCodeProseContradictions(sampled),
      [],
      `7-cast resident #${i} must have zero enum-vs-prose contradictions`
    );
    const visConstraints = buildVisualConstraintsFromAnchor(sampled.livelihoodLabel, sampled.visual);
    assert.ok(visConstraints.must.length >= 4);
    for (const prev of cast) {
      const ov = computeFeatureCodeOverlap(sampled.featureCode12, prev.featureCode12);
      assert.ok(ov.overlapCount <= 3, `pairwise overlap ${ov.overlapCount} > 3 (${sampled.livelihoodId} vs ${prev.livelihoodId})`);
    }
    cast.push(sampled);
  }
  const softLongRatio =
    cast.filter((c) => c.visual.facialBoneAndFeatures.hairStyleCategory === 'soft_loose_long').length / cast.length;
  assert.ok(softLongRatio <= 0.25, `soft_loose_long ratio ${softLongRatio} > 0.25`);

  // Verify validateCharacterBandpass rejects explicit enum-vs-prose contradictions
  const contradictedAnchor = structuredClone(cast[1]);
  contradictedAnchor.visual.facialBoneAndFeatures.jawContour = 'broad_angular_jaw';
  contradictedAnchor.visual.facialBoneAndFeatures.jawDescription = '清瘦窄长脸，略高的眉弓';
  contradictedAnchor.visual.facialBoneAndFeatures.hairStyleCategory = 'coarse_curly_high_pony';
  contradictedAnchor.visual.facialBoneAndFeatures.hairFunctionalReason = '脑后用一根旧木簪松散扎起低髻';
  contradictedAnchor.featureCode12 = buildCharacterFeatureCode12(contradictedAnchor);
  const contradictedCheck = validateCharacterBandpass(contradictedAnchor, [], { includeTaoziBaseline: false });
  assert.equal(contradictedCheck.valid, false);
  assert.ok(
    contradictedCheck.errors.some((e) => e.includes('code-prose-contradiction:jaw:broad_angular_jaw')),
    `expected jaw contradiction, got ${contradictedCheck.errors.join(',')}`
  );
  assert.ok(
    contradictedCheck.errors.some((e) => e.includes('code-prose-contradiction:hair:coarse_curly_high_pony')),
    `expected hair contradiction, got ${contradictedCheck.errors.join(',')}`
  );

  // 2. validateBlueprint cleanly rejects conserved: true on kind: 'counter'
  const badCounterBp: PotentialBlueprint = {
    blueprintId: 'bp-bad-conserved-counter',
    sourceDescription: '测试非守恒计数器错误声明为守恒量',
    entities: [
      {
        localKey: 'meter',
        label: '计数器',
        kind: 'device',
        caps: ['anchor', 'rigid'],
        precision: 'P2',
        v: { clicks: 0, footfall: 0 },
        limits: { clicks: 10 },
      },
    ],
    relations: [],
    customQuantities: [
      { name: 'clicks', unit: 'times', kind: 'counter', conserved: true, min: 0, max: 10 },
    ],
    processes: [],
    newAffordances: [],
    gaps: [],
    compilerMode: 'llm',
  };
  const badVal = validateBlueprint(badCounterBp, {
    registeredQuantities: new World().quantityRegistry.list(),
    consequenceCeiling: 'L2',
    causalWhitelist: [...DEFAULT_CAUSAL_WHITELIST],
  });
  assert.equal(badVal.valid, false);
  assert.ok(badVal.errors.some((e) => e.includes('conservation:conserved-must-be-stock:clicks')));

  // 3. stepAutonomousEcology respects maxTotalEmergedResidents, residentEmergenceMinIntervalTicks, and fallbackToTemplateOnInvalid: false
  const world = createMinimalLivingGenesis({ seed: 'eco-pacing-test', initialAt: 480 });
  const badGw = new ModelGateway(
    { mode: 'delegate', model: 'bad-compiler' },
    { delegate: async () => ({ blueprintId: 'bad', entities: [], relations: [], processes: [], newAffordances: [], gaps: [] }) }
  );
  const badCompiler = new PotentialCompiler({ gateway: badGw });
  world.mutate('mark-frontier-pending', (d) => {
    d.alter('frontier_north_seawall', { discoveryFootfall: 3 });
  });
  let compileHookCalled = false;
  const r1 = await stepAutonomousEcology(world, badCompiler, {
    allowLlmCompile: true,
    fallbackToTemplateOnInvalid: false,
    confirmedByUser: true,
    maxTotalEmergedResidents: 1,
    residentEmergenceMinIntervalTicks: 10_000,
    onCompileResult: (info) => {
      compileHookCalled = true;
      assert.equal(info.phase, 'frontier');
      assert.equal(info.result.validation.valid, false);
    },
  });
  assert.equal(compileHookCalled, true);
  assert.equal(r1.discoveredPlaces.length, 0, 'invalid LLM blueprint must not expand when fallbackToTemplateOnInvalid=false');
  assert.equal(r1.emergedResidents.length, 1);

  // Second heartbeat within interval & at total cap must NOT spawn a second resident
  const r2 = await stepAutonomousEcology(world, new PotentialCompiler(), {
    allowLlmCompile: false,
    maxTotalEmergedResidents: 1,
    residentEmergenceMinIntervalTicks: 10_000,
  });
  assert.equal(r2.emergedResidents.length, 0);

  // 4. Stage 1C regression: grantBlueprint syncs customQuantities to World.quantityRegistry & custom_ast watches AST get_v fields
  const astWorld = createMinimalLivingGenesis({ seed: 'stage1c-ast-sync', initialAt: 840, includeTaoziRoutine: false });
  astWorld.mutate('ast-on', (d) => setPhysicsOperatorPolicy(d, { allowCustomPhysicsAst: true }));
  const astBp: PotentialBlueprint = {
    blueprintId: 'bp-ast-paid-sync',
    sourceDescription: '投币望远镜',
    entities: [
      {
        localKey: 'scope_1',
        label: '小望远镜',
        kind: 'telescope',
        caps: ['anchor', 'rigid', 'station'],
        precision: 'P2',
        v: { battery_charge: 100, paid_request: 0 },
        limits: { battery_charge: 100, paid_request: 1 },
      },
    ],
    relations: [{ kind: 'at', from: 'scope_1', to: 'coast' }],
    customQuantities: [
      { name: 'battery_charge', unit: 'pct', kind: 'counter', conserved: false, min: 0, max: 100 },
      { name: 'paid_request', unit: 'req', kind: 'counter', conserved: false, min: 0, max: 1 },
    ],
    processes: [
      {
        id: 'scope_drain',
        kind: 'custom_ast',
        subjectId: 'scope_1',
        quantity: 'battery_charge',
        intervalTicks: 1,
        customAst: {
          astVersion: 1,
          effects: [
            {
              kind: 'set_delta',
              quantity: 'battery_charge',
              delta: { op: 'binary', fn: '*', left: { op: 'get_v', field: 'paid_request' }, right: { op: 'const', value: -5 } },
            },
            {
              kind: 'set_delta',
              quantity: 'paid_request',
              delta: { op: 'unary', fn: 'neg', arg: { op: 'get_v', field: 'paid_request' } },
            },
          ],
        },
      },
    ],
    newAffordances: [],
    gaps: [],
    compilerMode: 'llm',
  };
  astWorld.grantBlueprint(astBp, 'coast');
  assert.equal(astWorld.quantityRegistry.has('battery_charge'), true, 'grantBlueprint must sync customQuantities to quantityRegistry');
  // Let initial idle tick park the task (paid_request=0 -> appliedCount=0 -> due=null), then alter paid_request=1 -> MUST wake via watch!
  astWorld.stepUntilDecision(845, { fastForwardQuietIntervals: true });
  astWorld.mutate('insert-coin', (d) => d.alter('scope_1', { paid_request: 1 }));
  astWorld.stepUntilDecision(848, { fastForwardQuietIntervals: true });
  const scopeAfter = astWorld.tables.getRecord<EntityState>('e:scope_1')!;
  assert.equal(scopeAfter.v.battery_charge, 95, 'custom_ast must wake on get_v field paid_request change and deduct charge');
  assert.equal(scopeAfter.v.paid_request, 0);

  // 5. Stage 1A-C4 regression: validateBlueprint rejects `on` relation targeting non-surface person
  const badOnBp: PotentialBlueprint = {
    blueprintId: 'bp-bad-on-person',
    sourceDescription: '测试人物穿戴用错 on 关系',
    entities: [
      { localKey: 'student_1', label: '学生', kind: 'resident', caps: ['person'], precision: 'P2', v: {}, limits: {}, identityAnchor: cast[1] },
      { localKey: 'cape_1', label: '布披风', kind: 'cape', caps: ['portable'], precision: 'P2', v: {}, limits: {} },
    ],
    relations: [{ kind: 'on', from: 'cape_1', to: 'student_1' }],
    processes: [],
    newAffordances: [],
    gaps: [],
    compilerMode: 'llm',
  };
  const badOnVal = validateBlueprint(badOnBp, {
    registeredQuantities: astWorld.quantityRegistry.list(),
    consequenceCeiling: 'L2',
    causalWhitelist: [...DEFAULT_CAUSAL_WHITELIST],
  });
  assert.equal(badOnVal.valid, false);
  assert.ok(badOnVal.errors.some((e) => e.includes('invalid-on-relation-non-surface:cape_1->student_1')));

  // 6. Stage 1D regression: bounded epistemic view projection (<= 12) + wire-only prompt compaction
  // preserves 200+ raw records in Tables while keeping M2/M5 wire payloads compact & validator-compatible
  const longWorld = createMinimalLivingGenesis({ seed: 'stage1d-bounded-slice', initialAt: 480, includeTaoziRoutine: false });
  longWorld.mutate('seed-200-obs', (d) => {
    for (let i = 0; i < 180; i++) {
      d.notice({
        who: 'taozi',
        at: 480 + i * 10,
        placeId: 'coast',
        mode: 'seen',
        topic: 'scene_presence',
        subject: 'coast',
        detail: {
          presentEntityIds: ['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7', 'e8', 'e9', 'e10'],
          note: 'routine',
        },
        ref: `scene-ev-${i}`,
        salience: 1,
      });
    }
    for (let j = 0; j < 35; j++) {
      d.notice({
        who: 'taozi',
        at: 500 + j * 10,
        placeId: 'coast',
        mode: j % 3 === 0 ? 'heard' : 'seen',
        topic: `distinct_event_${j}`,
        subject: `subj_${j}`,
        detail: { items: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] },
        ref: `distinct-ev-${j}`,
        salience: j === 2 ? 3 : 1,
      });
    }
    d.notice({
      who: 'taozi',
      at: 600,
      placeId: 'room',
      mode: 'seen',
      topic: 'secret_note',
      subject: 'private_diary',
      detail: { private: true, secretText: '绝密不外泄' },
      salience: 2,
    });
  });
  const queryTick = 480 + 180 * 10 + 100;
  const rawAll = queryObservationsAt(longWorld.tables, 'taozi', queryTick, { applyMemoryDecay: false });
  assert.ok(rawAll.length >= 216, `append-only raw ledger must stay intact, got ${rawAll.length}`);

  const dec = sliceForDecision(longWorld.tables, 'taozi', queryTick);
  assert.ok(dec.observations.length <= 12, `decision slice must cap observations <= 12, got ${dec.observations.length}`);
  assert.ok(
    dec.observations.some((o) => o.topic === 'distinct_event_2' && o.salience === 3),
    'high-salience observation must be retained in bounded projection'
  );

  const sp = sliceForSpeech(longWorld.tables, 'taozi', ['w'], 'say', queryTick);
  assert.ok(sp.shareableWithAudience.length <= 12, `speech slice shareable must cap <= 12, got ${sp.shareableWithAudience.length}`);
  assert.ok(sp.withheldPrivate.some((o) => o.topic === 'secret_note'), 'withheldPrivate must remain untruncated');

  // Verify wire-only compaction in runM2Decision and runM5GroundedSpeech via spy ModelGateway
  const capturedPayloads: Record<string, unknown> = {};
  const spyGateway = new ModelGateway(
    { mode: 'delegate', model: 'mock-spy' },
    {
      delegate: async (req) => {
        capturedPayloads[req.task] = req.userPayload;
        if (req.task === 'M2') {
          return { op: 'wait', args: {}, reason: 'stay_calm' };
        }
        const firstShareable = sp.shareableWithAudience[0];
        return {
          text: '刚才在海堤边记下了一点动静。',
          citations: firstShareable
            ? [{ ref: firstShareable.ref, mode: firstShareable.mode, claim: firstShareable.topic }]
            : [],
        };
      },
    }
  );

  const m2SpyRes = await runM2Decision(
    { slice: dec, availableVerbs: [{ op: 'wait', requiredFields: [] }], season: 'spring' },
    spyGateway,
    { confirmedByUser: true, fallbackToOffline: false }
  );
  assert.equal(m2SpyRes.output.op, 'wait');
  const m2Wire = capturedPayloads.M2 as { slice: Record<string, unknown> };
  assert.equal('entityToLocalCode' in m2Wire.slice, false, 'M2 wire payload must omit duplicate entityToLocalCode');
  const m2WireObs = m2Wire.slice.observations as Array<Record<string, unknown>>;
  assert.ok(m2WireObs.length <= 8);
  assert.ok(
    m2WireObs.some((o) => o.topic === 'distinct_event_2' && o.salience === 3),
    'the M2 wire cap must retain the older high-salience observation'
  );
  assert.ok(
    m2WireObs.every((o) => !('id' in o) && !('retiredAt' in o) && !('supersededBy' in o)),
    'M2 wire observations must strip redundant metadata'
  );
  const sceneObsWire = m2WireObs.find((o) => o.topic === 'scene_presence');
  if (sceneObsWire?.detail && typeof sceneObsWire.detail === 'object') {
    assert.equal(
      'presentEntityIds' in (sceneObsWire.detail as Record<string, unknown>),
      false,
      'routine scene_presence wire detail must omit presentEntityIds'
    );
  }
  const m2WireChars = JSON.stringify(capturedPayloads.M2).length;
  assert.ok(m2WireChars < 4000, `compacted M2 wire payload must stay < 4000 chars, got ${m2WireChars}`);

  const m5SpyRes = await runM5GroundedSpeech(
    { speechSlice: sp, promptOrQuestion: '海堤刚才有什么动静？' },
    spyGateway,
    { confirmedByUser: true, fallbackToOffline: false }
  );
  assert.equal(m5SpyRes.guard.valid, true, 'validateM5Speech must pass when citing compact wire ref');
  const m5WireChars = JSON.stringify(capturedPayloads.M5).length;
  assert.ok(m5WireChars < 4000, `compacted M5 wire payload must stay < 4000 chars, got ${m5WireChars}`);

  // 7. M2 diagnostic telemetry, deterministic alias normalization, inCurrentPlace: false & exact verb.targets guard
  assert.ok(
    m2WireObs.some((o) => o.placeId === 'coast' && o.inCurrentPlace === false),
    'cross-place observation must be explicitly marked inCurrentPlace: false in M2 wire payload'
  );

  const aliasVerbs = [
    { op: 'chat', requiredFields: ['targetActorId'], targets: ['peer_1'] },
    { op: 'visitStation', requiredFields: ['stationId'], targets: ['corner_bookshop'] },
    { op: 'move', requiredFields: ['toPlaceId'], targets: ['coast', 'swing'] },
    { op: 'inspect', requiredFields: ['targetId'], targets: ['room', 'room_desk'] },
  ];
  const chatNorm = explainM2Validation(
    { op: 'chat', args: { targetId: 'peer_1' }, reason: '打招呼' },
    dec,
    aliasVerbs
  );
  assert.equal(chatNorm.valid, true);
  assert.equal(chatNorm.output?.args.targetActorId, 'peer_1');
  assert.equal('targetId' in (chatNorm.output?.args ?? {}), false);

  const stationNorm = explainM2Validation(
    { op: 'visitStation', args: { targetId: 'corner_bookshop' } },
    dec,
    aliasVerbs
  );
  assert.equal(stationNorm.valid, true);
  assert.equal(stationNorm.output?.args.stationId, 'corner_bookshop');

  const moveNorm = explainM2Validation(
    { op: 'move', args: { placeId: 'coast' } },
    dec,
    aliasVerbs
  );
  assert.equal(moveNorm.valid, true);
  assert.equal(moveNorm.output?.args.toPlaceId, 'coast');

  const flattenedNorm = explainM2Validation(
    { op: 'inspect', targetId: 'room_desk' },
    dec,
    aliasVerbs
  );
  assert.equal(flattenedNorm.valid, true);
  assert.equal(flattenedNorm.output?.args.targetId, 'room_desk');

  // Exact verb.targets enforcement blocks filtered 'room' and cross-place observations
  const badRoomMove = explainM2Validation(
    { op: 'move', args: { toPlaceId: 'room' } },
    dec,
    aliasVerbs
  );
  assert.equal(badRoomMove.valid, false);
  assert.ok(
    badRoomMove.violations.some((v) => v.includes('target-not-in-verb-targets:move.toPlaceId=room')),
    `expected filtered room target rejection, got ${badRoomMove.violations.join(',')}`
  );

  // Add a cross-place prop observation and verify rejection retains receipt + violations + scrubbed candidate
  longWorld.mutate('cross-place-prop-obs', (d) => {
    d.notice({
      who: 'taozi',
      at: queryTick,
      placeId: 'coast',
      mode: 'seen',
      topic: 'phenomenon',
      subject: 'prop_27',
      salience: 3,
      ref: 'cross-prop-27',
    });
  });
  const decCross = sliceForDecision(longWorld.tables, 'taozi', queryTick);
  const rejectGateway = new ModelGateway(
    { mode: 'delegate', model: 'mock-reject' },
    {
      delegate: async () => ({
        __entelecheiaDelegateEnvelope: true as const,
        data: {
          op: 'inspect',
          args: { targetId: 'prop_27' },
          reason: '试探引用异地旧物 sk-secretleak1234567890',
        },
        usage: { inputTokens: 900, outputTokens: 334, totalTokens: 1234 },
      }),
    }
  );
  let caughtErr: unknown = null;
  try {
    await runM2Decision(
      { slice: decCross, availableVerbs: aliasVerbs, season: 'spring' },
      rejectGateway,
      { confirmedByUser: true, fallbackToOffline: false }
    );
  } catch (err) {
    caughtErr = err;
  }
  assert.ok(caughtErr instanceof ModelCallError, 'expected ModelCallError on rejected M2');
  assert.equal(caughtErr.code, 'format');
  assert.equal(caughtErr.receipt?.totalTokens, 1234, 'rejected M2 must retain billed receipt');
  assert.ok(
    caughtErr.validationErrors.some((v) => v.includes('target-not-in-verb-targets:inspect.targetId=prop_27(at_other_place)')),
    `expected at_other_place violation, got ${caughtErr.validationErrors.join(',')}`
  );
  assert.equal(caughtErr.rejectedCandidate?.op, 'inspect');
  assert.equal(
    JSON.stringify(caughtErr.rejectedCandidate).includes('sk-secretleak1234567890'),
    false,
    'rejectedCandidate must scrub secret-like tokens'
  );
});
