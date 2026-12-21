import type {
  AffordanceVerb,
  EntityId,
  M1SpeechActOutput,
  M2DecisionOutput,
  M3NeutralLayoutOutput,
  M4PublicOpportunityOutput,
  M5SpeechOutput,
  M6NarrationOutput,
  M6ShotCandidate,
  ObservationRecord,
  ScalarValue,
  SpeechCitation,
  Tick,
} from '../types.ts';
import type { Tables } from '../kernel/index.ts';
import type {
  DecisionViewSlice,
  NeutralLayoutViewSlice,
  PublicWindowViewSlice,
  SpeechViewSlice,
  VisibleEntitySummary,
} from '../epistemic/index.ts';
import { sliceForShot } from '../epistemic/index.ts';
import { MotifCooldownLedger, stripMoralizingCliches } from './guards.ts';

function numVal(v: ScalarValue | undefined): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function actorDisplayName(
  id: EntityId | null | undefined,
  entityLabels?: Record<EntityId, string>
): string {
  if (!id) return '同伴';
  if (entityLabels?.[id]) return entityLabels[id];
  if (id === 'q') return '晴汐';
  if (id === 't') return '桃子';
  if (id === 'k') return '店主';
  if (id === 'w') return '你';
  return id;
}

// --- M1 Offline Speech Act Parser ---

export interface M1TaskInput {
  text: string;
  speakerId?: EntityId;
  recipientId?: EntityId;
  knownSubjects?: string[];
  allowedTopics?: string[];
}

export function solveM1Offline(input: M1TaskInput): M1SpeechActOutput {
  const text = (input.text ?? '').trim();
  const topics: string[] = [];
  const claims: Array<{ subject: string; predicate: string; value?: ScalarValue }> = [];

  if (/花筏|花带|落花|花瓣/.test(text)) topics.push('petal_raft');
  if (/樱|梅|桃树|树/.test(text)) topics.push('cherry_tree');
  if (/书店|旧书|画材|小店/.test(text)) topics.push('shop');
  if (/画架|木马|长板|折凳/.test(text)) topics.push('support');
  if (/木桥|桥|回水弯|河边/.test(text)) topics.push('riverbank');
  if (/贝壳/.test(text)) topics.push('shell');

  for (const subj of input.knownSubjects ?? []) {
    if (text.includes(subj) && !topics.includes(subj)) {
      topics.push(subj);
    }
  }
  if (input.allowedTopics && input.allowedTopics.length > 0) {
    const allowSet = new Set(input.allowedTopics);
    for (let i = topics.length - 1; i >= 0; i--) {
      if (!allowSet.has(topics[i])) topics.splice(i, 1);
    }
  }

  // Borrow request
  if (/(可以借|能借|借用|借一下|借我|能不能借)/.test(text)) {
    return {
      intent: 'request_borrow',
      topics,
      claims,
      questionTarget: topics[0] ?? null,
      proposedDueOffsetTicks: null,
    };
  }

  // Appointment / Promise proposal
  if (/(陪我去|一起去|约好|会合|门口见|桥头见|答应|好吗[？?]?$|来河边吗)/.test(text)) {
    let offset = 60;
    const minMatch = text.match(/(\d+)\s*分钟/);
    if (minMatch) offset = Math.max(1, Number(minMatch[1]));
    else if (/半小时/.test(text)) offset = 30;
    else if (/明天/.test(text)) offset = 1440;
    return {
      intent: 'propose_promise',
      topics,
      claims,
      questionTarget: null,
      proposedDueOffsetTicks: offset,
    };
  }

  // Extract explicit claims / presuppositions (including false presuppositions for M5 refutation)
  const primarySubject = topics[0] ?? input.knownSubjects?.[0] ?? 'scene';
  if (/亲眼(看|见|目睹|撞见)/.test(text) && !/[吗？?]/.test(text)) {
    claims.push({ subject: primarySubject, predicate: 'eyewitness_seen', value: true });
  } else if (/(没见到|没看见|错过了)/.test(text) && !/[吗？?]/.test(text)) {
    claims.push({ subject: primarySubject, predicate: 'eyewitness_seen', value: false });
  }
  if (/(关门了|倒闭了|歇业了)/.test(text)) {
    claims.push({ subject: primarySubject, predicate: 'closed', value: true });
  }
  if (/(塌了|断了)/.test(text)) {
    claims.push({ subject: primarySubject, predicate: 'collapsed', value: true });
  }
  if (/(散了|冲散了)/.test(text)) {
    claims.push({ subject: primarySubject, predicate: 'dispersed', value: true });
  } else if (/听说/.test(text)) {
    claims.push({ subject: primarySubject, predicate: 'reported_only', value: true });
  }

  // Direct question
  if (/[？?]|(吗|呢|什么|有没有|在哪|见到.*了)$/.test(text)) {
    return {
      intent: 'ask',
      topics,
      claims,
      questionTarget: topics[0] ?? input.knownSubjects?.[0] ?? 'general',
      proposedDueOffsetTicks: null,
    };
  }

  // Greeting
  if (/^(你好|早安|早上好|午安|下午好|晚上好|晚安|嗨|哈喽)[！!。.\s]*$/.test(text)) {
    return {
      intent: 'greet',
      topics,
      claims,
      questionTarget: null,
      proposedDueOffsetTicks: null,
    };
  }

  if (claims.length > 0 || /(聚了|开了|到了|看见|听说|发消息)/.test(text)) {
    return {
      intent: 'inform',
      topics,
      claims,
      questionTarget: null,
      proposedDueOffsetTicks: null,
    };
  }

  return {
    intent: 'chat',
    topics,
    claims,
    questionTarget: null,
    proposedDueOffsetTicks: null,
  };
}

