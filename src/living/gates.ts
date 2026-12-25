import type {
  BondTier,
  EdgeMedia,
  EntityId,
  EntityState,
  M6SelectionAuditEntry,
  ObservationRecord,
  RouteSpec,
  ScarcityVector,
  SealedIcebergKernel,
  SpeechCitation,
  Tick,
} from '../types.ts';
import type { SpeechViewSlice, VisibleEntitySummary } from '../epistemic/index.ts';
import { copy, demand, Draft, hash, isValidEntityId, location, Tables } from '../kernel/index.ts';
import { connectPlaces } from '../registry/index.ts';
import { MotifCooldownLedger } from '../models/guards.ts';
import { bondTierRank, getBondTier } from './iceberg-bond.ts';
import { readActorScarcities } from './scarcity-processes.ts';

// --- 1. Spatial Edge Media (`walk / sight / sound`, Doc 32 §3.3 & T5) ---

export function connectSpatialMediaEdge(
  draft: Draft,
  input: {
    id?: string;
    from: EntityId;
    to: EntityId;
    travelTicks?: number;
    media: EdgeMedia[];
    bidirectional?: boolean;
  }
): RouteSpec {
  demand(input.media.length > 0, 'empty-edge-media');
  const canWalk = input.media.includes('walk');
  if (canWalk) {
    const created = connectPlaces(draft, {
      ...(input.id ? { id: input.id } : {}),
      from: input.from,
      to: input.to,
      travelTicks: input.travelTicks ?? 4,
      bidirectional: input.bidirectional ?? false,
      mode: `media:${input.media.join('+')}`,
    });
    const withMedia: RouteSpec = { ...created, media: [...input.media] };
    draft.write(`route:${created.id}`, withMedia);
    return withMedia;
  }

  // Non-traversable sensory edge (e.g. `['sound']` window/doorway leak without room entry!)
  const edgeId = input.id ?? `media_${input.from}_${input.to}`;
  demand(isValidEntityId(edgeId), `invalid-media-edge-id:${edgeId}`);
  const spec: RouteSpec = {
    id: edgeId,
    from: input.from,
    to: input.to,
    travelTicks: input.travelTicks ?? 1,
    mode: `sensory:${input.media.join('+')}`,
    blocked: true, // blocks walk traversal while carrying acoustic/visual medium!
    media: [...input.media],
  };
  draft.write(`living:media_edge:${edgeId}`, spec);
  draft.link('acoustic', input.from, input.to, { media: [...input.media], edgeId });
  if (input.bidirectional) {
    draft.link('acoustic', input.to, input.from, { media: [...input.media], edgeId });
  }
  return spec;
}

/**
 * Propagates a spoken line across any outgoing `'sound'`-enabled acoustic edge from `insidePlaceId`
 * to `outsidePlaceId` (`T5`: listener outside window overhears a partial half-sentence WITHOUT
 * entering the room and WITHOUT inside speakers knowing someone passed outside!).
 */
export function propagateAcousticOverhear(
  draft: Draft,
  params: {
    insidePlaceId: EntityId;
    speakerId: EntityId;
    fullUtterance: string;
    topic?: string;
    salience?: number;
  }
): ObservationRecord[] {
  const acousticLinks = draft.links('acoustic', params.insidePlaceId, null);
  if (acousticLinks.length === 0) return [];

  // Truncate to a realistic partial overheard fragment (tail/middle clause) due to window attenuation
  const clauses = params.fullUtterance
    .split(/[，。；！？,.;!?]/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 3);
  const partialSnippet =
    clauses.length >= 2
      ? `……${clauses[clauses.length - 1]}`
      : `……${params.fullUtterance.slice(Math.floor(params.fullUtterance.length / 3))}`;

  const recorded: ObservationRecord[] = [];
  for (const edge of acousticLinks) {
    const media = Array.isArray(edge.meta?.media) ? (edge.meta.media as string[]) : ['sound'];
    if (!media.includes('sound')) continue;
    const canSeeInside = media.includes('sight');
    const outsidePlaceId = edge.to;

    for (const listener of draft.byCap('person')) {
      if (listener.lifecycle !== 'active' || listener.id === params.speakerId) continue;
      if (location(draft, listener.id) !== outsidePlaceId) continue;

      const obs = draft.notice({
        who: listener.id,
        placeId: outsidePlaceId,
        mode: 'heard',
        topic: params.topic ?? 'overheard_snippet',
        subject: params.speakerId,
        aspect: canSeeInside ? 'doorway_seen_and_heard' : 'window_sound_only',
        viaActor: params.speakerId,
        detail: {
          partialSnippet,
          fromInsidePlaceId: params.insidePlaceId,
          overheardOutsideWithoutEntry: !canSeeInside,
        },
        salience: params.salience ?? 3,
      });
      recorded.push(obs);
    }
  }
  return recorded;
}

