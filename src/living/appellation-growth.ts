import type {
  AgeCohort,
  AppellationRecord,
  BondTier,
  CharacterIdentityAnchor,
  ContextualAddressPlan,
  EntityId,
  EntityState,
  GenderPresentation,
  PersonalNameProfile,
  SocialTemperature,
  Tick,
} from '../types.ts';
import { capable, Draft, hash, location, Tables } from '../kernel/index.ts';
import { appellationKey, resolveAppellationAt, setAppellation } from '../epistemic/appellation.ts';
import { bondTierRank, getBondTier } from './iceberg-bond.ts';

// --- 1. Grounded Orthogonal Personal Name Sampler (Zero Anime-Novel Cliché Surnames!) ---

const SURNAME_POOL = [
  '陈',
  '周',
  '苏',
  '林',
  '许',
  '赵',
  '沈',
  '陆',
  '唐',
  '方',
  '郑',
  '顾',
  '孙',
  '梁',
  '高',
  '韩',
] as const;

const GIVEN_POOL_BY_COHORT: Record<
  AgeCohort,
  Record<GenderPresentation, readonly { given: string; nick: string }[]>
> = {
  college_18_23: {
    female: [
      { given: '知夏', nick: '知夏' },
      { given: '小禾', nick: '小禾' },
      { given: '晓阳', nick: '晓阳' },
      { given: '晴', nick: '小晴' },
      { given: '秋涵', nick: '秋涵' },
      { given: '羽', nick: '小羽' },
    ],
    male: [
      { given: '哲', nick: '阿哲' },
      { given: '骁', nick: '陆骁' },
      { given: '言', nick: '阿言' },
      { given: '川', nick: '小川' },
      { given: '远', nick: '阿远' },
      { given: '默', nick: '小默' },
    ],
    neutral: [
      { given: '宁', nick: '阿宁' },
      { given: '青', nick: '小青' },
    ],
  },
  young_adult_24_35: {
    female: [
      { given: '小禾', nick: '小禾' },
      { given: '敏', nick: '方姐' },
      { given: '秋桐', nick: '秋桐' },
      { given: '文静', nick: '阿静' },
    ],
    male: [
      { given: '青松', nick: '青松' },
      { given: '泽', nick: '阿泽' },
      { given: '建平', nick: '大平' },
      { given: '东', nick: '阿东' },
    ],
    neutral: [
      { given: '林', nick: '阿林' },
    ],
  },
  midlife_36_55: {
    female: [
      { given: '桂芳', nick: '芳姐' },
      { given: '秋萍', nick: '萍姨' },
      { given: '秀兰', nick: '兰姨' },
      { given: '慧敏', nick: '慧姐' },
    ],
    male: [
      { given: '守海', nick: '老陈' },
      { given: '海生', nick: '老梁' },
      { given: '建国', nick: '老郑' },
      { given: '卫东', nick: '老孙' },
    ],
    neutral: [
      { given: '卫平', nick: '老平' },
    ],
  },
};

export function sampleGroundedPersonalName(
  anchor: Pick<CharacterIdentityAnchor, 'livelihoodId' | 'ageCohort' | 'genderPresentation'>,
  existingCast: readonly CharacterIdentityAnchor[],
  seedStr: string
): PersonalNameProfile {
  if (anchor.livelihoodId === 'college_companion_student') {
    return { surname: '', givenName: '桃子', fullName: '桃子', familiarNick: '桃子' };
  }

  const usedFull = new Set(
    existingCast.map((c) => c.personalName?.fullName).filter(Boolean)
  );
  const usedSurnames = new Set(
    existingCast.map((c) => c.personalName?.surname).filter(Boolean)
  );

  const surnameCandidates = SURNAME_POOL.filter((s) => !usedSurnames.has(s));
  const sPool = surnameCandidates.length > 0 ? surnameCandidates : SURNAME_POOL;
  const surname =
    sPool[parseInt(hash([seedStr, 'surname', anchor.livelihoodId]).slice(0, 6), 16) % sPool.length];

  const gPool =
    GIVEN_POOL_BY_COHORT[anchor.ageCohort]?.[anchor.genderPresentation] ??
    GIVEN_POOL_BY_COHORT.college_18_23.neutral;
  const startIdx =
    parseInt(hash([seedStr, 'given', anchor.livelihoodId]).slice(0, 6), 16) % gPool.length;

  let chosen = gPool[startIdx];
  for (let i = 0; i < gPool.length; i++) {
    const cand = gPool[(startIdx + i) % gPool.length];
    if (!usedFull.has(`${surname}${cand.given}`)) {
      chosen = cand;
      break;
    }
  }

  const fullName = `${surname}${chosen.given}`;
  const familiarNick =
    anchor.ageCohort === 'midlife_36_55' && anchor.genderPresentation === 'male'
      ? `老${surname}`
      : chosen.given.length === 1
        ? `阿${chosen.given}`
        : chosen.given;

  return {
    surname,
    givenName: chosen.given,
    fullName,
    familiarNick,
  };
}