// --- M2 General Physical & Social Offline Heuristic Solver ---

export interface M2TaskInput {
  slice: DecisionViewSlice;
  availableVerbs: AffordanceVerb[];
  season?: string;
}

function findVerb(verbs: AffordanceVerb[], ...candidates: string[]): AffordanceVerb | null {
  for (const name of candidates) {
    const found = verbs.find((v) => v.op === name);
    if (found) return found;
  }
  return null;
}

function isSalientPhenomenon(ent: VisibleEntitySummary): boolean {
  if (ent.kind === 'petal_raft' || ent.tags.includes('phenomenon')) {
    return ent.v.dispersed !== true && (numVal(ent.v.petals) ?? 1) > 0;
  }
  return (numVal(ent.v.petals) ?? 0) > 0 && ent.caps.includes('surface') && ent.v.dispersed !== true;
}

function needsSupportPlacement(
  ent: VisibleEntitySummary,
  actorId: EntityId
): boolean {
  if (!ent.caps.includes('portable')) return false;
  // Exclude containers/pouches/boards/supports themselves, AND items already safely stored inside a container!
  if (
    ent.insideParent !== null ||
    ent.caps.includes('pouch') ||
    ent.caps.includes('catcher') ||
    ent.caps.includes('shelter') ||
    (ent.caps.includes('surface') && ent.caps.includes('rigid') && (numVal(ent.v.water) ?? 0) === 0)
  ) {
    return false;
  }
  // Already stably placed on a surface
  if (ent.onBases.length > 0) return false;
  const wet = (numVal(ent.v.water) ?? 0) > 0 && !ent.caps.includes('vessel');
  const heavyHeld = ent.heldBy === actorId && (numVal(ent.v.mass) ?? 0) >= 2;
  const flagged = ent.tags.includes('needs_support') || ent.v.needsDrying === true;
  return wet || heavyHeld || flagged;
}

function canFlatSurfaceAccept(
  surface: VisibleEntitySummary,
  item: VisibleEntitySummary
): boolean {
  if (!surface.caps.includes('surface')) return false;
  const seat = surface.v.seat ?? 'flat';
  if (seat !== 'flat') return false;
  if (surface.caps.includes('portable') && surface.onBases.length === 0) {
    return false;
  }
  const itemMass = numVal(item.v.mass) ?? 0;
  const curLoad = surface.currentLoad ?? 0;
  const rawLim = numVal(surface.v.limit) ?? surface.limits.load ?? Infinity;
  return curLoad + itemMass <= rawLim;
}