// --- 2. Inbound Lossy Perception Gate with Occupational "Off-Duty Switch" (Doc 32 §3.3) ---

export interface InboundPerceptionContext {
  isBottleneckOrTroubleshooting?: boolean;
  hasAnomalousPhysicalTrace?: boolean;
  isHelpingRescue?: boolean;
  weather?: string;
  temperatureC?: number;
  bucket?: 'work' | 'autonomous';
}

export function isSpecialistLensAwake(
  actor: EntityState | null | undefined,
  context: InboundPerceptionContext
): boolean {
  if (!actor) return false;
  if (
    context.isBottleneckOrTroubleshooting ||
    context.hasAnomalousPhysicalTrace ||
    context.isHelpingRescue
  ) {
    return true;
  }
  const act = typeof actor.v.currentActivity === 'string' ? actor.v.currentActivity : '';
  return act.startsWith('collab:') || act.includes('salvage') || act.includes('bottleneck');
}

function describePhysicalEntityHumanly(
  ent: Pick<VisibleEntitySummary, 'label' | 'kind' | 'caps' | 'v'>,
  specialistAwake: boolean
): string {
  const parts: string[] = [ent.label];
  const water = typeof ent.v.water === 'number' ? ent.v.water : 0;
  const warmth = typeof ent.v.warmth === 'number' ? ent.v.warmth : null;
  const viability = typeof ent.v.viability === 'number' ? ent.v.viability : null;

  if (water >= 3) parts.push('淋得湿透、边角还在往下渗水');
  else if (water > 0) parts.push('表面带着微潮水汽');

  if (warmth !== null) {
    if (warmth >= 55) parts.push('摸着还热乎烫手');
    else if (warmth >= 32) parts.push('余温刚好温手');
    else if (warmth <= 5) parts.push('冰凉沁手');
  }

  if (specialistAwake) {
    if (typeof ent.v.limit === 'number' && ent.caps.includes('surface')) {
      parts.push(
        ent.v.limit >= 12 ? '台面承重稳当、能托住重物' : '支架偏单薄、压重物容易晃'
      );
    }
    if (viability !== null && viability <= 35) {
      parts.push('铺面货架显得有些吃紧冷清');
    }
  }

  return parts.join('（') + (parts.length > 1 ? '）' : '');
}

export interface ProjectedPerceptionSummary {
  specialistLensActive: boolean;
  bodyAndMoodFeel: string;
  offDutyFocus: string;
  sensorySceneLines: string[];
  somaticImpulse: string | null;
}

/**
 * Translates raw engine numbers (`area`, `limit`, `stamina`, `mental_energy`, `viability`)
 * into grounded human sensory impressions, keeping occupational jargon OFF when idle!
 */
