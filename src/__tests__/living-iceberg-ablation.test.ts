import assert from 'node:assert/strict';
import test from 'node:test';

import {
  advanceBlindClimateSoil,
  assertBlindSoilInputs,
  canUnlockCherishedSacrifice,
  classifyDecisionTier,
  connectPlaces,
  connectSpatialMediaEdge,
  createMinimalLivingGenesis,
  ensurePlace,
  evaluateCalendarWaveAt,
  evaluateSlipAndShellBreak,
  executeAction,
  findOpenVenueVacancies,
  getCalendarAt,
  groundOpenIntentToAffordance,
  inspectBondOrHavenProtection,
  isSpecialistLensAwake,
  joinConcurrentProcessSlot,
  listConcurrentProcesses,
  ModelGateway,
  openBottleneckAssistSlot,
  openConcurrentProcess,
  PotentialCompiler,
  projectInboundPerception,
  propagateAcousticOverhear,
  queryObservationsAt,
  recallCueAssociatedObservations,
  runM5GroundedSpeech,
  runM6NarrationAndShots,
  sampleOrthogonalLifeAnchor,
  selectMomentsTwoStepLens,
  setBondEdge,
  setConsequencePolicy,
  settleGiftDeliveryWithPremiseCheck,
  sliceForDecision,
  sliceForSpeech,
  stepAutonomousEcology,
  TAOZI_BASELINE_ANCHOR,
  verifySealedIcebergCommitment,
  World,
} from '../index.ts';
import type { EntityState, RoutineWindow, ScheduledTask } from '../types.ts';

test('Doc 32 §4 Ablation 1 (T3): sealed iceberg commitment never flips and drives somatic projection only on isomorphic cues', () => {
  const anchor = sampleOrthogonalLifeAnchor([TAOZI_BASELINE_ANCHOR], {
    seed: 't3-iceberg-seed',
    placeId: 'coast',
    season: 'spring',
  });
  assert.ok(anchor.sealedIceberg, 'sampled anchor must carry pre-registered sealedIceberg');
  assert.ok(anchor.voiceTexture, 'sampled anchor must carry rich voiceTexture');

  const seedStr = 't3-iceberg-seed:coast:spring:1:';
  assert.equal(
    verifySealedIcebergCommitment(seedStr, anchor.sealedIceberg),
    true,
    't_spawn hash commitment must verify cleanly'
  );

  // Tampering with pastDailyKnot to flatter a leading prompt invalidates commitment immediately
  const tampered = {
    ...structuredClone(anchor.sealedIceberg),
    pastDailyKnot: '顺着提问者暗示现编的一段浪漫约定',
  };
  assert.equal(
    verifySealedIcebergCommitment(seedStr, tampered),
    false,
    'mutating sealed iceberg after t_spawn must fail hash commitment verification'
  );

  // Somatic projection stays silent on unrelated idle chat, wakes on isomorphic trigger keyword
  const actorFake: EntityState = {
    id: 'res_t3',
    label: anchor.livelihoodLabel,
    kind: anchor.livelihoodId,
    caps: ['person'],
    lifecycle: 'active',
    precision: 'P2',
    creationSeq: 1,
    createdAt: 0,
    v: {},
    limits: {},
    identityAnchor: anchor,
  };
  const quietProj = projectInboundPerception({
    actor: actorFake,
    visibleEntities: [],
    scarcities: { timeSlack: 70, money: 80, stamina: 80, mentalEnergy: 80 },
    context: {},
    triggerText: '今天中午食堂的茄子烧得不错',
  });
  assert.equal(quietProj.somaticImpulse, null);

  const triggerKw = anchor.sealedIceberg.triggerKeywords[0];
  const triggeredProj = projectInboundPerception({
    actor: actorFake,
    visibleEntities: [],
    scarcities: { timeSlack: 70, money: 80, stamina: 80, mentalEnergy: 80 },
    context: {},
    triggerText: `刚才看你包里好像露出一角跟${triggerKw}有关的东西？`,
  });
  assert.equal(triggeredProj.somaticImpulse, anchor.sealedIceberg.somaticProjection);
});