/**
 * General physical & social M2 offline heuristic solver:
 * 1. Urgency `deadlineTicks` countdown prioritization (`fulfillPromise` / `move` to appointment)
 * 2. Distracted pass-through ("不在状态权": skips optional aesthetic exploration when distracted)
 * 3. 2-step support assembly (placing rigid board onto paired easel/sawhorses before heavy/wet item)
 * 4. Winter flora `wrapProtect`
 * 5. High-salience `petal_raft` / phenomena: `observe` -> `collectSample` into held `pouch/catcher` -> `sendMessage` DM to bonded friend
 * 6. `giveBack` borrowed items when no longer supporting load
 */
export function solveM2Offline(input: M2TaskInput): M2DecisionOutput {
  const { slice, availableVerbs } = input;

  // 1. Urgent promise / appointment deadline prioritization
  const urgentPromise = slice.activePromises
    .filter(
      (p) =>
        ['agreed', 'due', 'rescheduled'].includes(p.stage) &&
        (p.stage === 'due' || (p.deadlineTicks !== null && p.deadlineTicks <= 30))
    )
    .sort((a, b) => (a.deadlineTicks ?? 0) - (b.deadlineTicks ?? 0))[0];

  if (urgentPromise) {
    const atTargetPlace =
      !urgentPromise.placeId || urgentPromise.placeId === slice.placeId;
    const fulfillVerb = findVerb(availableVerbs, 'fulfillPromise');
    if (atTargetPlace && fulfillVerb) {
      return {
        op: fulfillVerb.op,
        args: { promiseId: urgentPromise.id },
        reason: 'urgent_promise_due',
      };
    }
    const moveVerb = findVerb(availableVerbs, 'move');
    if (!atTargetPlace && urgentPromise.placeId && moveVerb) {
      return {
        op: moveVerb.op,
        args: { toPlaceId: urgentPromise.placeId },
        reason: 'hurry_to_appointment_before_deadline',
      };
    }
  }

  // 2. Distracted pass-through ("不在状态权")
  if (slice.distracted) {
    const waitVerb = findVerb(availableVerbs, 'wait');
    return {
      op: waitVerb?.op ?? availableVerbs[0]?.op ?? 'wait',
      args: {},
      reason: 'distracted_out_of_sorts',
    };
  }

  // 3. Two-step physical support assembly (paired easel/sawhorse + rigid board -> heavy/wet item)
  const itemToPlace = [
    ...slice.heldItems,
    ...slice.visibleEntities.filter((e) => e.heldBy === null),
  ].find((e) => needsSupportPlacement(e, slice.actorId));

  if (itemToPlace) {
    const placeVerb = findVerb(availableVerbs, 'place');
    const borrowVerb = findVerb(availableVerbs, 'borrow');

    // Step 2: Check if a grounded flat surface (including an already-assembled rigid board!) can take the item
    const readyFlatSurface = slice.visibleEntities.find(
      (s) =>
        s.id !== itemToPlace.id &&
        s.permittedToObserver &&
        canFlatSurfaceAccept(s, itemToPlace)
    );

    if (readyFlatSurface && placeVerb) {
      return {
        op: placeVerb.op,
        args: { itemId: itemToPlace.id, baseId: readyFlatSurface.id },
        reason: 'place_item_on_stable_flat_surface',
      };
    }

    // Step 1: Assemble rigid board onto paired support(s) (`seat === 'paired'` or dual legs sharing load)
    const rigidBoard = [
      ...slice.heldItems,
      ...slice.visibleEntities,
    ].find(
      (b) =>
        b.id !== itemToPlace.id &&
        b.caps.includes('portable') &&
        b.caps.includes('surface') &&
        b.caps.includes('rigid') &&
        b.onBases.length === 0
    );

    if (rigidBoard) {
      const candidateSupports = slice.visibleEntities.filter(
        (s) =>
          s.id !== rigidBoard.id &&
          s.id !== itemToPlace.id &&
          s.caps.includes('surface') &&
          (!s.caps.includes('portable') || s.onBases.length > 0)
      );

      const unpermittedSupport = candidateSupports.find(
        (s) => !s.permittedToObserver && s.owner !== null
      );
      if (unpermittedSupport && unpermittedSupport.owner && borrowVerb) {
        return {
          op: borrowVerb.op,
          args: {
            itemId: unpermittedSupport.id,
            fromId: unpermittedSupport.owner,
          },
          reason: 'borrow_support_before_assembly',
          conditionalPlan: {
            ifGranted: {
              op: 'place',
              args: { itemId: rigidBoard.id, baseId: unpermittedSupport.id },
            },
            stopOn: ['refused', 'unavailable', 'blocked'],
          },
        };
      }

      const permittedPaired = candidateSupports.filter(
        (s) => s.permittedToObserver && s.v.seat === 'paired'
      );
      if (permittedPaired.length > 0 && placeVerb) {
        const useMulti = permittedPaired.length >= 2;
        return {
          op: placeVerb.op,
          args: useMulti
            ? {
                itemId: rigidBoard.id,
                baseIds: permittedPaired.slice(0, 2).map((s) => s.id),
              }
            : {
                itemId: rigidBoard.id,
                baseId: permittedPaired[0].id,
              },
          reason: 'assemble_rigid_board_onto_paired_support',
          conditionalPlan: {
            ifGranted: {
              op: placeVerb.op,
              args: { itemId: itemToPlace.id, baseId: rigidBoard.id },
            },
            stopOn: ['overload', 'unstable', 'blocked'],
          },
        };
      }

      // Multi-leg load sharing across two flat trestles when single leg would overload
      const permittedTrestles = candidateSupports.filter((s) => s.permittedToObserver);
      if (permittedTrestles.length >= 2 && placeVerb) {
        return {
          op: placeVerb.op,
          args: {
            itemId: rigidBoard.id,
            baseIds: [permittedTrestles[0].id, permittedTrestles[1].id],
          },
          reason: 'assemble_rigid_board_across_paired_legs',
        };
      }
    }
  }

  // 4. Winter flora frost protection (`wrapProtect`)
  const wrapVerb = findVerb(availableVerbs, 'wrapProtect');
  if (wrapVerb) {
    const vulnerableFlora = slice.visibleEntities.find((e) => {
      if (!e.caps.includes('flora')) return false;
      const shield = numVal(e.v.frost_shield) ?? 0;
      if (shield >= 1) return false;
      const vitality = numVal(e.v.bud_vitality) ?? 100;
      return (
        input.season === 'winter' ||
        e.v.plantedSeason === 'winter' ||
        e.v.frostbitten === true ||
        vitality <= 70
      );
    });
    if (vulnerableFlora) {
      return {
        op: wrapVerb.op,
        args: { targetId: vulnerableFlora.id },
        reason: 'protect_winter_flora_from_frost',
      };
    }
  }

  // 5. Salient phenomenon workflow: `observe` -> `collectSample` into held pouch -> `sendMessage` DM to bonded friend
  const phenomenon = slice.visibleEntities.find((e) => isSalientPhenomenon(e));
  if (phenomenon) {
    const deliberateObs = slice.observations.find(
      (o) =>
        o.mode === 'seen' &&
        o.subject === phenomenon.id &&
        o.topic !== 'spawn' &&
        o.topic !== 'petal_spawn' &&
        o.topic !== 'scene_presence' &&
        o.topic !== 'grant'
    );
    const anySeenObs = slice.observations.find(
      (o) => o.mode === 'seen' && o.subject === phenomenon.id
    );

    const observeVerb = findVerb(availableVerbs, 'observe');
    if (!deliberateObs && observeVerb) {
      return {
        op: observeVerb.op,
        args: { targetId: phenomenon.id },
        reason: 'observe_salient_phenomenon',
      };
    }

    const seenObs = deliberateObs ?? anySeenObs;

    const heldPouch = slice.heldItems.find(
      (h) => h.caps.includes('pouch') || h.caps.includes('catcher')
    );
    const collectVerb = findVerb(availableVerbs, 'collectSample');
    if (
      seenObs &&
      heldPouch &&
      slice.accessiblePouchContents.length === 0 &&
      (numVal(phenomenon.v.petals) ?? 1) >= 1 &&
      collectVerb
    ) {
      return {
        op: collectVerb.op,
        args: {
          targetId: phenomenon.id,
          sourceId: phenomenon.id,
          containerId: heldPouch.id,
        },
        reason: 'collect_sample_into_held_pouch',
      };
    }

    const sendVerb = findVerb(availableVerbs, 'sendMessage', 'dm');
    const coPresentIds = new Set(slice.visibleEntities.map((e) => e.id));
    const absentBondedFriend = slice.bondedPeers.find((id) => !coPresentIds.has(id));
    const alreadyNotified = slice.observations.some(
      (o) =>
        (o.topic === 'message_sent' || o.topic === 'notified_friend') &&
        o.subject === phenomenon.id
    );

    if (seenObs && absentBondedFriend && !alreadyNotified && sendVerb) {
      return {
        op: sendVerb.op,
        args: {
          to: absentBondedFriend,
          channel: 'dm',
          body: `${slice.placeLabel ?? '河湾'}这边聚起了${phenomenon.label}。`,
          citedRefs: [`o:${seenObs.id}`],
          subject: phenomenon.id,
        },
        reason: 'share_phenomenon_dm_with_bonded_friend',
      };
    }
  }

  // 6. Fulfill any active non-urgent agreed promise at current place
  const readyPromise = slice.activePromises.find(
    (p) =>
      ['agreed', 'due', 'rescheduled'].includes(p.stage) &&
      (!p.placeId || p.placeId === slice.placeId)
  );
  const fulfillVerb = findVerb(availableVerbs, 'fulfillPromise');
  if (readyPromise && fulfillVerb) {
    return {
      op: fulfillVerb.op,
      args: { promiseId: readyPromise.id },
      reason: 'fulfill_agreed_promise',
    };
  }

  // 7. Return borrowed items (`giveBack`) when no longer supporting anything
  const giveBackVerb = findVerb(availableVerbs, 'giveBack');
  if (giveBackVerb) {
    const returnableLoan = slice.activeLoans.find((loan) => {
      if (loan.borrowerId !== slice.actorId) return false;
      const itemSummary = slice.visibleEntities.find((e) => e.id === loan.itemId);
      const supportingOther = slice.visibleEntities.some((other) =>
        other.onBases.includes(loan.itemId)
      );
      return !supportingOther && (itemSummary?.heldBy === slice.actorId || itemSummary !== undefined);
    });
    if (returnableLoan) {
      return {
        op: giveBackVerb.op,
        args: {
          itemId: returnableLoan.itemId,
          toId: returnableLoan.lenderId,
        },
        reason: 'return_borrowed_item',
      };
    }
  }

  const waitVerb = findVerb(availableVerbs, 'wait');
  return {
    op: waitVerb?.op ?? availableVerbs[0]?.op ?? 'wait',
    args: {},
    reason: 'calm_idle',
  };
}