// --- 2. Four-Stage Appellation Derivation (`R0` Scene Impression -> `R1` Handle -> `R2` Named -> `R3` Intimate) ---

function ageNounForImpression(ageCohort: AgeCohort, gender: GenderPresentation): string {
  if (ageCohort === 'midlife_36_55') {
    return gender === 'female' ? '阿姨' : '大叔';
  }
  if (ageCohort === 'young_adult_24_35') {
    return gender === 'female' ? '姑娘' : '青年';
  }
  return gender === 'female' ? '女生' : gender === 'male' ? '男生' : '同学';
}

function visibleVisualCue(anchor: CharacterIdentityAnchor, weather?: string): string {
  const hair = anchor.visual.facialBoneAndFeatures.hairStyleCategory;
  const brow = anchor.visual.facialBoneAndFeatures.browEyeSlope;
  const outer = anchor.visual.layeredAttireAndValueBlock.outerLayer;

  if (anchor.visual.layeredAttireAndValueBlock.silhouetteGeometry === 'grounded_cosplay_craft') {
    return weather === 'rain' ? '护着手缝布帽避雨' : '按着深蓝手缝布帽';
  }
  if (/围裙/.test(outer)) {
    return weather === 'rain' ? '拎着热纸袋系围裙' : '系灰白长围裙';
  }
  if (brow === 'thick_glasses_round_eyes') {
    return '戴黑框眼镜调零件';
  }
  if (/背带/.test(outer) && hair === 'pencil_loose_bun') {
    return '挽着木铅笔发髻夹测绘板';
  }
  if (/马甲/.test(outer) && /反光/.test(outer)) {
    return '穿反光条马甲歇脚';
  }
  if (hair === 'crew_or_buzzed') {
    return '穿深色工装的寸头';
  }
  if (hair === 'coarse_curly_high_pony') {
    return '扎高马尾';
  }
  return '背帆布包';
}

/**
 * Stage `R0` (`recognized: false`):
 * Pure first-sight visual & scene impression. NEVER leaks unobservable real names or hidden night-shift job titles!
 */
export function deriveFirstSightSceneAppellation(params: {
  targetAnchor: CharacterIdentityAnchor;
  placeLabel?: string | null;
  weather?: string;
}): string {
  const { targetAnchor, placeLabel, weather } = params;
  if (targetAnchor.livelihoodId === 'college_companion_student') {
    return '带速写本的散步女生';
  }
  const locPrefix = placeLabel && placeLabel !== '房间' ? `${placeLabel}那位` : '路过那位';
  const cue = visibleVisualCue(targetAnchor, weather);
  const noun = ageNounForImpression(targetAnchor.ageCohort, targetAnchor.genderPresentation);
  return `${locPrefix}${cue}的${noun}`;
}

function shortTradeTag(livelihoodId: string): string {
  if (livelihoodId.startsWith('night_bakery_apprentice')) return '烤早班面包';
  if (livelihoodId.startsWith('watch_bike_eng_student')) return '修车修表';
  if (livelihoodId.startsWith('seawall_tide_observer')) return '海堤看潮';
  if (livelihoodId.startsWith('arch_bridge_survey_student')) return '测绘古桥';
  if (livelihoodId.startsWith('secondhand_shop_owner')) return '看旧货铺';
  if (livelihoodId.startsWith('flower_nursery_auntie')) return '照看花圃';
  if (livelihoodId.startsWith('marine_bio_grad_student')) return '采水样';
  if (livelihoodId.startsWith('boat_repair_uncle')) return '码头修船';
  if (livelihoodId.startsWith('rowing_club_sophomore')) return '划船社';
  if (livelihoodId.startsWith('ceramics_studio_artisan')) return '做陶艺';
  if (livelihoodId.startsWith('campus_radio_freshman')) return '广播站采音';
  if (livelihoodId.startsWith('hardware_key_shopkeeper')) return '五金店';
  if (livelihoodId.startsWith('anime_club_cosplay_student')) return '动漫社外拍';
  if (livelihoodId.startsWith('campus_parcel_courier')) return '跑片区送件';
  return '常来海边';
}