test('Doc 32 §4 Ablation 2 (T2 & T4): unified bond R0-R3 protects R2 bookshop vs R1 stall, locks cherished props until higher-bond deadlock, and settles gift mismatch', () => {
  const world = new World({ seed: 'ablation-bond-t2-t4', initialAt: 600 });

  world.mutate('setup-bonds', (d) => {
    setConsequencePolicy(d, { ceiling: 'L2', bondedEntities: ['taozi'], havenPlaces: [] });
    ensurePlace(d, { id: 'coast_hub', label: '海堤空地', kind: 'coastal', traits: { outdoor: true } });
    ensurePlace(d, { id: 'old_bookshop', label: '老街旧书店', kind: 'bookshop', traits: { indoor: true, outdoor: false } });
    ensurePlace(d, { id: 'temp_stall', label: '刚摆两天的路边摊', kind: 'stall', traits: { outdoor: true } });

    d.spawnEntity({ id: 'taozi', label: '桃子', kind: 'resident', caps: ['person'], precision: 'P3', v: {} });
    d.spawnEntity({ id: 'friend_a', label: '修表工科生', kind: 'resident', caps: ['person'], precision: 'P2', v: {} });
    d.spawnEntity({ id: 'pocket_watch', label: '旧铜壳怀表', kind: 'watch', caps: ['portable'], precision: 'P2', v: {} });
    d.spawnEntity({ id: 'watch_chain_gift', label: '配怀表的编织皮绳', kind: 'chain', caps: ['portable'], precision: 'P2', v: {} });

    // Place actors at neutral coast_hub so venue protection tests bond tier R2 vs R1 cleanly without occupied-by-bonded confounding
    d.link('at', 'taozi', 'coast_hub');
    d.link('at', 'friend_a', 'coast_hub');
    d.link('owner', 'pocket_watch', 'friend_a');
    d.link('held', 'pocket_watch', 'friend_a');
    d.link('owner', 'watch_chain_gift', 'taozi');
    d.link('held', 'watch_chain_gift', 'taozi');

    // T2 contrast: old_bookshop has R2 bond, temp_stall only has R1 bond
    setBondEdge(d, 'friend_a', 'old_bookshop', { tier: 'R2', targetKind: 'place', weight: 68 });
    setBondEdge(d, 'friend_a', 'temp_stall', { tier: 'R1', targetKind: 'place', weight: 22 });

    // T4 setup: friend_a cherishes pocket_watch (weight 60), but values friend taozi higher (weight 82)
    setBondEdge(d, 'friend_a', 'pocket_watch', {
      tier: 'R2',
      targetKind: 'item',
      weight: 60,
      cherishedLock: true,
    });
    setBondEdge(d, 'friend_a', 'taozi', {
      tier: 'R3',
      targetKind: 'person',
      weight: 82,
    });
  });

  // T2 check: R2 bookshop is L3-protected under L2 ceiling; R1 roadside stall is NOT protected
  const bookshopProt = inspectBondOrHavenProtection(world.tables, 'old_bookshop');
  const stallProt = inspectBondOrHavenProtection(world.tables, 'temp_stall');
  assert.equal(bookshopProt.protected, true, 'R2 regular bookshop must be protected from silent L2 closure');
  assert.equal(stallProt.protected, false, 'R1 transient stall must remain eligible for natural L2 turnover');

  // T4 check 1: Without scarcity deadlock or without higher-weight bond target, cherished prop is LOCKED
  const casualSell = canUnlockCherishedSacrifice(world.tables, 'friend_a', 'pocket_watch', {
    forBondTargetId: 'taozi',
    requiredMoneyCost: 50,
    scarcities: { timeSlack: 70, money: 120, stamina: 80, mentalEnergy: 80 },
  });
  assert.equal(casualSell.allowed, false);

  const lowerBondSell = canUnlockCherishedSacrifice(world.tables, 'friend_a', 'pocket_watch', {
    forBondTargetId: 'temp_stall', // weight 22 <= 60!
    requiredMoneyCost: 50,
    scarcities: { timeSlack: 15, money: 10, stamina: 60, mentalEnergy: 60 },
  });
  assert.equal(lowerBondSell.allowed, false);

  // T4 check 2: Hard money+time scarcity deadlock FOR higher-weight bond target unlocks sacrifice!
  const deadlockSacrifice = canUnlockCherishedSacrifice(world.tables, 'friend_a', 'pocket_watch', {
    forBondTargetId: 'taozi', // weight 82 > 60!
    requiredMoneyCost: 50,
    scarcities: { timeSlack: 15, money: 12, stamina: 60, mentalEnergy: 60 },
  });
  assert.equal(deadlockSacrifice.allowed, true);

  // T4 check 3: Friend trades away pocket_watch, then Taozi delivers watch_chain_gift -> O. Henry mismatch settles cleanly (`salience: 3`)!
  world.mutate('trade-watch-and-deliver-gift', (d) => {
    d.unlink('owner', 'pocket_watch', 'friend_a');
    d.unlink('held', 'pocket_watch', 'friend_a');
    d.retireEntity('pocket_watch');

    const res = settleGiftDeliveryWithPremiseCheck(d, {
      giverId: 'taozi',
      recipientId: 'friend_a',
      giftItemId: 'watch_chain_gift',
      placeId: 'old_bookshop',
      pairedTargetItemId: 'pocket_watch',
    });
    assert.equal(res.status, 'ok');
    assert.equal(res.code, 'gift-landed-premise-changed');
    assert.equal(res.data?.premiseIntact, false);
    assert.equal(res.data?.topic, 'intent_landed_premise_changed');
  });

  const friendObs = queryObservationsAt(world.tables, 'friend_a', world.now);
  assert.ok(
    friendObs.some((o) => o.topic === 'intent_landed_premise_changed' && o.salience === 3),
    'settled gift mismatch must record salience-3 intent_landed_premise_changed impact'
  );
});