// --- M3 Neutral Spatial Layout Offline Baseline ---

export function solveM3Offline(slice: NeutralLayoutViewSlice): M3NeutralLayoutOutput {
  const existingCount = slice.fixtures.length;
  if (existingCount >= 3) {
    return { items: [] };
  }
  const isWaterfront =
    slice.placeTraits.water === true ||
    slice.placeTraits.water === 1 ||
    /river|bend|bank|water/i.test(slice.placeKind);

  if (isWaterfront) {
    return {
      items: [
        {
          localKey: 'stone_step_1',
          label: '青石踏阶',
          kind: 'stone_step',
          caps: ['surface', 'anchor', 'rigid'],
          v: { seat: 'flat', area: 4, limit: 120 },
          limits: { load: 120 },
        },
      ],
    };
  }

  return {
    items: [
      {
        localKey: 'low_shelf_1',
        label: '木制矮架',
        kind: 'shelf',
        caps: ['surface', 'anchor', 'rigid'],
        v: { seat: 'flat', area: 4, limit: 20 },
        limits: { load: 20 },
      },
    ],
  };
}

// --- M4 Public Opportunity Offline Baseline ---

export function solveM4Offline(
  slice: PublicWindowViewSlice
): M4PublicOpportunityOutput | null {
  const hostVenue = slice.publicVenues.find(
    (v) =>
      v.tags.includes('community_venue') ||
      (typeof v.viability === 'number' && v.viability >= 70)
  );
  if (!hostVenue) {
    return null;
  }

  const isBookstore = /book|书/i.test(`${hostVenue.kind} ${hostVenue.label}`);
  return {
    kind: isBookstore ? 'book_exchange' : 'seasonal_open_table',
    title: isBookstore ? '邻里旧书交换午后' : `${slice.placeLabel}公开交流角`,
    placeId: slice.placeId,
    durationTicks: 180,
    services: hostVenue.services.length > 0 ? [...hostVenue.services] : ['gather'],
    requiresHostEntityId: hostVenue.id,
  };
}