function cohortRank(c: AgeCohort): number {
  return c === 'midlife_36_55' ? 2 : c === 'young_adult_24_35' ? 1 : 0;
}

/**
 * Stage `R1 / R2 / R3`:
 * Asymmetric relational appellation shaped by `(observer age + socialTemperature) × (target age + personalName) × tier`!
 */
export function deriveRelationalAppellation(params: {
  observerAnchor?: CharacterIdentityAnchor;
  targetAnchor: CharacterIdentityAnchor;
  tier: 'R1' | 'R2' | 'R3';
}): { appellation: string; recognized: boolean } {
  const { observerAnchor, targetAnchor, tier } = params;
  const pName = targetAnchor.personalName ?? {
    surname: '林',
    givenName: '知夏',
    fullName: '林知夏',
    familiarNick: '知夏',
  };

  if (targetAnchor.livelihoodId === 'college_companion_student') {
    const obsAge = observerAnchor?.ageCohort ?? 'college_18_23';
    const obsTemp = observerAnchor?.personaFingerprint.socialTemperature ?? 'blunt_warm';
    if (tier === 'R1') return { appellation: '住附近的桃子同学', recognized: true };
    if (tier === 'R3' && obsAge === 'midlife_36_55' && obsTemp === 'blunt_warm') {
      return { appellation: '桃子丫头', recognized: true };
    }
    return { appellation: '桃子', recognized: true };
  }

  const obsRank = cohortRank(observerAnchor?.ageCohort ?? 'college_18_23');
  const tgtRank = cohortRank(targetAnchor.ageCohort);
  const obsTemp: SocialTemperature =
    observerAnchor?.personaFingerprint.socialTemperature ?? 'absorbed_delayed';
  const trade = shortTradeTag(targetAnchor.livelihoodId);
  const s = pName.surname;

  // Stage R1: Acquainted handle (surname + scene/trade role, not yet on intimate given-name terms)
  if (tier === 'R1') {
    if (tgtRank === 2) {
      const kin = targetAnchor.genderPresentation === 'female' ? `${s}姨` : `${s}叔`;
      return { appellation: `${trade}的${kin}`, recognized: false };
    }
    if (obsRank === 2 && tgtRank === 0) {
      return { appellation: `${trade}的小${s}`, recognized: false };
    }
    const suffix =
      targetAnchor.ageCohort === 'college_18_23'
        ? `${s}同学`
        : targetAnchor.genderPresentation === 'female'
          ? `小${s}姐`
          : `${s}师傅`;
    return { appellation: `${trade}的${suffix}`, recognized: false };
  }

  // Stage R2: Formal mutual name recognition (`recognized: true`)
  if (tier === 'R2') {
    if (tgtRank === 2) {
      if (obsRank === 2) {
        return {
          appellation:
            targetAnchor.genderPresentation === 'female' ? `${s}姐` : `老${s}`,
          recognized: true,
        };
      }
      return {
        appellation:
          targetAnchor.genderPresentation === 'female' ? `${s}姨` : `${s}叔`,
        recognized: true,
      };
    }
    // Formal/bounded speakers keep polite full name at R2; warm/casual speakers use given name or Xiao+surname
    if (obsTemp === 'formal_bounded') {
      return { appellation: pName.fullName, recognized: true };
    }
    if (obsRank === 2 && tgtRank <= 1) {
      return {
        appellation:
          pName.givenName.length >= 2 ? pName.givenName : `小${s}`,
        recognized: true,
      };
    }
    return {
      appellation: pName.givenName.length >= 2 ? pName.givenName : pName.fullName,
      recognized: true,
    };
  }

  // Stage R3: Deep shared-stronghold / close friend intimate nickname (`recognized: true`)
  if (tgtRank === 2) {
    if (obsRank === 2) {
      return {
        appellation:
          targetAnchor.genderPresentation === 'female' ? pName.givenName : `老${s}`,
        recognized: true,
      };
    }
    return {
      appellation:
        targetAnchor.genderPresentation === 'female' ? `${s}姨` : `${s}叔`,
      recognized: true,
    };
  }

  if (obsRank === 2 && obsTemp === 'blunt_warm') {
    const endear =
      targetAnchor.genderPresentation === 'female'
        ? `${pName.givenName.slice(-1)}丫头`
        : pName.familiarNick;
    return { appellation: endear, recognized: true };
  }

  // Even formal_bounded drops surname distance at R3!
  return { appellation: pName.familiarNick, recognized: true };
}