export function projectInboundPerception(params: {
  actor: EntityState | null;
  visibleEntities: VisibleEntitySummary[];
  scarcities: ScarcityVector;
  context: InboundPerceptionContext;
  triggerText?: string;
}): ProjectedPerceptionSummary {
  const { actor, visibleEntities, scarcities, context, triggerText = '' } = params;
  const specialistActive = isSpecialistLensAwake(actor, context);
  const voice = actor?.identityAnchor?.voiceTexture;
  const iceberg = actor?.identityAnchor?.sealedIceberg;

  const bodyFeels: string[] = [];
  if (scarcities.stamina <= 30) bodyFeels.push('腿脚有些发沉，想找个干爽地方歇口气');
  else if (scarcities.stamina >= 75) bodyFeels.push('手脚轻快有精神');

  if (scarcities.mentalEnergy <= 30) {
    bodyFeels.push('脑子有点转不动，只想挑最要紧的一两句应付，没心思寒暄长篇大论');
  } else if (scarcities.timeSlack <= 25) {
    bodyFeels.push('手头还惦记着截止钟点，说话做事得抓紧');
  } else {
    bodyFeels.push('眼下不赶时间，心绪平缓松弛');
  }

  if (context.weather === 'rain') bodyFeels.push('空气潮闷带雨腥气，得留神随身怕湿的东西');
  else if (context.weather === 'frost') bodyFeels.push('风里透着冷意，指尖有点发僵');

  const quirks = voice?.offDutyQuirks ?? ['留心脚下路况与手头冷暖'];
  const offDutyFocus = specialistActive
    ? `正遇上现场棘手状况，本行经验被唤醒（留意受力、防潮或工序卡点）`
    : `下班/日常闲处状态（不挂职业标签、不报技术数字，只随普通人习惯留意：${quirks.slice(0, 2).join('、')}）`;

  // Low mentalEnergy shrinks perception bandwidth to top 2 entities; normal sees up to 5
  const maxVisible = scarcities.mentalEnergy <= 30 ? 2 : 5;
  const sensorySceneLines = visibleEntities
    .slice(0, maxVisible)
    .map((e) => describePhysicalEntityHumanly(e, specialistActive));

  // Unconscious / hidden somatic projection fires ONLY when trigger keywords appear in scene/question
  let somaticImpulse: string | null = null;
  if (iceberg) {
    const combinedCue = `${triggerText} ${sensorySceneLines.join(' ')}`;
    if (iceberg.triggerKeywords.some((kw) => kw.length >= 2 && combinedCue.includes(kw))) {
      somaticImpulse = iceberg.somaticProjection;
    }
  }

  return {
    specialistLensActive: specialistActive,
    bodyAndMoodFeel: bodyFeels.join('；'),
    offDutyFocus,
    sensorySceneLines,
    somaticImpulse,
  };
}

/**
 * Cue-associated memory recall (replaces blind recency-only sliding window):
 * Scores observations by cue overlap with `(audienceIds, currentPlaceId, promptOrQuestion, visibleItemIds)`.
 * When `mentalEnergy <= 30` (and NOT in host DSH `work` bucket — Doc 32 §5.1!), recall radius shrinks.
 */
export function recallCueAssociatedObservations(params: {
  observations: ObservationRecord[];
  cues: string[];
  mentalEnergy: number;
  maxCount?: number;
  exemptHostWork?: boolean;
}): ObservationRecord[] {
  const { observations, cues, mentalEnergy, exemptHostWork = false } = params;
  const baseLimit = params.maxCount ?? 10;
  const effectiveLimit =
    !exemptHostWork && mentalEnergy <= 28 ? Math.max(3, Math.floor(baseLimit / 2)) : baseLimit;

  const cleanCues = cues.map((c) => c.trim()).filter((c) => c.length >= 2);

  const scored = observations.map((obs) => {
    let score = obs.salience * 12;
    const hay = `${obs.subject} ${obs.topic} ${obs.placeId ?? ''} ${obs.viaActor ?? ''} ${JSON.stringify(obs.detail ?? {})}`;
    for (const cue of cleanCues) {
      if (hay.includes(cue)) score += 25;
    }
    // Slight recency tie-breaker without letting routine noise drown out salient cue matches
    score += Math.min(15, Math.floor(obs.at / 1440));
    if (obs.topic === 'scene_presence' || obs.topic === 'arrive') score -= 10;
    return { obs, score };
  });

  scored.sort((a, b) => b.score - a.score || b.obs.at - a.obs.at);
  return scored
    .slice(0, effectiveLimit)
    .map((s) => s.obs)
    .sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
}

// --- 3. Low-Mental-Energy L1 Minor Slips vs Deterministic 3-Gate Shell-Break (Doc 32 §3.3 & §5.1) ---

export interface SlipAndShellBreakEvaluation {
  hostWorkExempt: boolean;
  minorL1Slip: null | 'missed_peripheral_detail' | 'nearly_grabbed_wrong_umbrella' | 'forgot_minor_errand_timing';
  shellBreakUnlocked: boolean;
  shellBreakGateReport: {
    hasR2BondWithAudience: boolean;
    lowMentalEnergy: boolean;
    isomorphicTriggerMatched: boolean;
    matchedTriggerKeyword: string | null;
  };
  disclosablePartialKnot: string | null;
}