// --- M5 Grounded Speech Offline Solver (seen vs heard + false claim refutation) ---

export interface M5TaskInput {
  speechSlice: SpeechViewSlice;
  promptOrQuestion?: string;
  incomingClaims?: Array<{ subject: string; predicate: string; value?: ScalarValue }>;
}

function summarizeObservationSubject(
  obs: ObservationRecord,
  labels: Record<EntityId, string>
): string {
  if (obs.topic === 'petal_raft' || /raft|花筏/.test(obs.subject)) {
    return '花筏';
  }
  return labels[obs.subject] ?? obs.subject;
}

function isMatchingPhenomenonObs(obs: ObservationRecord, targetId?: string): boolean {
  if (targetId && obs.subject === targetId) return true;
  return (
    obs.topic === 'petal_raft' ||
    /petal_raft|raft|花筏/.test(obs.subject) ||
    obs.aspect === 'water_surface'
  );
}

export function solveM5Offline(input: M5TaskInput): M5SpeechOutput {
  const { speechSlice, promptOrQuestion = '' } = input;
  const shareable = speechSlice.shareableWithAudience;
  const labels = speechSlice.entityLabels;

  // Partition shareable observations by mode
  const seenList = shareable.filter((o) => o.mode === 'seen');
  const heardList = shareable.filter((o) => o.mode === 'heard');
  const selfList = shareable.filter((o) => o.mode === 'self');

  // Parse incoming claims from user question/statement if not pre-parsed
  const parsedClaims =
    input.incomingClaims ??
    solveM1Offline({
      text: promptOrQuestion,
      knownSubjects: shareable.map((o) => o.subject),
    }).claims;

  const targetSubject =
    parsedClaims.find((c) => c.subject && c.subject !== 'scene')?.subject ??
    (/花筏|花带|落花/.test(promptOrQuestion)
      ? heardList.find((o) => isMatchingPhenomenonObs(o))?.subject ??
        seenList.find((o) => isMatchingPhenomenonObs(o))?.subject
      : undefined);

  // Scope seenIntact / seenDispersed to the target subject when asking about a specific phenomenon (e.g. Hanaikada),
  // so arriving later and seeing Qingxi or the riverbank doesn't count as having seen the intact Hanaikada!
  const relevantSeen = targetSubject
    ? seenList.filter((o) => isMatchingPhenomenonObs(o, targetSubject))
    : seenList;
  const seenIntact = relevantSeen.filter((o) => o.detail?.dispersed !== true);
  const seenDispersed = relevantSeen.filter((o) => o.detail?.dispersed === true);

  // 1. Explicit Refutation of False User Statements / Presuppositions!
  const userAssertsSpeakerSaw =
    parsedClaims.some((c) => c.predicate === 'eyewitness_seen' && c.value === true) ||
    /(你肯定亲眼见|你亲眼看到.*了吧|你昨天亲眼见|你当时亲眼看)/.test(promptOrQuestion);

  if (userAssertsSpeakerSaw && seenIntact.length === 0) {
    const citations: SpeechCitation[] = [];
    if (heardList.length > 0) {
      const h = heardList[heardList.length - 1];
      const viaName = actorDisplayName(h.viaActor, labels);
      const subjName = summarizeObservationSubject(h, labels);
      citations.push({
        ref: h.ref,
        mode: 'heard',
        claim: `听${viaName}提到${subjName}`,
      });
      if (seenDispersed.length > 0) {
        const sd = seenDispersed[seenDispersed.length - 1];
        citations.push({
          ref: sd.ref,
          mode: 'seen',
          claim: '到场时水面花瓣已散开',
        });
        return {
          text: `不对，我没有亲眼撞见那阵盛景；我是听${viaName}发消息说回水弯聚了${subjName}，等我赶到时水面上已经散开了。`,
          citations,
        };
      }
      return {
        text: `不是这样，我并没有亲眼见到${subjName}，只是听${viaName}发消息提起过。`,
        citations,
      };
    }
    return {
      text: '不是这样，我并没有亲眼见过这一幕。',
      citations: [],
    };
  }

  const userAssertsSpeakerMissed =
    parsedClaims.some((c) => c.predicate === 'eyewitness_seen' && c.value === false) ||
    /(可惜你没见到|你没亲眼看见吧|你错过了吧|你没看到)/.test(promptOrQuestion);

  if (userAssertsSpeakerMissed && seenIntact.length > 0) {
    const s = seenIntact[seenIntact.length - 1];
    const subjName = summarizeObservationSubject(s, labels);
    const placeName = (s.placeId && labels[s.placeId]) ?? '岸边';
    return {
      text: `不对，我刚在${placeName}亲眼看见${subjName}了。`,
      citations: [
        {
          ref: s.ref,
          mode: 'seen',
          claim: `在${placeName}亲眼看见${subjName}`,
        },
      ],
    };
  }

  // General factual contradiction against `seen` or `heard` detail fields!
  for (const claim of parsedClaims) {
    if (claim.predicate === 'eyewitness_seen' || claim.predicate === 'reported_only') {
      continue;
    }
    const contradictingObs = shareable.find((o) => {
      if (
        claim.subject !== 'scene' &&
        o.subject !== claim.subject &&
        o.topic !== claim.subject &&
        labels[o.subject] !== claim.subject
      ) {
        return false;
      }
      if (!o.detail) return false;
      if (Object.hasOwn(o.detail, claim.predicate)) {
        return o.detail[claim.predicate] !== claim.value;
      }
      if (claim.predicate === 'closed' && typeof o.detail.open === 'boolean') {
        return o.detail.open === claim.value;
      }
      return false;
    });

    if (contradictingObs) {
      const subjName = summarizeObservationSubject(contradictingObs, labels);
      const actualVal = contradictingObs.detail?.[claim.predicate];
      if (contradictingObs.mode === 'seen') {
        return {
          text: `不是这样，我刚亲眼看见${subjName}并非如此（实情为${String(actualVal ?? '正常在场')}）。`,
          citations: [
            {
              ref: contradictingObs.ref,
              mode: 'seen',
              claim: `亲眼核实${subjName}`,
            },
          ],
        };
      }
      if (contradictingObs.mode === 'heard') {
        const viaName = actorDisplayName(contradictingObs.viaActor, labels);
        return {
          text: `不对，我听${viaName}发消息说的不是这样（${subjName}实为${String(actualVal ?? '另一番情况')}）。`,
          citations: [
            {
              ref: contradictingObs.ref,
              mode: 'heard',
              claim: `听${viaName}转述${subjName}`,
            },
          ],
        };
      }
    }
  }

  // 2. Hanaikada H01 pattern: heard about intact phenomenon + (optional) arrived later to see dispersed water
  if (seenIntact.length === 0 && heardList.length > 0) {
    const h = heardList[heardList.length - 1];
    const viaName = actorDisplayName(h.viaActor, labels);
    const subjName = summarizeObservationSubject(h, labels);
    const citations: SpeechCitation[] = [
      {
        ref: h.ref,
        mode: 'heard',
        claim: `听${viaName}说起${subjName}`,
      },
    ];

    if (seenDispersed.length > 0) {
      const sd = seenDispersed[seenDispersed.length - 1];
      citations.push({
        ref: sd.ref,
        mode: 'seen',
        claim: '赶到时水面已散开',
      });
      return {
        text: `听${viaName}发消息说回水弯聚了${subjName}，我赶到时没亲眼撞见盛景，水面上只剩散开的花瓣了。`,
        citations,
      };
    }

    const placeHint =
      (h.placeId && labels[h.placeId]) ||
      (h.subject && labels[h.subject] && h.subject !== subjName ? labels[h.subject] : '回水弯');
    return {
      text: `听${viaName}发消息说${placeHint}聚了${subjName}，我赶到时没亲眼撞见盛景。`,
      citations,
    };
  }

  // 3. Direct Eyewitness (`mode: 'seen'`)
  if (seenIntact.length > 0) {
    const s = seenIntact[seenIntact.length - 1];
    const subjName = summarizeObservationSubject(s, labels);
    const placeName = (s.placeId && labels[s.placeId]) ?? '岸边';
    return {
      text: `我刚在${placeName}亲眼看见${subjName}还聚在水面上。`,
      citations: [
        {
          ref: s.ref,
          mode: 'seen',
          claim: `在${placeName}亲眼看见${subjName}`,
        },
      ],
    };
  }

  if (seenDispersed.length > 0) {
    const sd = seenDispersed[seenDispersed.length - 1];
    const placeName = (sd.placeId && labels[sd.placeId]) ?? '岸边';
    return {
      text: `我走到${placeName}时，亲眼看见水面上的花瓣已经散开了。`,
      citations: [
        {
          ref: sd.ref,
          mode: 'seen',
          claim: `在${placeName}看见散开的花瓣`,
        },
      ],
    };
  }

  // 4. Self-action report
  if (selfList.length > 0) {
    const selfObs = selfList[selfList.length - 1];
    const subjName = summarizeObservationSubject(selfObs, labels);
    return {
      text: `我刚才已经处理过${subjName}那边了。`,
      citations: [
        {
          ref: selfObs.ref,
          mode: 'self',
          claim: `本人处理${subjName}`,
        },
      ],
    };
  }

  // 5. Honest epistemic silence / uncertainty when no shareable evidence exists
  return {
    text: '这件事我还没见到，也没听人提起过。',
    citations: [],
    ...(speechSlice.withheldPrivate.length > 0
      ? { suppressedTopics: speechSlice.withheldPrivate.map((w) => w.topic) }
      : {}),
  };
}

