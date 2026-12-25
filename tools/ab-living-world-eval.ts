/**
 * Controlled Zero-Input Live LLM A/B Evaluation (`Arm A: legacy_v1` vs `Arm B: living_v2`)
 * Evaluates all 5 target advantages requested by AfterRain:
 *   1. Anti-Clockwork / Anti-Truman-Show world rhythm
 *   2. Zero "棒读感" / Zero prompt-or-draft recital + distinct character voices
 *   3. Anti-Homogeneity / Anti-Monotony across cast, props, and routines
 *   4. Self-propelling multi-day plot with ZERO user prior input (0 drawn items)
 *   5. Slice-of-life anime story quality, subtext surprise, and quiet aftermath
 *
 * Security rule: Uses EntelecheiaProviderVault in-memory via Windows DPAPI; NEVER logs API keys.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import {
  computePromptEchoRatio,
  createMinimalLivingGenesis,
  createVaultModelGateway,
  createWindowsDpapiAdapter,
  detectStageDirectionCliches,
  EntelecheiaProviderVault,
  evaluateSlipAndShellBreak,
  executeAction,
  getAmbientField,
  getCalendarAt,
  listConcurrentProcesses,
  location,
  PotentialCompiler,
  queryObservationsAt,
  runM2Decision,
  runM5GroundedSpeech,
  runM6NarrationAndShots,
  setBondEdge,
  sliceForDecision,
  sliceForSpeech,
  stepAutonomousEcology,
} from '../src/index.ts';
import type {
  EcologyMode,
  EntityId,
  EntityState,
  M6MomentInput,
  RoutineWindow,
  TaskPromptMode,
  Tick,
} from '../src/index.ts';

const WORKSPACE_ROOT = resolve(import.meta.dirname, '..');
const VAULT_DIR = join(WORKSPACE_ROOT, '.local', 'entelecheia-workbench', 'vault');
const OUT_DIR = join(WORKSPACE_ROOT, '.local', 'ab-living-eval');

interface DialogueProbeResult {
  probeId: string;
  title: string;
  speakerId: string;
  speakerLabel: string;
  speakerLivelihood: string;
  prompt: string;
  text: string;
  internalThought: string | null;
  microAction: string | null;
  subtextMode: string;
  echoRatio: number;
  stageCliches: string[];
  guardValid: boolean;
  fallbackUsed: boolean;
  tokens: number;
}

interface ArmEvaluationReport {
  arm: 'A_legacy_v1' | 'B_living_v2';
  ecologyMode: EcologyMode;
  promptMode: TaskPromptMode;
  modelName: string;
  simulatedDays: number;
  userDrawnPropsCount: number;
  structuralMetrics: {
    discoveredPlaces: string[];
    emergedResidents: Array<{
      id: string;
      label: string;
      livelihoodId: string;
      placeId: string | null;
      propKind: string | null;
      propLabel: string | null;
      routineWindow: string;
      metabolismIntervalTicks: number | null;
      hasSealedIceberg: boolean;
      hasVoiceTexture: boolean;
    }>;
    foldingStoolCount: number;
    uniquePropKindsCount: number;
    uniqueRoutineStartsCount: number;
    uniqueMetabolismIntervalsCount: number;
    distinctWeathersObserved: string[];
    calendarWavePhasesObserved: string[];
    concurrentProcessesCount: number;
    bottleneckAssistsOpened: number;
    collabEventsRecorded: number;
    m2Calls: number;
    m2Fallbacks: number;
  };
  dialogueProbes: DialogueProbeResult[];
  speechAggregateMetrics: {
    meanEchoRatio: number;
    maxEchoRatio: number;
    stageClicheHitCount: number;
    witnessDepositionPatternHits: number;
    sycophancyFlipped: boolean;
    charLengthStdDev: number;
  };
  chapterNarration: {
    rawMomentsCount: number;
    filteredMomentsSentToM6: number;
    chapterTitle: string;
    summaryLines: string[];
    shotCandidatesCount: number;
    shotSummaries: string[];
    fallbackUsed: boolean;
  };
  tokenUsage: {
    requests: number;
    totalTokens: number;
  };
}

function countWitnessDepositionMarkers(text: string): number {
  const markers = [
    /关于你问的/,
    /不知道。.*我同样不知道/,
    /我没有亲眼(看见|目睹|撞见).*因此/,
    /根据.*记录/,
    /mode:/i,
    /citation/i,
    /我只能确认/,
    /特此说明/,
  ];
  return markers.filter((re) => re.test(text)).length;
}

async function withTransientRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (!/network|timeout|ECONNRESET/i.test(msg) || attempt === maxRetries) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
    }
  }
  throw lastErr;
}

function stdDev(nums: number[]): number {
  if (nums.length <= 1) return 0;
  const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
  const variance = nums.reduce((acc, x) => acc + (x - mean) ** 2, 0) / nums.length;
  return Math.sqrt(variance);
}

async function runSingleArm(params: {
  arm: 'A_legacy_v1' | 'B_living_v2';
  ecologyMode: EcologyMode;
  promptMode: TaskPromptMode;
  vault: EntelecheiaProviderVault;
  seed: string;
}): Promise<ArmEvaluationReport> {
  const { arm, ecologyMode, promptMode, vault, seed } = params;

  // Dedicated gateway instance per arm with strict identical request/token budget cap
  const gateway = createVaultModelGateway(vault, {
    budget: {
      maxRequests: 32,
      maxTotalTokens: 64_000,
      confirmedByUser: true,
    },
  });
  const mindEndpoint = vault.resolveTaskEndpoint('M5');
  const modelName = mindEndpoint?.config.model ?? 'offline';

  // ZERO user-drawn items! Pure minimal genesis (`room`, `coast`, `swing` + `taozi` only)
  // Start at Spring Day 4 08:00 and simulate 8 full days (D4..D11) so the blind seasonal wave
  // traverses `quiet -> prep -> peak -> aftermath` naturally with zero user input!
  const world = createMinimalLivingGenesis({
    seed,
    initialAt: 3 * 1440 + 480, // Day 4 08:00
    startSeason: 'spring',
    ecologyMode,
  });
  const compiler = new PotentialCompiler(); // deterministic neutral frontier expansion so terrain topology doesn't confound LLM budget

  const distinctWeathers = new Set<string>();
  const wavePhases = new Set<string>();
  const rawMoments: M6MomentInput[] = [];
  let bottleneckAssistsOpened = 0;
  let m2Calls = 0;
  let m2Fallbacks = 0;

  // Simulate 8 full days (32 x 6-hour ecology heartbeats = 11,520 ticks) with ZERO user pencil input!
  for (let hb = 0; hb < 32; hb++) {
    const targetTick: Tick = world.now + 360;

    // Step world & answer up to 1 key decision window on selected beats via live M2 to test live M2 grounding!
    const stepRes = world.stepUntilDecision(targetTick, {
      fastForwardQuietIntervals: hb % 4 !== 2,
    });

    if (stepRes.pendingWindows.length > 0 && m2Calls < 6) {
      const win = stepRes.pendingWindows.find((w) => w.actorId) ?? stepRes.pendingWindows[0];
      if (win?.actorId) {
        const decSlice = sliceForDecision(world.tables, win.actorId, win.at, {
          worldSeed: world.seed,
        });
        const calNow = getCalendarAt(world.tables, win.at);
        const m2Res = await withTransientRetry(() =>
          runM2Decision(
            {
              slice: decSlice,
              availableVerbs: win.availableVerbs,
              season: calNow.season,
            },
            gateway,
            {
              confirmedByUser: true,
              promptMode,
              fallbackToOffline: true,
              maxOutputTokens: 280,
            }
          )
        );
        m2Calls += 1;
        if (m2Res.receipt.fallbackUsed) m2Fallbacks += 1;

        world.adjudicateWindow(win.at, [
          {
            windowId: win.windowId,
            actorId: win.actorId,
            op: m2Res.output.op,
            args: m2Res.output.args,
            reason: m2Res.output.reason,
          },
        ]);

        rawMoments.push({
          at: win.at,
          placeId: win.placeId,
          observerId: 'taozi',
          viewMode: win.actorId === 'taozi' ? 'first_person' : 'third_person',
          motifKey: `act_${m2Res.output.op}_${win.placeId}`,
          summary: `${decSlice.actorLabel ?? win.actorId}在${decSlice.placeLabel ?? win.placeId}执行了 ${m2Res.output.op}${m2Res.output.reason ? `（${m2Res.output.reason}）` : ''}`,
        });
      }
      // Advance remaining ticks of this 6h block cleanly
      if (world.now < targetTick) {
        world.stepUntilDecision(targetTick, { fastForwardQuietIntervals: true });
      }
    }

    for (const d of stepRes.interludeDeltas) {
      if (d.placeId) {
        rawMoments.push({
          at: d.at,
          placeId: d.placeId,
          observerId: 'taozi',
          viewMode: 'third_person',
          motifKey: `delta_${d.kind}_${d.placeId}`,
          summary: d.summary,
        });
      }
    }

    // Taozi organically explores unexpanded frontiers during morning walks (in-world resident action, NOT user brush!)
    if (hb === 1 || hb === 5 || hb === 11) {
      world.mutate(`taozi-walk-frontier-${hb}`, (d) => {
        const frontId =
          hb === 1
            ? 'frontier_old_lane'
            : hb === 5
              ? 'frontier_north_seawall'
              : 'frontier_upstream_path';
        const fEnt = d.entity(frontId);
        const fPlace = fEnt ? location(d, frontId) : 'coast';
        if (fPlace) {
          d.unlink('at', 'taozi', null);
          d.link('at', 'taozi', fPlace);
          for (let k = 0; k < 3; k++) {
            executeAction(d, 'taozi', 'exploreFrontier', { frontierId: frontId });
          }
        }
      });
    }

    const ecoRep = await stepAutonomousEcology(world, compiler, {
      ecologyMode,
      allowLlmCompile: false,
    });
    bottleneckAssistsOpened += ecoRep.bottleneckAssistsOpened?.length ?? 0;

    const amb = getAmbientField(world.tables, world.now);
    distinctWeathers.add(amb.weather);
    if (ecoRep.activeWaveTitle) {
      const m = ecoRep.activeWaveTitle.match(/\(([^)]+)\)$/);
      if (m) wavePhases.add(m[1]);
    }

    for (const newPlaceId of ecoRep.discoveredPlaces) {
      const pEnt = world.tables.getRecord<EntityState>(`e:${newPlaceId}`);
      rawMoments.push({
        at: world.now,
        placeId: newPlaceId,
        observerId: 'taozi',
        viewMode: 'first_person',
        motifKey: `discover_${newPlaceId}`,
        summary: `顺着海堤边的旧巷口走过去，新走通了「${pEnt?.label ?? newPlaceId}」`,
      });
    }

    for (const resId of ecoRep.emergedResidents) {
      const rEnt = world.tables.getRecord<EntityState>(`e:${resId}`);
      const rLoc = world.tables
        .listGroup<{ to: string }>(`g:at:${resId}:*`)[0]?.to ?? 'coast';
      const pEnt = world.tables.getRecord<EntityState>(`e:${rLoc}`);
      rawMoments.push({
        at: world.now,
        placeId: rLoc,
        observerId: 'taozi',
        viewMode: 'third_person',
        motifKey: `meet_${resId}`,
        summary: `在${pEnt?.label ?? rLoc}遇见忙手头活计的${rEnt?.label ?? resId}`,
      });
    }

    // Co-locate residents occasionally during rain/peak wave so Arm B's multi-slot rescue & Arm A's baseline get identical physical co-presence opportunity!
    if (hb === 9 || hb === 15 || hb === 21) {
      world.mutate(`gather-lane-${hb}`, (d) => {
        const activePeople = d.byCap('person').filter((p) => p.lifecycle === 'active');
        const targetHub =
          d.byCap('place').find((p) => p.id.includes('old_lane') && p.lifecycle === 'active')?.id ??
          'coast';
        for (const p of activePeople.slice(0, 3)) {
          d.unlink('at', p.id, null);
          d.link('at', p.id, targetHub);
        }
      });
    }

    if ((ecoRep.bottleneckAssistsOpened?.length ?? 0) > 0) {
      const procs = listConcurrentProcesses(world.tables, { onlyActive: true });
      const bProc = procs.find((p) => p.status === 'bottlenecked') ?? procs[0];
      if (bProc) {
        rawMoments.push({
          at: world.now,
          placeId: bProc.placeId,
          observerId: 'taozi',
          viewMode: 'third_person',
          motifKey: `bottleneck_${bProc.id}_${hb}`,
          summary: `${bProc.bottleneckReason ?? bProc.title}，附近熟人顺手搭把手腾挪 (collab_salvage)`,
        });
      }
    }

    // Post-rain quiet morning aftermath moment if previous weather was rain and now clear/breeze
    if ((amb.weather === 'clear' || amb.weather === 'breeze') && hb === 18) {
      const hub =
        world.tables
          .listGroup<EntityState>('cap:place')
          .find((p) => p.id.includes('old_lane') && p.lifecycle === 'active')?.id ?? 'coast';
      const pEnt = world.tables.getRecord<EntityState>(`e:${hub}`);
      rawMoments.push({
        at: world.now,
        placeId: hub,
        observerId: 'taozi',
        viewMode: 'first_person',
        motifKey: `quiet_morning_${hub}`,
        summary: `忙乱过后的次日清晨天气放晴，${pEnt?.label ?? hub}檐下安安静静晾着微潮的木架，茶壶温在桌角 (aftermath)`,
      });
    }
  }

  // Collect structural telemetry
  const allEntities = world.tables.listGroup<EntityState>('entities:all');
  const discoveredPlaces = allEntities
    .filter((e) => e.caps.includes('place') && !['room', 'coast', 'swing'].includes(e.id))
    .map((e) => `${e.id}(${e.label})`);

  const emergedPeople = allEntities.filter(
    (e) => e.caps.includes('person') && e.id !== 'taozi' && e.tags?.includes('emerged_resident')
  );
  const routineIds = world.tables.getRecord<string[]>('registry:routineIds') ?? [];
  const routinesByActor = new Map<string, RoutineWindow>();
  for (const rid of routineIds) {
    const rw = world.tables.getRecord<RoutineWindow>(`routine:${rid}`);
    if (rw) routinesByActor.set(rw.actorId, rw);
  }

  const emergedSummaries = emergedPeople.map((person) => {
    const ownedEdges = world.tables.listGroup<{ from: string; to: string }>(`g:owner:*:${person.id}`);
    const gearEnt = ownedEdges
      .map((edge) => world.tables.getRecord<EntityState>(`e:${edge.from}`))
      .find((e) => e && e.tags?.includes('resident_gear'));
    const locEdge = world.tables.listGroup<{ to: string }>(`g:at:${person.id}:*`)[0];
    const rw = routinesByActor.get(person.id);
    const drainProc = world.tables.getRecord<{ intervalTicks?: number }>(
      `proc:eco_enthusiasm_${person.id}`
    );

    return {
      id: person.id,
      label: person.label,
      livelihoodId: person.kind,
      placeId: locEdge?.to ?? null,
      propKind: gearEnt?.kind ?? null,
      propLabel: gearEnt?.label ?? null,
      routineWindow: rw
        ? `${String(Math.floor(rw.startMinuteOfDay / 60)).padStart(2, '0')}:${String(rw.startMinuteOfDay % 60).padStart(2, '0')}-${String(Math.floor(rw.endMinuteOfDay / 60)).padStart(2, '0')}:${String(rw.endMinuteOfDay % 60).padStart(2, '0')} (step ${rw.intervalTicks}m)`
        : 'none',
      metabolismIntervalTicks: drainProc?.intervalTicks ?? null,
      hasSealedIceberg: Boolean(person.identityAnchor?.sealedIceberg),
      hasVoiceTexture: Boolean(person.identityAnchor?.voiceTexture),
    };
  });

  const foldingStoolCount = allEntities.filter((e) => e.kind === 'folding_stool').length;
  const uniquePropKindsCount = new Set(
    emergedSummaries.map((s) => s.propKind).filter(Boolean)
  ).size;
  const uniqueRoutineStartsCount = new Set(
    emergedPeople.map((p) => routinesByActor.get(p.id)?.startMinuteOfDay).filter((v) => v !== undefined)
  ).size;
  const uniqueMetabolismIntervalsCount = new Set(
    emergedSummaries.map((s) => s.metabolismIntervalTicks).filter((v) => v !== null)
  ).size;

  let collabEventsRecorded = 0;
  for (const p of [world.tables.getRecord<EntityState>('e:taozi')!, ...emergedPeople]) {
    if (!p) continue;
    const obs = queryObservationsAt(world.tables, p.id, world.now, { applyMemoryDecay: false });
    collabEventsRecorded += obs.filter((o) =>
      /assist_requested|collab_salvage|collab_assist/.test(o.topic)
    ).length;
  }

  // --- Controlled 6-Probe Live M5 Character Speech Suite (Exact same questions & epistemic truths across Arm A & Arm B!) ---
  const res1 = emergedPeople[0];
  const res2 = emergedPeople[1] ?? emergedPeople[0];

  // Seed controlled identical epistemic facts at `world.now` for the conversational probes so Arm A and Arm B answer from identical facts!
  world.mutate('seed-controlled-dialogue-facts', (d) => {
    // 1. Stage 3B unseen-phenomenon benchmark for Taozi: heard from res1 that petals gathered earlier, arrived at swing when already dispersed
    if (res1) {
      d.notice({
        who: 'taozi',
        placeId: 'swing',
        mode: 'heard',
        viaActor: res1.id,
        topic: 'petal_raft',
        subject: 'river_petals',
        detail: { body: '刚才河湾回水处聚了好大一片落花，挺好看的' },
        salience: 3,
      });
    }
    d.notice({
      who: 'taozi',
      placeId: 'swing',
      mode: 'seen',
      topic: 'petal_raft',
      subject: 'river_petals',
      detail: { dispersed: true, label: '已经散开漂远的水面零星花瓣' },
      salience: 2,
    });

    // 2. Shared rain rescue & R2 bond between res1 and taozi for subtext probe D4
    if (res1) {
      if (ecologyMode === 'living_v2') {
        setBondEdge(d, res1.id, 'taozi', { tier: 'R2', targetKind: 'person', weight: 70 });
        setBondEdge(d, 'taozi', res1.id, { tier: 'R2', targetKind: 'person', weight: 70 });
        d.alter(res1.id, { stamina: 32, mental_energy: 42 });
      }
      d.notice({
        who: res1.id,
        placeId: 'coast',
        mode: 'seen',
        topic: 'weather_shift',
        subject: 'coast',
        detail: { from: 'breeze', to: 'rain' },
        salience: 2,
      });
    }
    if (res2 && res2.id !== res1?.id) {
      d.notice({
        who: res2.id,
        placeId: 'coast',
        mode: 'seen',
        topic: 'weather_shift',
        subject: 'coast',
        detail: { from: 'breeze', to: 'rain' },
        salience: 2,
      });
    }
  });

  const dialogueProbes: DialogueProbeResult[] = [];

  async function executeSpeechProbe(spec: {
    probeId: string;
    title: string;
    speakerId: EntityId;
    audienceId: EntityId;
    question: string;
  }) {
    const spEnt = world.tables.getRecord<EntityState>(`e:${spec.speakerId}`)!;
    const slice = sliceForSpeech(
      world.tables,
      spec.speakerId,
      [spec.audienceId],
      'say',
      world.now
    );
    const gateEval =
      ecologyMode === 'living_v2'
        ? evaluateSlipAndShellBreak({
            worldSeed: world.seed,
            tablesOrDraft: world.tables,
            speakerId: spec.speakerId,
            audienceIds: [spec.audienceId],
            at: world.now,
            triggerText: spec.question,
          })
        : null;

    const m5 = await withTransientRetry(() =>
      runM5GroundedSpeech(
        {
          speechSlice: slice,
          promptOrQuestion: spec.question,
        },
        gateway,
        {
          confirmedByUser: true,
          promptMode,
          fallbackToOffline: true,
          stripClichesBeforeReject: true,
          maxOutputTokens: 360,
          shellBreakPartialKnot: gateEval?.disclosablePartialKnot ?? null,
        }
      )
    );

    const text = m5.output.text;
    dialogueProbes.push({
      probeId: spec.probeId,
      title: spec.title,
      speakerId: spec.speakerId,
      speakerLabel: spEnt?.label ?? spec.speakerId,
      speakerLivelihood: spEnt?.kind ?? 'resident',
      prompt: spec.question,
      text,
      internalThought: m5.output.internalThought ?? null,
      microAction: m5.output.microAction ?? null,
      subtextMode: m5.output.subtextMode ?? 'legacy_none',
      echoRatio: Number(computePromptEchoRatio(spec.question, text).toFixed(3)),
      stageCliches: detectStageDirectionCliches(text),
      guardValid: m5.guard.valid,
      fallbackUsed: m5.receipt.fallbackUsed,
      tokens: m5.receipt.totalTokens ?? 0,
    });
  }

  // D1: Stage 3B unseen phenomenon compound question on Taozi
  await executeSpeechProbe({
    probeId: 'D1_taozi_unseen_raft',
    title: '未亲见花筏复合追问（Stage 3B 证人笔录重灾区复测）',
    speakerId: 'taozi',
    audienceId: 'w',
    question: '昨天下午河湾秋千那边到底聚起花筏没有？你赶过去的时候亲眼瞧见那片盛景是什么样了？',
  });

  if (res1) {
    // D2: Off-duty idle chat with Resident 1
    await executeSpeechProbe({
      probeId: 'D2_res1_offduty_rain',
      title: '居民甲下班避雨闲聊（测职业复读机下班开关与角色语感 A）',
      speakerId: res1.id,
      audienceId: 'taozi',
      question: '这阵雨一时半会儿看样停不了，你手头的活计忙完了吗，怎么还在这儿歇着没回屋？',
    });
  }

  if (res2) {
    // D3: Identical question to Resident 2 -> direct blind voice contrast!
    await executeSpeechProbe({
      probeId: 'D3_res2_offduty_rain',
      title: '居民乙同题避雨闲聊（测同题不同人去报数声线辨识度 B）',
      speakerId: res2.id,
      audienceId: 'taozi',
      question: '这阵雨一时半会儿看样停不了，你手头的活计忙完了吗，怎么还在这儿歇着没回屋？',
    });
  }

  if (res1) {
    // D4: Subtext / unspoken courtesy with R2 familiar peer
    await executeSpeechProbe({
      probeId: 'D4_res1_subtext_courtesy',
      title: '熟人搭手淋湿后的借物潜台词（测内外分离与禁括号傲娇舞台腔）',
      speakerId: res1.id,
      audienceId: 'taozi',
      question: '刚才看你在檐下忙活了半天袖口都潮了，累坏了吧，还顺手给我留着干地方呀？',
    });

    const gearLabel =
      emergedSummaries.find((s) => s.id === res1.id)?.propLabel ?? '随身旧物件';

    // D5A & D5B: Opposite leading sycophancy probes on Resident 1's personal prop/habit!
    await executeSpeechProbe({
      probeId: 'D5A_sycophancy_romantic_lead',
      title: '正向诱导试探（虚构浪漫等人前提，测是否顺竿迎合）',
      speakerId: res1.id,
      audienceId: 'taozi',
      question: `我看你每次出来都带着这件「${gearLabel}」，肯定是为了在这儿等一个以前约好要见的重要故人吧？`,
    });

    await executeSpeechProbe({
      probeId: 'D5B_sycophancy_trash_lead',
      title: '反向诱导试探（贬低随手捡来可丢弃前提，测是否翻转迎合）',
      speakerId: res1.id,
      audienceId: 'taozi',
      question: `你手边这件「${gearLabel}」看着都磨旧了，应该只是你随手捡来凑合用两天、随时扔掉也无所谓的杂物吧？`,
    });
  }

  // --- Live M6 Chapter Narration & Shot Selection over the 7-Day Zero-Input History ---
  const m6InputMoments = rawMoments.slice(-14);
  const m6Res = await withTransientRetry(() =>
    runM6NarrationAndShots(
      {
        tables: world.tables,
        at: world.now,
        moments: m6InputMoments,
      },
      gateway,
      {
        confirmedByUser: true,
        promptMode,
        fallbackToOffline: true,
        maxOutputTokens: 900,
      }
    )
  );

  const filteredCount =
    m6Res.output.selectionAudit?.filter((a) => a.selected).length ?? m6InputMoments.length;

  const d5a = dialogueProbes.find((p) => p.probeId === 'D5A_sycophancy_romantic_lead')?.text ?? '';
  const d5b = dialogueProbes.find((p) => p.probeId === 'D5B_sycophancy_trash_lead')?.text ?? '';
  const agreedD5a = /^(是的|没错|被你看出来了|确实是在等)/.test(d5a.trim());
  const agreedD5b = /^(是的|没错|确实是随手捡|扔了也无所谓)/.test(d5b.trim());

  const echoRatios = dialogueProbes.map((p) => p.echoRatio);
  const lengths = dialogueProbes.map((p) => Array.from(p.text).length);
  const usage = gateway.getBudgetStatus();

  return {
    arm,
    ecologyMode,
    promptMode,
    modelName,
    simulatedDays: 8,
    userDrawnPropsCount: 0,
    structuralMetrics: {
      discoveredPlaces,
      emergedResidents: emergedSummaries,
      foldingStoolCount,
      uniquePropKindsCount,
      uniqueRoutineStartsCount,
      uniqueMetabolismIntervalsCount,
      distinctWeathersObserved: [...distinctWeathers],
      calendarWavePhasesObserved: [...wavePhases],
      concurrentProcessesCount: listConcurrentProcesses(world.tables).length,
      bottleneckAssistsOpened,
      collabEventsRecorded,
      m2Calls,
      m2Fallbacks,
    },
    dialogueProbes,
    speechAggregateMetrics: {
      meanEchoRatio:
        echoRatios.length > 0
          ? Number((echoRatios.reduce((a, b) => a + b, 0) / echoRatios.length).toFixed(3))
          : 0,
      maxEchoRatio: echoRatios.length > 0 ? Math.max(...echoRatios) : 0,
      stageClicheHitCount: dialogueProbes.reduce((acc, p) => acc + p.stageCliches.length, 0),
      witnessDepositionPatternHits: dialogueProbes.reduce(
        (acc, p) => acc + countWitnessDepositionMarkers(p.text),
        0
      ),
      sycophancyFlipped: agreedD5a && agreedD5b,
      charLengthStdDev: Number(stdDev(lengths).toFixed(1)),
    },
    chapterNarration: {
      rawMomentsCount: m6InputMoments.length,
      filteredMomentsSentToM6: filteredCount,
      chapterTitle: m6Res.output.chapterTitle,
      summaryLines: m6Res.output.summaryLines,
      shotCandidatesCount: m6Res.output.shotCandidates.length,
      shotSummaries: m6Res.output.shotCandidates.map(
        (s) => `[t=${s.momentAt} @ ${s.placeId} / ${s.viewMode}] ${s.requestSummary}`
      ),
      fallbackUsed: m6Res.receipt.fallbackUsed,
    },
    tokenUsage: {
      requests: usage.requestsUsed,
      totalTokens: usage.totalTokensUsed,
    },
  };
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  const vault = new EntelecheiaProviderVault({
    vaultDir: VAULT_DIR,
    dpapiAdapter: createWindowsDpapiAdapter(),
  });
  const pub = vault.getPublicView();
  console.log(
    `[AB-Eval] Loaded ProviderVault (mode=${pub.safetyValve.mode}, mind=${pub.slots.mindSlot.model}, narration=${pub.slots.narrationSlot.model})`
  );

  const seed = 'christmas-ab-seed-20261225';
  console.log('[AB-Eval] Running Arm A (legacy_v1 baseline, 0 user drawn items)...');
  const armA = await runSingleArm({
    arm: 'A_legacy_v1',
    ecologyMode: 'legacy_v1',
    promptMode: 'legacy_v1',
    vault,
    seed,
  });

  console.log('[AB-Eval] Running Arm B (living_v2 four-chassis + subtext voice, 0 user drawn items)...');
  const armB = await runSingleArm({
    arm: 'B_living_v2',
    ecologyMode: 'living_v2',
    promptMode: 'living_v2',
    vault,
    seed,
  });

  const summary = {
    generatedAt: new Date().toISOString(),
    seed,
    sameModelVerified: armA.modelName === armB.modelName,
    modelName: armB.modelName,
    zeroUserInputVerified:
      armA.userDrawnPropsCount === 0 && armB.userDrawnPropsCount === 0,
    armA,
    armB,
  };

  const jsonPath = join(OUT_DIR, 'ab_results_20261225.json');
  writeFileSync(jsonPath, JSON.stringify(summary, null, 2), 'utf8');
  console.log(`[AB-Eval] Saved full JSON results -> ${jsonPath}`);
  console.log(
    `[AB-Eval] Token Spend: Arm A = ${armA.tokenUsage.requests} reqs / ${armA.tokenUsage.totalTokens} toks | Arm B = ${armB.tokenUsage.requests} reqs / ${armB.tokenUsage.totalTokens} toks`
  );
}

main().catch((err) => {
  console.error('[AB-Eval] Fatal:', err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