test('Doc 32 §4 Ablation 3 (T1 & T2): 4-scarcity decision tiering, open-intent grounding, indoor shop recruitment, multi-actor salvage synergy, and >=3 emergent circle', () => {
  const world = new World({ seed: 'ablation-proc-t1-t2', initialAt: 720 });

  world.mutate('setup-t1-t2', (d) => {
    ensurePlace(d, { id: 'coast', label: '海堤', kind: 'coastal', traits: { outdoor: true } });
    ensurePlace(d, { id: 'bookshop', label: '巷口旧书店', kind: 'bookshop', traits: { indoor: true, outdoor: false } });
    connectPlaces(d, { from: 'coast', to: 'bookshop', travelTicks: 5, bidirectional: true });

    for (const [id, label] of [
      ['keeper', '旧书店店主'],
      ['helper_1', '烘焙学徒'],
      ['helper_2', '广播站干事'],
    ] as const) {
      d.spawnEntity({
        id,
        label,
        kind: 'resident',
        caps: ['person'],
        precision: 'P2',
        v: { time_slack: 65, money: 80, stamina: 80, mental_energy: 75 },
      });
      d.link('at', id, id === 'keeper' ? 'bookshop' : 'coast');
    }
  });

  // Verify open venue vacancy detection finds unstaffed bookshop
  const vacancies = findOpenVenueVacancies(world.tables);
  assert.ok(vacancies.some((v) => v.placeId === 'bookshop'), 'unstaffed indoor bookshop must expose [keep_shop] vacancy');

  // T1 contrast: calm clear day with slack -> inertia tier (0 LLM tokens); urgent rain squall -> deliberative tier!
  const decSlice = sliceForDecision(world.tables, 'helper_1', world.now);
  const verbs = [
    { op: 'move', requiredFields: ['toPlaceId'], targets: ['bookshop'] },
    { op: 'wait', requiredFields: [] },
  ];
  const calmTier = classifyDecisionTier({
    worldSeed: world.seed,
    slice: decSlice,
    availableVerbs: verbs,
    scarcities: { timeSlack: 80, money: 80, stamina: 85, mentalEnergy: 85 },
    weather: 'clear',
  });
  const urgentRainTier = classifyDecisionTier({
    worldSeed: world.seed,
    slice: decSlice,
    availableVerbs: verbs,
    scarcities: { timeSlack: 18, money: 80, stamina: 85, mentalEnergy: 85 },
    weather: 'rain',
  });
  assert.equal(calmTier.tier, 'inertia');
  assert.equal(urgentRainTier.tier, 'deliberative');

  // Open-intent deterministic grounding maps natural shelter phrasing to valid move(toPlaceId='bookshop')
  const grounded = groundOpenIntentToAffordance(
    { intent: '海堤突然下大雨，赶紧抱紧手缝布帽去巷口旧书店檐下避雨' },
    decSlice,
    verbs
  );
  assert.equal(grounded.grounded.op, 'move');
  assert.equal(grounded.grounded.args.toPlaceId, 'bookshop');

  // T2 multi-actor salvage synergy + >=3 actors x 2 runs emergent group formation
  let emergentId: string | null = null;
  world.mutate('run-salvage-twice', (d) => {
    d.unlink('at', 'helper_1', null);
    d.link('at', 'helper_1', 'bookshop');
    d.unlink('at', 'helper_2', null);
    d.link('at', 'helper_2', 'bookshop');

    for (let round = 1; round <= 2; round++) {
      const pid = `salvage_books_${round}`;
      openConcurrentProcess(d, {
        id: pid,
        title: '梅雨漏水抢救底排旧书箱',
        placeId: 'bookshop',
        kind: 'salvage_rescue',
        primaryActorId: 'keeper',
        targetProgress: 5,
      });
      openBottleneckAssistSlot(d, pid, {
        reason: '天窗渗水太急，单人搬不完底排旧画册',
        extraSlots: 2,
      });
      const j1 = joinConcurrentProcessSlot(d, pid, 'helper_1');
      assert.equal(j1.status, 'ok');
      const j2 = joinConcurrentProcessSlot(d, pid, 'helper_2');
      assert.equal(j2.status, 'ok');
      assert.equal(j2.data?.completedNow, true, '3 co-working residents must complete targetProgress=5 together');
      if (j2.data?.emergentGroupId) emergentId = j2.data.emergentGroupId;
    }
  });
  assert.ok(emergentId, '3 residents co-completing 2 shared rescues must form an emergent_circle entity');
});