// --- M6 Chapter Narration & Shot Candidate Selection ---

export interface M6MomentInput {
  at: Tick;
  placeId: EntityId;
  observerId?: EntityId | null;
  viewMode?: 'first_person' | 'third_person';
  motifKey: string;
  summary: string;
  drawable?: boolean;
  performanceNotes?: string[];
}

export interface M6TaskInput {
  tables: Tables;
  at: Tick;
  chapterTitle?: string;
  moments: M6MomentInput[];
  motifLedger?: MotifCooldownLedger;
  cooldownTicks?: number;
}

export function solveM6Offline(input: M6TaskInput): M6NarrationOutput {
  const orderedMoments = [...input.moments].sort((a, b) => a.at - b.at);
  const summaryLines = orderedMoments
    .map((m) => stripMoralizingCliches(m.summary).cleanedText)
    .filter((line) => line.length > 0);

  const rawCandidates: M6ShotCandidate[] = [];
  for (const m of orderedMoments) {
    if (m.drawable === false) continue;
    const viewMode = m.viewMode ?? (m.observerId ? 'first_person' : 'third_person');
    const shotSlice = sliceForShot(input.tables, {
      observerId: m.observerId ?? null,
      viewMode,
      placeId: m.placeId,
      at: m.at,
    });

    rawCandidates.push({
      momentAt: m.at,
      placeId: m.placeId,
      observerId: m.observerId ?? null,
      viewMode,
      motifKey: m.motifKey,
      requestSummary: stripMoralizingCliches(m.summary).cleanedText,
      mustShow: shotSlice.mustShow,
      mustNotShow: shotSlice.mustNotShow,
      performanceNotes: m.performanceNotes ? [...m.performanceNotes] : ['克制日常松弛姿态'],
    });
  }

  const shotCandidates = input.motifLedger
    ? input.motifLedger.filterShotCandidates(rawCandidates, input.at, {
        cooldownTicks: input.cooldownTicks,
        recordAccepted: true,
      }).accepted
    : rawCandidates;

  return {
    chapterTitle: input.chapterTitle ?? '河湾纪事',
    summaryLines,
    shotCandidates,
  };
}