/**
 * Enforces Doc 32 §3.3 & §5.1:
 * 1. Host DSH real-world work (`bucket === 'work'` or `dshRealWork === true`) is 100% EXEMPT from all slips!
 * 2. Random seeded rolls at low `mentalEnergy` produce AT MOST harmless `L1` daily slips — NEVER blurting secrets!
 * 3. Partial shell-break of a sealed iceberg knot unlocks DETERMINISTICALLY if and only if all 3 gates hold:
 *    - Gate 1: Audience has `bond >= R2` with speaker;
 *    - Gate 2: Speaker `mentalEnergy <= 30`;
 *    - Gate 3: Scene or prompt hits an isomorphic `sealedIceberg.triggerKeywords` token.
 */
export function evaluateSlipAndShellBreak(params: {
  worldSeed: string | number;
  tablesOrDraft: Tables | Draft;
  speakerId: EntityId;
  audienceIds: EntityId[];
  at: Tick;
  triggerText: string;
  bucket?: 'work' | 'autonomous';
  scarcitiesOverride?: ScarcityVector;
}): SlipAndShellBreakEvaluation {
  const hostWorkExempt = params.bucket === 'work';
  const speaker =
    params.tablesOrDraft instanceof Draft
      ? params.tablesOrDraft.entity(params.speakerId)
      : params.tablesOrDraft.getRecord<EntityState>(`e:${params.speakerId}`);
  const scarcities =
    params.scarcitiesOverride ?? readActorScarcities(params.tablesOrDraft, params.speakerId);
  const iceberg: SealedIcebergKernel | undefined = speaker?.identityAnchor?.sealedIceberg;

  const bestAudienceBond: BondTier = params.audienceIds.reduce<BondTier>((best, audId) => {
    const tier = getBondTier(params.tablesOrDraft, params.speakerId, audId);
    return bondTierRank(tier) > bondTierRank(best) ? tier : best;
  }, 'R0');

  const hasR2BondWithAudience = bondTierRank(bestAudienceBond) >= 2;
  const lowMentalEnergy = !hostWorkExempt && scarcities.mentalEnergy <= 30;
  const matchedTriggerKeyword =
    iceberg?.triggerKeywords.find(
      (kw) => kw.length >= 2 && params.triggerText.includes(kw)
    ) ?? null;
  const isomorphicTriggerMatched = matchedTriggerKeyword !== null;

  // Deterministic 3-gate AND — zero random dice involved in secret disclosure!
  const shellBreakUnlocked =
    Boolean(iceberg) &&
    hasR2BondWithAudience &&
    lowMentalEnergy &&
    isomorphicTriggerMatched;

  let disclosablePartialKnot: string | null = null;
  if (shellBreakUnlocked && iceberg) {
    // Only expose a restrained half-clause corner of the iceberg, never a melodramatic monologue dump
    const firstClause = iceberg.pastDailyKnot.split(/[，。；]/)[0] ?? iceberg.pastDailyKnot;
    disclosablePartialKnot = `只松口漏出半截往事一角（点到为止、不说满）：「${firstClause}」`;
  }

  let minorL1Slip: SlipAndShellBreakEvaluation['minorL1Slip'] = null;
  if (!hostWorkExempt && scarcities.mentalEnergy <= 25) {
    const roll = parseInt(
      hash([String(params.worldSeed), 'l1-slip', params.speakerId, params.at]).slice(0, 8),
      16
    ) % 100;
    if (roll < 20) minorL1Slip = 'missed_peripheral_detail';
    else if (roll < 35) minorL1Slip = 'nearly_grabbed_wrong_umbrella';
    else if (roll < 45) minorL1Slip = 'forgot_minor_errand_timing';
  }

  return {
    hostWorkExempt,
    minorL1Slip,
    shellBreakUnlocked,
    shellBreakGateReport: {
      hasR2BondWithAudience,
      lowMentalEnergy,
      isomorphicTriggerMatched,
      matchedTriggerKeyword,
    },
    disclosablePartialKnot,
  };
}

// --- 4. Outbound Zero-Foreign-Key Upstream Citation Locking & Anti-AI-RP / Anti-Echo Guards ---

/**
 * Deterministically locks relevant `SpeechCitation[]` upstream from `speechSlice.shareableWithAudience`
 * BEFORE calling the LLM, freeing the writer prompt from acting as a `citations` foreign-key clerk!
 */