function currentAppellationStageRank(rec: AppellationRecord | null): number {
  if (!rec || rec.history.length === 0) return -1;
  const latest = rec.history[rec.history.length - 1];
  if (latest.basis.startsWith('r3_')) return 3;
  if (latest.basis.startsWith('r2_')) return 2;
  if (latest.basis.startsWith('r1_')) return 1;
  return latest.recognized ? 2 : 0;
}

/**
 * Event-driven appellation growth hook:
 * Appends a new timestamped entry into `appellation:${observerId}:${targetId}` ONLY when
 * `(observerId, targetId)` first encounters in a scene (`R0`) or crosses a higher relational stage (`R1 -> R2 -> R3`).
 * Never overwrites handcrafted non-living test fixtures that lack `identityAnchor`!
 */
export function syncLivingAppellation(
  draft: Draft,
  observerId: EntityId,
  targetId: EntityId,
  options: {
    tier?: BondTier;
    eventBasis: string;
    placeId?: EntityId | null;
    weather?: string;
  }
): void {
  if (observerId === targetId) return;
  const observer = draft.entity(observerId);
  const target = draft.entity(targetId);
  if (!observer || !target || !capable(observer, 'person') || !capable(target, 'person')) {
    return;
  }
  if (!target.identityAnchor) return;

  const effectiveTier = options.tier ?? getBondTier(draft, observerId, targetId);
  const targetRank = bondTierRank(effectiveTier);
  const existingRec = draft.read<AppellationRecord>(appellationKey(observerId, targetId));
  const curRank = currentAppellationStageRank(existingRec);

  if (targetRank <= curRank) {
    return;
  }

  if (targetRank === 0) {
    const pId = options.placeId ?? location(draft, targetId);
    const placeLabel = pId ? draft.entity(pId)?.label : null;
    const firstSight = deriveFirstSightSceneAppellation({
      targetAnchor: target.identityAnchor,
      placeLabel,
      weather: options.weather,
    });
    setAppellation(draft, observerId, targetId, {
      appellation: firstSight,
      basis: `r0_first_sight:${options.eventBasis}`,
      recognized: false,
      sinceAt: draft.at,
    });
    return;
  }

  const tierKey = effectiveTier as 'R1' | 'R2' | 'R3';
  const derived = deriveRelationalAppellation({
    observerAnchor: observer.identityAnchor,
    targetAnchor: target.identityAnchor,
    tier: tierKey,
  });

  setAppellation(draft, observerId, targetId, {
    appellation: derived.appellation,
    basis: `${tierKey.toLowerCase()}_${options.eventBasis}`,
    recognized: derived.recognized,
    sinceAt: draft.at,
  });
}

// --- 3. Scene & Audience Aware Direct-Vocative vs Third-Party Bridging Plan for `M5` ---

export function deriveDirectVocativeForAudience(params: {
  speaker: EntityState | null;
  listener: EntityState | null;
  listenerId: EntityId;
  resolvedLabel: string;
  tier: BondTier;
  isUrgentScene?: boolean;
}): string {
  const { speaker, listener, listenerId, resolvedLabel, tier, isUrgentScene } = params;
  if (listenerId === 'w') {
    return '你（熟悉的同行记录者，直接用“你”自然交谈即可，不必加生硬头衔）';
  }
  if (!listener?.identityAnchor) {
    return resolvedLabel;
  }

  // At R0, NEVER yell a 10-char third-person visual impression ("旧街巷系灰白围裙的短发姑娘") to someone's face!
  if (tier === 'R0') {
    const tgtAge = listener.identityAnchor.ageCohort;
    const tgtGender = listener.identityAnchor.genderPresentation;
    const obsAge = speaker?.identityAnchor?.ageCohort ?? 'college_18_23';
    if (tgtAge === 'midlife_36_55') {
      return tgtGender === 'female' ? '阿姨 / 大姐（还不认识名字）' : '师傅 / 大叔（还不认识名字）';
    }
    if (obsAge === 'midlife_36_55' && tgtAge === 'college_18_23') {
      return tgtGender === 'female' ? '小姑娘 / 同学（初见还不认识）' : '小伙子 / 同学（初见还不认识）';
    }
    return '同学 / 哎（初见还不认识名字，省去称呼直接搭话最自然）';
  }

  if (tier === 'R1') {
    // Strip leading trade prefix ("海堤看潮的陈叔" -> "陈叔") when calling them to their face!
    const parts = resolvedLabel.split('的');
    const shortVocative = parts[parts.length - 1] || resolvedLabel;
    return `${shortVocative}（混了个脸熟，当面叫“${shortVocative}”或省掉称呼）`;
  }

  // R2 / R3: intimate recognized name!
  if (isUrgentScene) {
    return `${resolvedLabel}（现场正忙/赶急，直接短促喊“${resolvedLabel}”搭手，省去一切寒暄）`;
  }
  return `${resolvedLabel}（熟人当面可随口叫“${resolvedLabel}”或自然省去主语）`;
}