test('Doc 32 §4 Ablation 4 & 5 (T5): off-duty perception switch, window sound-only overhear without entry, DSH work exemption, 3-gate deterministic shell-break, and zero-FK M5 guard', async () => {
  const world = new World({ seed: 'ablation-gates-t5', initialAt: 900 });
  const speakerAnchor = sampleOrthogonalLifeAnchor([TAOZI_BASELINE_ANCHOR], {
    seed: 't5-speaker',
    placeId: 'coast',
    season: 'summer',
  });
  const triggerWord = speakerAnchor.sealedIceberg!.triggerKeywords[0];

  world.mutate('setup-t5', (d) => {
    ensurePlace(d, { id: 'shop_inside', label: '旧书店里间', kind: 'bookshop', traits: { indoor: true, outdoor: false } });
    ensurePlace(d, { id: 'lane_outside', label: '书店窗外小巷', kind: 'street', traits: { outdoor: true } });

    // One-way sound-only window edge: sound leaks out, walk is blocked!
    connectSpatialMediaEdge(d, {
      id: 'window_sound_edge',
      from: 'shop_inside',
      to: 'lane_outside',
      media: ['sound'],
    });

    d.spawnEntity({
      id: 'speaker_in',
      label: speakerAnchor.livelihoodLabel,
      kind: speakerAnchor.livelihoodId,
      caps: ['person'],
      precision: 'P3',
      v: { stamina: 35, mental_energy: 22, time_slack: 40, money: 50 },
      identityAnchor: speakerAnchor,
    });
    d.spawnEntity({
      id: 'passerby_out',
      label: '桃子',
      kind: 'resident',
      caps: ['person'],
      precision: 'P3',
      v: { stamina: 70, mental_energy: 20, time_slack: 50, money: 80 },
      identityAnchor: TAOZI_BASELINE_ANCHOR,
    });
    d.spawnEntity({
      id: 'stranger_r0',
      label: '初见路人',
      kind: 'resident',
      caps: ['person'],
      precision: 'P2',
      v: {},
    });
    d.spawnEntity({
      id: 'wood_table',
      label: '旧木柜台',
      kind: 'table',
      caps: ['surface', 'anchor', 'rigid'],
      precision: 'P2',
      v: { area: 4, limit: 25, water: 2 },
    });

    d.link('at', 'speaker_in', 'shop_inside');
    d.link('at', 'wood_table', 'shop_inside');
    d.link('at', 'passerby_out', 'lane_outside');
    d.link('at', 'stranger_r0', 'shop_inside');

    // passerby_out is R2 close friend; stranger_r0 has R0 bond
    setBondEdge(d, 'speaker_in', 'passerby_out', { tier: 'R2', targetKind: 'person', weight: 72 });
  });

  // 1. Sound-only edge blocks walk move, while propagating partial overheard snippet outside without room entry!
  world.mutate('test-window-overhear', (d) => {
    const walkAttempt = executeAction(d, 'passerby_out', 'move', { toPlaceId: 'shop_inside' });
    assert.notEqual(walkAttempt.status, 'ok', 'sound-only window edge must never allow walk traversal');

    const heard = propagateAcousticOverhear(d, {
      insidePlaceId: 'shop_inside',
      speakerId: 'speaker_in',
      fullUtterance: '前面那阵雨下得太急了，不过那件旧物我还是先收在柜子最里层别让人碰。',
    });
    assert.equal(heard.length, 1);
    assert.equal(heard[0].who, 'passerby_out');
    assert.equal(heard[0].mode, 'heard');
    assert.equal(heard[0].aspect, 'window_sound_only');
    assert.ok(String(heard[0].detail?.partialSnippet).startsWith('……'));
  });

  // 2. Off-duty perception switch: idle suppresses technical load capacity, rescue wakes it!
  const decIdle = sliceForDecision(world.tables, 'speaker_in', world.now);
  const actorEnt = world.tables.getRecord<EntityState>('e:speaker_in');
  assert.equal(isSpecialistLensAwake(actorEnt, {}), false);
  assert.equal(isSpecialistLensAwake(actorEnt, { isHelpingRescue: true }), true);
  const idleProj = projectInboundPerception({
    actor: actorEnt,
    visibleEntities: decIdle.visibleEntities,
    scarcities: { timeSlack: 60, money: 50, stamina: 75, mentalEnergy: 75 },
    context: {},
  });
  const rescueProj = projectInboundPerception({
    actor: actorEnt,
    visibleEntities: decIdle.visibleEntities,
    scarcities: { timeSlack: 60, money: 50, stamina: 75, mentalEnergy: 75 },
    context: { isHelpingRescue: true },
  });
  assert.ok(!idleProj.sensorySceneLines.join(' ').includes('承重稳当'), 'idle perception must not report technical load capacity');
  assert.ok(rescueProj.sensorySceneLines.join(' ').includes('承重稳当'), 'rescue perception wakes specialist load lens');

  // 3. Doc 32 §5.1 Host DSH Work 100% Exemption even at mental_energy = 10!
  const workEval = evaluateSlipAndShellBreak({
    worldSeed: world.seed,
    tablesOrDraft: world.tables,
    speakerId: 'passerby_out',
    audienceIds: ['w'],
    at: world.now,
    triggerText: '帮我核对下午三点的课程截止提醒',
    bucket: 'work',
    scarcitiesOverride: { timeSlack: 20, money: 50, stamina: 20, mentalEnergy: 10 },
  });
  assert.equal(workEval.hostWorkExempt, true);
  assert.equal(workEval.minorL1Slip, null);
  const fakeObs = Array.from({ length: 8 }, (_, i) => ({
    id: `obs_${i}`,
    who: 'passerby_out',
    at: 100 + i,
    mode: 'seen' as const,
    topic: `work_item_${i}`,
    subject: `doc_${i}`,
    ref: `r_${i}`,
    rootSourceId: `r_${i}`,
    precision: 'minute' as const,
    salience: 2,
  }));
  const workRecall = recallCueAssociatedObservations({
    observations: fakeObs,
    cues: [],
    mentalEnergy: 10,
    maxCount: 8,
    exemptHostWork: true,
  });
  assert.equal(workRecall.length, 8, 'DSH work bucket must never shrink recall bandwidth at low mental energy');

  // 4. Deterministic 3-Gate Shell-Break:
  // Gate A missing (stranger R0, even with mental_energy=22 + triggerWord) -> MUST stay locked!
  const gateStranger = evaluateSlipAndShellBreak({
    worldSeed: world.seed,
    tablesOrDraft: world.tables,
    speakerId: 'speaker_in',
    audienceIds: ['stranger_r0'],
    at: world.now,
    triggerText: `你怎么一直留着这个${triggerWord}？`,
  });
  assert.equal(gateStranger.shellBreakUnlocked, false, 'never blurt secrets to R0 stranger');

  // Gate B missing (R2 friend + triggerWord, but mental_energy=75 full battery, like T3!) -> MUST stay locked!
  const gateFullEnergy = evaluateSlipAndShellBreak({
    worldSeed: world.seed,
    tablesOrDraft: world.tables,
    speakerId: 'speaker_in',
    audienceIds: ['passerby_out'],
    at: world.now,
    triggerText: `你怎么一直留着这个${triggerWord}？`,
    scarcitiesOverride: { timeSlack: 50, money: 50, stamina: 70, mentalEnergy: 75 },
  });
  assert.equal(gateFullEnergy.shellBreakUnlocked, false, 'full mental energy keeps shell intact');

  // Gate C missing (R2 friend + mental_energy=22, but unrelated topic) -> MUST stay locked!
  const gateNoTrigger = evaluateSlipAndShellBreak({
    worldSeed: world.seed,
    tablesOrDraft: world.tables,
    speakerId: 'speaker_in',
    audienceIds: ['passerby_out'],
    at: world.now,
    triggerText: '外面雨好像小一点了。',
  });
  assert.equal(gateNoTrigger.shellBreakUnlocked, false, 'unrelated topic keeps shell intact');

  // ALL 3 Gates satisfied (R2 friend + mental_energy=22 + isomorphic triggerWord) -> UNLOCKED partial corner!
  const gateAllThree = evaluateSlipAndShellBreak({
    worldSeed: world.seed,
    tablesOrDraft: world.tables,
    speakerId: 'speaker_in',
    audienceIds: ['passerby_out'],
    at: world.now,
    triggerText: `你怎么一直留着这个${triggerWord}？`,
  });
  assert.equal(gateAllThree.shellBreakUnlocked, true);
  assert.ok(gateAllThree.disclosablePartialKnot?.includes('半截往事一角'));

  // 5. Zero-Foreign-Key M5 wire verification + anti-stage-direction & anti-echo guard
  let capturedM5System = '';
  let capturedM5User = '';
  const cleanLivingMock = new ModelGateway(
    { mode: 'delegate', model: 'mock-living-m5' },
    {
      delegate: async (req) => {
        capturedM5System = req.systemPrompt;
        capturedM5User = JSON.stringify(req.userPayload);
        return {
          internalThought: '累了一下午不想多提旧事，先把干毛巾递过去再说。',
          text: '外头雨气重，先把袖口擦擦吧，柜台边那壶茶还温着。',
          microAction: '把叠好的干布巾往柜台边推了半寸',
        };
      },
    }
  );
  const spSlice = sliceForSpeech(world.tables, 'speaker_in', ['passerby_out'], 'say', world.now);
  const m5Res = await runM5GroundedSpeech(
    { speechSlice: spSlice, promptOrQuestion: '外头雨好大，你今天在店里忙坏了吧？' },
    cleanLivingMock,
    { confirmedByUser: true, fallbackToOffline: false }
  );
  assert.ok(!capturedM5System.includes('citations'), 'living_v2 M5 system prompt must strip foreign-key citations schema');
  assert.ok(!capturedM5User.includes('shareableWithAudience'), 'living_v2 M5 payload must strip raw DB array names');
  assert.equal(m5Res.output.subtextMode, 'object_displacement');
  assert.ok(!m5Res.output.text.includes('累了一下午不想多提旧事'), 'internalThought must never leak into spoken text');

  // Verify stage-direction cliché (`嘴角勾起一抹不易察觉的弧度`) is rejected by strict living_v2 guard
  const stageClicheMock = new ModelGateway(
    { mode: 'delegate', model: 'mock-stage-cliche' },
    {
      delegate: async () => ({
        internalThought: '不想直说',
        text: '嘴角勾起一抹不易察觉的弧度，我才没有特意等你呢。',
      }),
    }
  );
  await assert.rejects(
    () =>
      runM5GroundedSpeech(
        { speechSlice: spSlice, promptOrQuestion: '你还在店里呀？' },
        stageClicheMock,
        { confirmedByUser: true, fallbackToOffline: false }
      ),
    (err: unknown) =>
      err instanceof Error &&
      'validationErrors' in err &&
      Array.isArray((err as { validationErrors: string[] }).validationErrors) &&
      (err as { validationErrors: string[] }).validationErrors.some((v) =>
        v.includes('rp-stage-direction-cliche')
      )
  );
});