export function bindUpstreamSpeechCitations(
  speechSlice: SpeechViewSlice,
  promptOrQuestion?: string | null,
  generatedText?: string | null
): SpeechCitation[] {
  const shareable = speechSlice.shareableWithAudience;
  if (shareable.length === 0) return [];

  const queryHay = `${promptOrQuestion ?? ''} ${generatedText ?? ''}`.trim();
  const scored = shareable.map((obs) => {
    let score = obs.salience * 5;
    const label = speechSlice.entityLabels[obs.subject] ?? obs.subject;
    if (label && label.length >= 2 && queryHay.includes(label)) score += 30;
    if (obs.subject && queryHay.includes(obs.subject)) score += 25;
    if (obs.topic && queryHay.includes(obs.topic)) score += 20;
    if (obs.viaActor) {
      const viaLabel = speechSlice.entityLabels[obs.viaActor] ?? obs.viaActor;
      if (viaLabel && queryHay.includes(viaLabel)) score += 15;
    }
    if (obs.topic === 'petal_raft' && /花筏|落花|花瓣/.test(queryHay)) score += 35;
    if (/桥|木桥|河湾/.test(queryHay) && /bridge|bend|river|swing/.test(`${obs.placeId} ${obs.subject}`)) {
      score += 20;
    }
    return { obs, score };
  });

  scored.sort((a, b) => b.score - a.score || b.obs.at - a.obs.at);
  const picked = scored.filter((s) => s.score >= 15).slice(0, 3);
  const chosen = picked.length > 0 ? picked : scored.slice(0, 1);

  return chosen.map(({ obs }) => ({
    ref: obs.ref,
    mode: obs.mode === 'inferred' ? 'heard' : obs.mode,
    claim: `${obs.mode}:${obs.topic}:${obs.subject}`,
  }));
}

const STAGE_DIRECTION_PATTERNS: readonly RegExp[] = [
  /（[^）]{1,24}(眼神|目光|嘴角|轻咳|叹气|闪躲|微颤|勾起|苦笑|低头不语|脸红)[^）]{0,24}）/,
  /\([^)]{1,24}(眼神|目光|嘴角|轻咳|叹气|闪躲|微颤|勾起)[^)]{0,24}\)/,
  /\*[^*]{1,30}\*/,
  /嘴角勾起[^，。！？]{0,10}弧度/,
  /眼神(微微)?闪躲/,
  /不易察觉地(叹|笑|皱)/,
  /故作(冷淡|镇定|轻松)/,
];

export function detectStageDirectionCliches(text: string): string[] {
  const hits: string[] = [];
  for (const re of STAGE_DIRECTION_PATTERNS) {
    const m = text.match(re);
    if (m) hits.push(m[0]);
  }
  return hits;
}