/**
 * Computes the complete scene-and-audience-sensitive address plan for `sliceForSpeech`:
 * - Distinguishes speaking TO someone (`directVocativeToAudience`) vs speaking ABOUT someone (`thirdPartyReferences`).
 * - When `speaker` knows X by an intimate `R2/R3` name (e.g. `小禾`), checks whether `audienceIds` ALSO recognize X:
 *   - If audience knows X too -> `"小禾"` (shared circle shorthand);
 *   - If audience does NOT recognize X yet -> `"小禾——就是巷口烤早班面包那姑娘"` (natural conversational scene bridge!).
 */
export function buildContextualAddressPlan(params: {
  tablesOrDraft: Tables | Draft;
  speakerId: EntityId;
  audienceIds: EntityId[];
  referencedPersonIds: EntityId[];
  at: Tick;
  isUrgentScene?: boolean;
}): ContextualAddressPlan {
  const { tablesOrDraft, speakerId, audienceIds, referencedPersonIds, at, isUrgentScene } = params;
  const readEnt = (id: EntityId): EntityState | null =>
    tablesOrDraft instanceof Draft
      ? tablesOrDraft.entity(id)
      : tablesOrDraft.getRecord<EntityState>(`e:${id}`);

  const speaker = readEnt(speakerId);
  const primaryListenerId = audienceIds[0] ?? 'w';
  const primaryListener = readEnt(primaryListenerId);
  const audienceTier =
    primaryListenerId === 'w' ? ('R2' as BondTier) : getBondTier(tablesOrDraft, speakerId, primaryListenerId);
  const listenerResolved = resolveAppellationAt(tablesOrDraft, speakerId, primaryListenerId, at, {
    fallbackLabel: primaryListener?.label ?? primaryListenerId,
  });

  const directVocativeToAudience = deriveDirectVocativeForAudience({
    speaker,
    listener: primaryListener,
    listenerId: primaryListenerId,
    resolvedLabel: listenerResolved.label,
    tier: audienceTier,
    isUrgentScene,
  });

  const thirdPartyReferences: ContextualAddressPlan['thirdPartyReferences'] = {};

  for (const refId of referencedPersonIds) {
    if (refId === speakerId || audienceIds.includes(refId)) continue;
    const refEnt = readEnt(refId);
    if (!refEnt || !capable(refEnt, 'person')) continue;

    const tierWithSpeaker = getBondTier(tablesOrDraft, speakerId, refId);
    const speakerApp = resolveAppellationAt(tablesOrDraft, speakerId, refId, at, {
      fallbackLabel: refEnt.identityAnchor
        ? deriveFirstSightSceneAppellation({ targetAnchor: refEnt.identityAnchor })
        : refEnt.label,
    });

    // Check if every listener in audienceIds ALREADY recognizes refId (`recognized: true`)
    const knownToAudience =
      audienceIds.length > 0 &&
      audienceIds.every((audId) => {
        const audApp = resolveAppellationAt(tablesOrDraft, audId, refId, at, {
          fallbackLabel: refEnt.label,
        });
        return audApp.recognized === true;
      });

    let spokenRef = speakerApp.label;
    if (speakerApp.recognized && !knownToAudience && refEnt.identityAnchor) {
      // Speaker knows them intimately ("小禾"), listener doesn't know that name yet -> natural scene bridge!
      const trade = shortTradeTag(refEnt.identityAnchor.livelihoodId);
      const noun = ageNounForImpression(
        refEnt.identityAnchor.ageCohort,
        refEnt.identityAnchor.genderPresentation
      );
      spokenRef = `${speakerApp.label}（就是${trade}那位${noun}）`;
    }

    thirdPartyReferences[refId] = {
      spokenRef,
      tierWithSpeaker,
      knownToAudience,
    };
  }

  return {
    directVocativeToAudience,
    audienceFamiliarityTier: audienceTier,
    thirdPartyReferences,
  };
}