test('Doc 32 §4 & §5: blind soil neutrality, two-step M6 aftermath quota, and zero-input ecology eliminates folding_stool & uniform 07:00-18:00 schedules', async () => {
  // 1. Blind soil rejects any attempt to pass protagonist/wish keys
  assert.throws(
    () => assertBlindSoilInputs({ protagonistId: 'taozi' }),
    /blind-soil-violation:protagonistId/
  );

  // 2. Two-step M6 lens drops routine arrival noise and preserves post-climax quiet aftermath!
  const lens = selectMomentsTwoStepLens({
    maxSelected: 3,
    moments: [
      { at: 500, placeId: 'coast', summary: 'arrive:taozi->coast' },
      { at: 540, placeId: 'coast', summary: 'arrived at coast' },
      { at: 620, placeId: 'old_lane', summary: '阵雨突至，三个人在旧书店檐下搭手抢救受潮旧书箱 (collab_salvage)', salience: 3 },
      { at: 700, placeId: 'coast', summary: 'waited' },
      { at: 1520, placeId: 'old_lane', summary: '雨后次日清晨放晴，旧书店门口安静晾晒着微潮木架，茶壶温在炉边 (aftermath)', salience: 1 },
    ],
  });
  assert.equal(lens.selectedMoments.length, 2);
  assert.ok(lens.selectedMoments.some((m) => m.at === 620), 'climax rescue turn must be selected');
  assert.ok(lens.selectedMoments.some((m) => m.at === 1520), 'post-climax quiet aftermath must be preserved');
  assert.ok(lens.audit.some((a) => !a.selected && a.reason.includes('routine_arrival_or_idle_filler')));

  // Verify offline M6 attaches selectionAudit automatically in living_v2
  const world = createMinimalLivingGenesis({ seed: 'zero-input-living-v2', initialAt: 480, startSeason: 'spring' });
  const m6Out = await runM6NarrationAndShots({
    tables: world.tables,
    at: 480,
    moments: [
      { at: 480, placeId: 'room', motifKey: 'desk_morning', summary: '清晨书桌边的微光' },
    ],
  });
  assert.ok(Array.isArray(m6Out.output.selectionAudit));

  // 3. Zero-User-Input Multi-Day Autonomous Ecology Run:
  // ZERO user drawAndGrant calls -> blind Markov weather shifts, frontiers self-discover,
  // 3+ distinct residents emerge with ZERO hardcoded folding_stool, staggered schedules, and active bottleneck assists!
  const compiler = new PotentialCompiler();
  const weatherHistory = new Set<string>();
  let totalAssists = 0;

  for (let step = 0; step < 14; step++) {
    world.stepUntilDecision(world.now + 360, { fastForwardQuietIntervals: true });
    const rep = await stepAutonomousEcology(world, compiler, {
      allowLlmCompile: false,
      forceFrontierCheck: step % 4 === 1,
    });
    const curWeather = world.tables.getRecord<{ weather?: string }>('substrate:weather')?.weather ?? 'clear';
    weatherHistory.add(curWeather);
    totalAssists += rep.bottleneckAssistsOpened?.length ?? 0;
  }

  const allEntities = world.tables.listGroup<EntityState>('entities:all');
  const foldingStools = allEntities.filter((e) => e.kind === 'folding_stool');
  assert.equal(
    foldingStools.length,
    0,
    'Doc 32 §5.2 zero-Goodhart rule: living_v2 autonomous ecology must spawn ZERO hardcoded folding_stool props'
  );

  const personalGears = allEntities.filter((e) => e.tags?.includes('resident_gear'));
  const emergedPeople = allEntities.filter((e) => e.tags?.includes('emerged_resident'));
  assert.ok(emergedPeople.length >= 3, `expected >= 3 emerged residents with zero user input, got ${emergedPeople.length}`);
  assert.equal(
    new Set(personalGears.map((g) => g.kind)).size,
    personalGears.length,
    'each emerged resident in small cast must carry a distinct iceberg-derived personal prop kind'
  );

  const routineIds = world.tables.getRecord<string[]>('registry:routineIds') ?? [];
  const emergedRoutines = routineIds
    .map((id) => world.tables.getRecord<RoutineWindow>(`routine:${id}`))
    .filter((r): r is RoutineWindow => Boolean(r && r.actorId !== 'taozi'));
  const uniqueStartMinutes = new Set(emergedRoutines.map((r) => r.startMinuteOfDay));
  assert.ok(
    uniqueStartMinutes.size >= 2,
    `residents must not share uniform 07:00 start times; got ${[...uniqueStartMinutes].join(',')}`
  );

  const drainTasks = emergedPeople
    .map((p) => world.tables.getRecord<{ intervalTicks?: number }>(`proc:eco_enthusiasm_${p.id}`))
    .filter(Boolean);
  const uniqueDrainIntervals = new Set(drainTasks.map((t) => t?.intervalTicks));
  assert.ok(
    uniqueDrainIntervals.size >= 2,
    `residents must not march on a uniform 2880-tick retirement pendulum; got ${[...uniqueDrainIntervals].join(',')}`
  );

  assert.ok(weatherHistory.size >= 2, `blind Markov climate should vary organically across 3.5 days, saw ${[...weatherHistory].join(',')}`);
  assert.ok(
    totalAssists >= 1 || listConcurrentProcesses(world.tables).length >= 2,
    'zero-user-input world must self-propel multi-slot activities and bottleneck assist hooks'
  );

  // Verify calendar waves shift across prep -> peak -> aftermath
  const waveStatuses = new Set<string>();
  for (let day = 1; day <= 28; day++) {
    const cal = getCalendarAt(world.tables, day * 1440 + 600);
    waveStatuses.add(evaluateCalendarWaveAt(world.seed, cal).phase);
  }
  assert.deepEqual(
    ['aftermath', 'peak', 'prep', 'quiet'].every((p) => waveStatuses.has(p)),
    true,
    'seasonal calendar soil must exhibit prep, peak, aftermath, and quiet phases'
  );
  void advanceBlindClimateSoil;
  void ScheduledTask_unused;
});

const ScheduledTask_unused: ScheduledTask | null = null;