export function stripStageDirectionParentheticals(text: string): string {
  return text
    .replace(/（[^）]{1,28}(眼神|目光|嘴角|轻咳|叹气|闪躲|微颤|勾起|苦笑)[^）]{0,28}）/g, '')
    .replace(/\*[^*]{1,30}\*/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Measures verbatim 4-gram prompt-echo ratio (`0..1`) to catch "棒读感 / 复述提问与前文草稿"!
 */
export function computePromptEchoRatio(
  promptOrQuestion: string | null | undefined,
  replyText: string
): number {
  const q = (promptOrQuestion ?? '').replace(/[\s，。；：、！？“”‘’（）().,;:!?-]/g, '');
  const r = (replyText ?? '').replace(/[\s，。；：、！？“”‘’（）().,;:!?-]/g, '');
  if (q.length < 6 || r.length < 6) return 0;

  const qGrams = new Set<string>();
  for (let i = 0; i + 3 < q.length; i++) {
    qGrams.add(q.slice(i, i + 4));
  }
  if (qGrams.size === 0) return 0;

  let echoed = 0;
  const rGrams = new Set<string>();
  for (let i = 0; i + 3 < r.length; i++) {
    const g = r.slice(i, i + 4);
    rGrams.add(g);
    if (qGrams.has(g)) echoed += 1;
  }
  return rGrams.size > 0 ? echoed / Math.min(qGrams.size, rGrams.size) : 0;
}

// --- 5. Two-Step Writer Lens for `M6` (Doc 32 §3.4: Understanding-Shift + Next-Day Quiet Aftermath) ---

export interface RawMomentForLens {
  at: Tick;
  placeId: EntityId;
  summary: string;
  drawable?: boolean;
  kind?: string;
  salience?: number;
}

export function selectMomentsTwoStepLens(params: {
  moments: RawMomentForLens[];
  visitedPlaces?: ReadonlySet<EntityId>;
  motifLedger?: MotifCooldownLedger;
  maxSelected?: number;
}): {
  selectedMoments: RawMomentForLens[];
  audit: M6SelectionAuditEntry[];
} {
  const maxSelected = Math.max(2, params.maxSelected ?? 5);
  const audit: M6SelectionAuditEntry[] = [];

  interface ScoredMoment {
    moment: RawMomentForLens;
    score: number;
    isClimax: boolean;
    isQuietAftermathCandidate: boolean;
    reason: string;
  }

  const scored: ScoredMoment[] = [];
  let lastClimaxAt: Tick | null = null;

  const sortedByTime = [...params.moments].sort((a, b) => a.at - b.at);

  for (const m of sortedByTime) {
    if (params.visitedPlaces && !params.visitedPlaces.has(m.placeId)) {
      audit.push({
        momentAt: m.at,
        placeId: m.placeId,
        score: -100,
        selected: false,
        reason: 'dropped:place_not_yet_colored_by_writer_co_visit',
      });
      continue;
    }

    const s = `${m.kind ?? ''} ${m.summary}`;
    const isRoutineNoise =
      /^(arrive:|waited|scene_presence)/.test(m.summary) ||
      (/arrived at/.test(s) && !/rain|assist|gift|frontier|salvage|overheard/.test(s));

    if (isRoutineNoise && sortedByTime.length > 3) {
      audit.push({
        momentAt: m.at,
        placeId: m.placeId,
        score: -10,
        selected: false,
        reason: 'dropped:routine_arrival_or_idle_filler',
      });
      continue;
    }

    let score = (m.salience ?? 1) * 10;
    const reasons: string[] = [];
    let isClimax = false;

    if (/collab_salvage|assist_requested|gift-landed-premise-changed|intent_landed|rescue|抢救|错位|搭手/.test(s)) {
      score += 45;
      isClimax = true;
      reasons.push('understanding_or_relationship_turn');
    }
    if (/overheard|隔窗|听见半句|shell_break|破壳/.test(s)) {
      score += 40;
      isClimax = true;
      reasons.push('epistemic_quadrant_shift');
    }
    if (/weather_shift|rain|frost|阵雨|梅雨|边疆展开|frontier|expansion|bifurcation/.test(s)) {
      score += 28;
      if (/rain|frost|bifurcation/.test(s)) isClimax = true;
      reasons.push('world_process_inflection');
    }
    if (/borrow|promise|loan|借|约/.test(s)) {
      score += 22;
      reasons.push('interpersonal_commitment');
    }

    const isAftermathWindow =
      lastClimaxAt !== null && m.at - lastClimaxAt >= 360 && m.at - lastClimaxAt <= 2160;
    const isQuietAftermathCandidate =
      isAftermathWindow && !isClimax && /clear|breeze|aftermath|晒|晾|清静|余波|歇|茶/.test(s);

    if (isQuietAftermathCandidate) {
      score += 34;
      reasons.push('post_climax_quiet_aftermath_quota');
    }

    if (isClimax) {
      lastClimaxAt = m.at;
    }

    scored.push({
      moment: m,
      score,
      isClimax,
      isQuietAftermathCandidate,
      reason: reasons.length > 0 ? reasons.join('+') : 'grounded_daily_beat',
    });
  }

  // Rank by score while reserving at least 1 post-climax quiet aftermath moment if available!
  const byScore = [...scored].sort((a, b) => b.score - a.score || a.moment.at - b.moment.at);
  const pickedSet = new Set<RawMomentForLens>();

  const bestAftermath = byScore.find((x) => x.isQuietAftermathCandidate);
  if (bestAftermath) {
    pickedSet.add(bestAftermath.moment);
  }

  for (const item of byScore) {
    if (pickedSet.size >= maxSelected) break;
    pickedSet.add(item.moment);
  }

  // Fallback if all moments were routine (keep latest 2 so M6 never starves on tiny inputs)
  if (pickedSet.size === 0 && sortedByTime.length > 0) {
    for (const m of sortedByTime.slice(-Math.min(2, sortedByTime.length))) {
      pickedSet.add(m);
    }
  }

  for (const item of scored) {
    const selected = pickedSet.has(item.moment);
    audit.push({
      momentAt: item.moment.at,
      placeId: item.moment.placeId,
      score: item.score,
      selected,
      reason: selected ? `selected:${item.reason}` : `dropped:lower_rank(${item.reason})`,
    });
  }

  const selectedMoments = sortedByTime.filter((m) => pickedSet.has(m));
  return { selectedMoments, audit };
}
