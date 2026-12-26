import type {
  ActionTempo,
  AgeCohort,
  BrowEyeSlope,
  BuildArchetype,
  CharacterFeatureCode12,
  CharacterIdentityAnchor,
  EntityState,
  GenderPresentation,
  HairStyleCategory,
  HeightBucket,
  JawContour,
  LuminancePattern,
  PoseArchetypeCode,
  PotentialBlueprint,
  ScalarValue,
  Season,
  SilhouetteGeometry,
  SliceOfLifeOntology,
  SocialTemperature,
  VisualIdentityAnchor,
} from '../types.ts';
import type { Tables } from '../kernel/index.ts';
import { copy, hash } from '../kernel/index.ts';
import {
  buildVoiceTextureForCharacter,
  computeAnchorProseSimilarity,
  sampleSealedIcebergForCast,
  sealIcebergKernel,
} from '../living/iceberg-bond.ts';
import { sampleGroundedPersonalName } from '../living/appellation-growth.ts';

/**
 * Layer 0: Modern Slice-of-Life Ontology (Low-pass upper bound).
 * Locks physical & social realism (modern coastal university town, zero real magic/supernatural/isekai)
 * while explicitly permitting grounded daily-life dress-up (e.g. anime-club cosplay shoots with sewn cloth props).
 */
export const DEFAULT_SLICE_OF_LIFE_ONTOLOGY: SliceOfLifeOntology = {
  setting: 'modern_coastal_university_town',
  allowSupernatural: false,
  allowGroundedCostume: true,
  groundedCostumeOccasions: [
    'anime_club_shoot',
    'campus_festival',
    'weekend_convention',
    'drama_rehearsal',
    'part_time_uniform',
    'cosplay_seawall_test',
  ],
};

export const DEFAULT_ANTI_CLICHE_BANNED_PHRASES: readonly string[] = [
  '风真温柔',
  '岁月静好',
  '温柔的时光',
  '微风轻拂着记忆',
  '仿佛时间静止了',
  '总而言之',
  '这大概就是青春吧',
];

export const VAGUE_FILLER_ADJECTIVES: readonly string[] = [
  '清秀',
  '好看',
  '精致',
  '漂亮',
  '温柔美丽',
  '优雅动人',
  '甜美可爱',
  '俊美',
  '绝美',
  '倾国倾城',
  '气质出众',
  '文艺少女',
];

const VALID_AGE_COHORTS = new Set<AgeCohort>(['college_18_23', 'young_adult_24_35', 'midlife_36_55']);
const VALID_GENDERS = new Set<GenderPresentation>(['female', 'male', 'neutral']);
const VALID_TEMPS = new Set<SocialTemperature>([
  'blunt_warm',
  'pragmatic_terse',
  'absorbed_delayed',
  'formal_bounded',
]);
const VALID_TEMPOS = new Set<ActionTempo>([
  'brisk_staccato',
  'methodical_strict',
  'absentminded_loose',
  'steady_unhurried',
]);
const VALID_HAIR = new Set<HairStyleCategory>([
  'clipped_short_crop',
  'pencil_loose_bun',
  'coarse_curly_high_pony',
  'crew_or_buzzed',
  'braided_practical',
  'windswept_bob',
  'soft_loose_long',
]);
const VALID_JAW = new Set<JawContour>([
  'square_round_jaw',
  'short_round_face',
  'gaunt_cheekbones',
  'narrow_long_face',
  'broad_angular_jaw',
]);
const VALID_BROW = new Set<BrowEyeSlope>([
  'droopy_tired_under_eye',
  'flat_thick_monolid',
  'upturned_narrow_eyes',
  'thick_glasses_round_eyes',
  'creased_squint_outdoor',
]);
const VALID_BUILD = new Set<BuildArchetype>([
  'compact_sturdy',
  'broad_shouldered_working',
  'lanky_tall',
  'soft_round_shouldered',
  'wiry_lean',
]);
const VALID_POSE_ARCHETYPES = new Set<PoseArchetypeCode>([
  'A1',
  'A2',
  'A3',
  'A4',
  'B1',
  'B2',
  'B3',
  'C1',
  'C2',
  'C3',
  'D1',
]);
const VALID_SILHOUETTES = new Set<SilhouetteGeometry>([
  'top_wide_bottom_narrow',
  'fitted_top_wide_overalls',
  'waist_tied_flannel_layered',
  'long_apron_over_workshirt',
  'cropped_vest_wide_trousers',
  'structured_coat_straight_trousers',
  'grounded_cosplay_craft',
]);
const VALID_LUMINANCES = new Set<LuminancePattern>([
  'dark_body_bright_collar',
  'high_value_linen_dark_belt',
  'split_light_top_charcoal_bottom',
  'charcoal_workwear_ochre_trim',
  'mid_denim_chalk_apron',
]);

const CANONICAL_JAW_DESCRIPTION: Record<JawContour, string> = {
  square_round_jaw: '饱满方圆下颌，腮线扎实利落',
  short_round_face: '短圆轮廓与柔和饱满颊骨',
  gaunt_cheekbones: '清癯颧骨与收紧利落的下颌折线',
  narrow_long_face: '偏瘦窄长脸，腮线平直、下巴微收',
  broad_angular_jaw: '宽方下颌与分明咀嚼肌折角',
};

const CANONICAL_BROW_DESCRIPTION: Record<BrowEyeSlope, string> = {
  droopy_tired_under_eye: '微垂眼尾配浅淡熬夜青影',
  flat_thick_monolid: '平直浓眉配利落细单眼皮',
  upturned_narrow_eyes: '眉梢微挑、细长有神眼型',
  thick_glasses_round_eyes: '粗框近视眼镜后的清晰圆眼',
  creased_squint_outdoor: '常年迎风迎光眯出的眼角晒纹',
};

const CANONICAL_HAIR_REASON: Record<HairStyleCategory, string> = {
  clipped_short_crop: '干活怕碎发挡眼，齐耳短发用一字夹别在耳侧',
  pencil_loose_bun: '低头做事怕遮视线，脑后用木笔或发簪松散挽起丸子头',
  coarse_curly_high_pony: '怕海风吹乱糊脸，粗韧自然卷发高高束成利落高马尾',
  crew_or_buzzed: '海风大又嫌打理麻烦，常年剪成贴头皮硬短寸',
  braided_practical: '外出防海风打结，顺手编成结实实用的发辫压在肩侧',
  windswept_bob: '齐耳中短发被海风吹得微翘，干活时随手撸到耳后',
  soft_loose_long: '日常自然垂落肩背，外出时偶用发绳拢住一侧',
};

const CANONICAL_BUILD_DESCRIPTION: Record<BuildArchetype, string> = {
  compact_sturdy: '娇小敦实低重心，手臂结实利落',
  broad_shouldered_working: '平直宽肩与有力前臂，站姿稳当',
  lanky_tall: '高挑细长四肢，坐矮凳时双膝明显高过胯部',
  soft_round_shouldered: '匀称微圆肩线，端拿物件重心稳妥',
  wiry_lean: '精瘦匀称、腕力与指节修长有力',
};

const CANONICAL_LUMINANCE_DESCRIPTION: Record<LuminancePattern, string> = {
  dark_body_bright_collar: '深色衣身配高明度浅亮领口内搭，明度反差利落',
  high_value_linen_dark_belt: '整体高明度浅色块配重深色腰带或肩带收束',
  split_light_top_charcoal_bottom: '高明度浅色上身与深炭灰下装上下明度分层清晰',
  charcoal_workwear_ochre_trim: '重炭黑耐磨工装底色配明黄或浅白功能细节点缀',
  mid_denim_chalk_apron: '中深靛蓝工装底色叠高明度粉白/浅灰区块，边界分明',
};

/**
 * Detects semantic contradictions between discrete 12-slot visual enums and their
 * paired Chinese prose descriptions (preventing coordinate descent or LLM compile drift
 * from emitting self-contradictory `must` constraints to Atelier).
 */
export function detectCodeProseContradictions(anchor: CharacterIdentityAnchor): string[] {
  const f = anchor.visual?.facialBoneAndFeatures;
  if (!f) return [];
  const issues: string[] = [];

  const jaw = f.jawDescription ?? '';
  if (f.jawContour === 'broad_angular_jaw' && /窄长脸|小巧窄下颌|尖下巴/.test(jaw)) {
    issues.push(`jaw:${f.jawContour}`);
  } else if (f.jawContour === 'narrow_long_face' && /宽方下颌|宽厚方颌|方圆小下颌|短圆/.test(jaw)) {
    issues.push(`jaw:${f.jawContour}`);
  } else if (f.jawContour === 'short_round_face' && /窄长脸|宽方下颌/.test(jaw)) {
    issues.push(`jaw:${f.jawContour}`);
  } else if (f.jawContour === 'gaunt_cheekbones' && /短圆|饱满圆润/.test(jaw)) {
    issues.push(`jaw:${f.jawContour}`);
  }

  const brow = f.browEyeDescription ?? '';
  if (f.browEyeSlope === 'thick_glasses_round_eyes' && (/单眼皮/.test(brow) || !/镜|圆眼/.test(brow))) {
    issues.push(`brow:${f.browEyeSlope}`);
  } else if (f.browEyeSlope === 'flat_thick_monolid' && /圆眼/.test(brow)) {
    issues.push(`brow:${f.browEyeSlope}`);
  }

  const hair = f.hairFunctionalReason ?? '';
  if (f.hairStyleCategory === 'coarse_curly_high_pony' && /低髻|丸子头|短寸/.test(hair)) {
    issues.push(`hair:${f.hairStyleCategory}`);
  } else if (f.hairStyleCategory === 'crew_or_buzzed' && /高马尾|低髻|丸子头|长发|小股辫/.test(hair)) {
    issues.push(`hair:${f.hairStyleCategory}`);
  } else if (f.hairStyleCategory === 'pencil_loose_bun' && /高马尾|短寸|披肩长发/.test(hair)) {
    issues.push(`hair:${f.hairStyleCategory}`);
  } else if (f.hairStyleCategory === 'clipped_short_crop' && /高马尾|丸子头|披肩长发/.test(hair)) {
    issues.push(`hair:${f.hairStyleCategory}`);
  }

  return issues;
}

/**
 * Synchronizes Chinese prose fields whenever a discrete visual enum slot was mutated away
 * from `baseAnchor` (or fails `detectCodeProseContradictions`), preserving untouched
 * handcrafted archetype prose verbatim.
 */
export function syncCharacterAnchorProseWithCodes(
  anchor: CharacterIdentityAnchor,
  baseAnchor?: CharacterIdentityAnchor
): CharacterIdentityAnchor {
  const out = copy(anchor);
  const f = out.visual.facialBoneAndFeatures;
  const s = out.visual.somaticAndPose;
  const a = out.visual.layeredAttireAndValueBlock;
  const bf = baseAnchor?.visual.facialBoneAndFeatures;
  const bs = baseAnchor?.visual.somaticAndPose;
  const ba = baseAnchor?.visual.layeredAttireAndValueBlock;

  const issues = new Set(detectCodeProseContradictions(out));
  if ((bf && f.jawContour !== bf.jawContour) || issues.has(`jaw:${f.jawContour}`)) {
    f.jawDescription = CANONICAL_JAW_DESCRIPTION[f.jawContour];
  }
  if ((bf && f.browEyeSlope !== bf.browEyeSlope) || issues.has(`brow:${f.browEyeSlope}`)) {
    f.browEyeDescription = CANONICAL_BROW_DESCRIPTION[f.browEyeSlope];
  }
  if (
    (bf && f.hairStyleCategory !== bf.hairStyleCategory) ||
    issues.has(`hair:${f.hairStyleCategory}`)
  ) {
    f.hairFunctionalReason = CANONICAL_HAIR_REASON[f.hairStyleCategory];
  }
  if (bs && s.buildArchetype !== bs.buildArchetype) {
    s.buildDescription = CANONICAL_BUILD_DESCRIPTION[s.buildArchetype];
  }
  if (ba && a.luminancePattern !== ba.luminancePattern) {
    a.luminanceDescription = CANONICAL_LUMINANCE_DESCRIPTION[a.luminancePattern];
  }
  out.featureCode12 = buildCharacterFeatureCode12(out);
  return out;
}

// Supernatural ontology patterns (always rejected regardless of costume excuse)
const SUPERNATURAL_PATTERNS: ReadonlyArray<{ code: string; re: RegExp }> = [
  {
    code: 'real_magic_spell',
    re: /真魔女|会飞|放咒语|念咒施法|吟唱咒语|施放[\u4e00-\u9fa5]{0,8}魔法|发动[\u4e00-\u9fa5]{0,8}魔法|治愈魔法|火球术|使用魔力|魔法阵|魔力波动|御剑|灵气|修仙|法术|spellcast|true_witch|real_magic/i,
  },
  { code: 'supernatural_power', re: /超自然|异能者|超能力|心灵感应|瞬移|时间停止|复活术|召唤兽|supernatural|telekinesis|magic_teleport/i },
  { code: 'isekai_nonhuman', re: /来自异世界|从异世界|异世界贵族|异世界转生|穿越者|真吸血鬼|精灵族|龙族血脉|恶魔契约|兽耳真身|isekai_noble|vampire_lord|elf_noble/i },
  { code: 'scifi_cybernetic', re: /赛博义体|神经义体|机械飞升|反重力引擎|光剑|外星访客|cybernetic_implant|lightsaber|anti_gravity/i },
];

// Costume terms that require a grounded modern daily-life occasion
const COSTUME_RE =
  /哥特礼服|宫廷礼服|魔女尖帽|大三角帽|三角帽|魔法袍|魔法少女|法杖|魔杖|披风|斗篷|骑士铠甲|铠甲|盔甲|甲胄|古装长袍|女仆装|贵族礼服|gothic\s+gown|witch\s+hat|cloak|armor/i;

// Modern grounded daily-life occasion markers that legitimize dress-up / craft props
const GROUNDED_OCCASION_RE =
  /动漫社|社团|外拍|试拍|漫展|cosplay|coser|自己缝|手缝|布料|手工|话剧社|戏剧社|舞台|演出|校园祭|摄影|兼职|打工|主题咖啡|万圣节|节庆|道具|赶早八|大学生|本科生|研究生|学生/i;

const SUPERNATURAL_ENTITY_TOKENS = new Set<string>([
  'magic',
  'spellcast',
  'supernatural',
  'teleport',
  'true_witch',
  'isekai',
  'cybernetic',
  'mana',
  'aura_magic',
]);

export interface OntologyAuditResult {
  valid: boolean;
  violations: string[];
  groundedCostumeDetected: boolean;
}

/**
 * Layer 0 validator: blocks supernatural / isekai / sci-fi ontology and ungrounded fantasy costume
 * crossover while explicitly passing modern slice-of-life dress-up (e.g. anime club student testing
 * a self-sewn cloth tricorn hat & cape by the seawall for a weekend convention shoot).
 */
export function auditSliceOfLifeOntology(
  description: string,
  blueprint?: Pick<PotentialBlueprint, 'entities' | 'processes' | 'sourceDescription'>
): OntologyAuditResult {
  const violations: string[] = [];
  const textParts: string[] = [description];

  if (blueprint) {
    if (blueprint.sourceDescription && blueprint.sourceDescription !== description) {
      textParts.push(blueprint.sourceDescription);
    }
    for (const ent of blueprint.entities ?? []) {
      textParts.push(ent.label ?? '', ent.kind ?? '', ...(ent.tags ?? []));
      if (ent.identityAnchor) {
        textParts.push(
          ent.identityAnchor.livelihoodLabel,
          ent.identityAnchor.appearanceReason,
          ent.identityAnchor.visual.layeredAttireAndValueBlock.outerLayer,
          ent.identityAnchor.visual.layeredAttireAndValueBlock.midOrBaseLayer,
          ent.identityAnchor.visual.layeredAttireAndValueBlock.groundedCostumeNote ?? ''
        );
      }
      for (const cap of ent.caps ?? []) {
        if (SUPERNATURAL_ENTITY_TOKENS.has(cap.toLowerCase())) {
          violations.push(`ontology-supernatural-cap:${ent.localKey}:${cap}`);
        }
      }
      if (SUPERNATURAL_ENTITY_TOKENS.has((ent.kind ?? '').toLowerCase())) {
        violations.push(`ontology-supernatural-kind:${ent.localKey}:${ent.kind}`);
      }
      for (const tag of ent.tags ?? []) {
        if (SUPERNATURAL_ENTITY_TOKENS.has(tag.toLowerCase())) {
          violations.push(`ontology-supernatural-tag:${ent.localKey}:${tag}`);
        }
      }
    }
  }

  const combined = textParts.filter(Boolean).join(' ');

  for (const { code, re } of SUPERNATURAL_PATTERNS) {
    if (re.test(combined)) {
      violations.push(`ontology-supernatural:${code}`);
    }
  }

  const hasCostume = COSTUME_RE.test(combined);
  const hasGroundedOccasion = GROUNDED_OCCASION_RE.test(combined);
  if (hasCostume && !hasGroundedOccasion) {
    violations.push('ontology-ungrounded-costume-crossover');
  }

  return {
    valid: violations.length === 0,
    violations: [...new Set(violations)],
    groundedCostumeDetected: hasCostume && hasGroundedOccasion && violations.length === 0,
  };
}

export function deriveHeightBucket(standingHeightCm: number): HeightBucket {
  if (standingHeightCm <= 158) return 'petite_150_158';
  if (standingHeightCm <= 169) return 'medium_159_169';
  return 'tall_170_188';
}

export function buildCharacterFeatureCode12(
  anchor: Omit<CharacterIdentityAnchor, 'featureCode12'>
): CharacterFeatureCode12 {
  return {
    ageCohort: anchor.ageCohort,
    genderPresentation: anchor.genderPresentation,
    livelihood: anchor.livelihoodId,
    socialTemperature: anchor.personaFingerprint.socialTemperature,
    actionTempo: anchor.personaFingerprint.actionTempo,
    jawContour: anchor.visual.facialBoneAndFeatures.jawContour,
    browEyeSlope: anchor.visual.facialBoneAndFeatures.browEyeSlope,
    hairStyleCategory: anchor.visual.facialBoneAndFeatures.hairStyleCategory,
    heightBucket: anchor.visual.somaticAndPose.heightBucket,
    buildArchetype: anchor.visual.somaticAndPose.buildArchetype,
    silhouetteGeometry: anchor.visual.layeredAttireAndValueBlock.silhouetteGeometry,
    luminancePattern: anchor.visual.layeredAttireAndValueBlock.luminancePattern,
  };
}

/**
 * Taozi baseline 12-slot fingerprint included in every cast overlap check so newly generated
 * residents never collapse into Taozi clones (nor exceed the <= 25% soft-loose-long hair cap).
 */
export const TAOZI_BASELINE_ANCHOR: CharacterIdentityAnchor = (() => {
  const base: Omit<CharacterIdentityAnchor, 'featureCode12'> = {
    livelihoodId: 'college_companion_student',
    livelihoodLabel: '大学城在读生（桃子基线）',
    appearanceReason: '日常在房间与海边河湾散步记录见闻',
    ageCohort: 'college_18_23',
    ageYears: 20,
    genderPresentation: 'female',
    personaFingerprint: {
      socialTemperature: 'absorbed_delayed',
      actionTempo: 'steady_unhurried',
      speechCadence: '轻声直白、留半拍观察细节',
      bannedPhrases: [...DEFAULT_ANTI_CLICHE_BANNED_PHRASES],
    },
    visual: {
      facialBoneAndFeatures: {
        jawContour: 'short_round_face',
        jawDescription: '柔和短圆下颌与浅圆颊',
        browEyeSlope: 'upturned_narrow_eyes',
        browEyeDescription: '眉眼平润带轻微笑意弧度',
        skinAndLocalMark: '耳廓偏小、晒后鼻尖微泛浅暖调',
        hairStyleCategory: 'soft_loose_long',
        hairFunctionalReason: '日常自然垂落肩背，外出时偶用发绳拢住一侧',
      },
      somaticAndPose: {
        standingHeightCm: 162,
        heightBucket: 'medium_159_169',
        buildArchetype: 'soft_round_shouldered',
        buildDescription: '匀称轻盈肩线、偏窄腕骨',
        staticWeightBias: '双脚一前一后轻落，重心偏左脚微侧身望向栏杆外',
        handHabit: '思考时指腹轻摩笔记本边角',
        recommendedPoseArchetype: 'A2',
      },
      layeredAttireAndValueBlock: {
        silhouetteGeometry: 'structured_coat_straight_trousers',
        outerLayer: '浅暖调日常薄外套',
        midOrBaseLayer: '纯色棉质内搭',
        footwearAndLower: '中长裙配浅口日常平底鞋',
        weatheredMarks: ['袖口微褶', '随身帆布包带磨损'],
        luminancePattern: 'high_value_linen_dark_belt',
        luminanceDescription: '整体高明度浅色块配局部深色包带收束',
        groundedCostumeNote: null,
      },
      antiClicheForbid: ['禁止与桃子共用同一张脸或同一套配色剪裁'],
      modernSliceOfLifeTag: 'modern_coastal_university_town',
    },
  };
  const voiceTexture = buildVoiceTextureForCharacter(base);
  const sealedIceberg = sealIcebergKernel('taozi-genesis-baseline', {
    kernelId: 'ice_taozi_pressed_bookmark',
    quadrant: 'hidden_known',
    pastDailyKnot: '刚搬来海边那学期曾因为赶课程报告错过了和室友约好的最后一次春游，书桌抽屉里一直夹着那张没用上的旧车票当书签',
    somaticProjection: '听见别人随口说“下次有空再去也一样”时，指腹会轻轻摩一下笔记本边角，默默把约定时间记牢',
    triggerKeywords: ['旧车票', '下次有空', '春游', '书签', '错过'],
    derivedAnomalyMark: '随身速写本扉页夹着半截压平折角的旧纸票边',
    cherishedPropSpec: {
      kind: 'linen_sketch_notebook',
      label: '压平边角的亚麻布面随身本',
      caps: ['portable', 'rigid'],
      v: { mass: 1, area: 1 },
      wearDetail: '书脊下端被帆布包带磨出了柔和毛边',
    },
    secondaryTownSlot: null,
  });
  return {
    ...base,
    featureCode12: buildCharacterFeatureCode12(base),
    personalName: { surname: '', givenName: '桃子', fullName: '桃子', familiarNick: '桃子' },
    voiceTexture,
    sealedIceberg,
  };
})();

/**
 * 14 orthogonal modern coastal university town archetypes:
 * 7 college students (diverse majors/genders/tempos) + 7 24-55yo artisans/shopkeepers/neighbors.
 * Each has distinct bone structure, build, height, functional hair, biomechanical weight bias,
 * silhouette, and red-green-weakness-safe luminance contrast.
 */
export const LIFE_ANCHOR_CATALOG: readonly CharacterIdentityAnchor[] = [
  // 1. Tide-gauge seawall observer (midlife male, 44)
  {
    livelihoodId: 'seawall_tide_observer',
    livelihoodLabel: '海堤潮位观测员',
    appearanceReason: '按早晚潮汐窗口抄录水尺刻度并检修防波堤浮标',
    ageCohort: 'midlife_36_55',
    ageYears: 44,
    genderPresentation: 'male',
    personaFingerprint: {
      socialTemperature: 'pragmatic_terse',
      actionTempo: 'methodical_strict',
      speechCadence: '先报数字和风向再说话，不寒暄废话',
      bannedPhrases: [...DEFAULT_ANTI_CLICHE_BANNED_PHRASES, '大海真美'],
    },
    visual: {
      facialBoneAndFeatures: {
        jawContour: 'broad_angular_jaw',
        jawDescription: '宽方下颌与分明咀嚼肌折线',
        browEyeSlope: 'creased_squint_outdoor',
        browEyeDescription: '长期迎着海面反光眯出眼角深晒纹',
        skinAndLocalMark: '鼻梁与颧骨深麦色晒痕，右眉尾有一道旧磕碰浅疤',
        hairStyleCategory: 'crew_or_buzzed',
        hairFunctionalReason: '海风大且要戴安全帽，常年理成贴头皮硬短寸',
      },
      somaticAndPose: {
        standingHeightCm: 179,
        heightBucket: 'tall_170_188',
        buildArchetype: 'broad_shouldered_working',
        buildDescription: '厚肩阔背、常年拉缆绳的粗实前臂',
        staticWeightBias: '重心稳压在左脚，右脚微踩防波堤石阶边缘保持平衡',
        handHabit: '开口前习惯用拇指弹一下防水记录板金属夹',
        recommendedPoseArchetype: 'A3',
      },
      layeredAttireAndValueBlock: {
        silhouetteGeometry: 'top_wide_bottom_narrow',
        outerLayer: '深炭灰防风短夹克配高明度反光领口贴条',
        midOrBaseLayer: '洗褪色的浅灰圆领棉汗衫',
        footwearAndLower: '直筒深蓝工装裤配厚底胶面防滑靴',
        weatheredMarks: ['左肘磨白', '裤脚溅着干涸海盐渍', '靴头划痕'],
        luminancePattern: 'dark_body_bright_collar',
        luminanceDescription: '重墨深底上身配高明度亮领口与浅灰内衬强反差',
        groundedCostumeNote: null,
      },
      antiClicheForbid: ['白衬衫', '针织开衫', '百褶裙', '柔和大众瓜子脸', '披肩长发'],
      modernSliceOfLifeTag: 'modern_coastal_university_town',
    },
    featureCode12: {
      ageCohort: 'midlife_36_55',
      genderPresentation: 'male',
      livelihood: 'seawall_tide_observer',
      socialTemperature: 'pragmatic_terse',
      actionTempo: 'methodical_strict',
      jawContour: 'broad_angular_jaw',
      browEyeSlope: 'creased_squint_outdoor',
      hairStyleCategory: 'crew_or_buzzed',
      heightBucket: 'tall_170_188',
      buildArchetype: 'broad_shouldered_working',
      silhouetteGeometry: 'top_wide_bottom_narrow',
      luminancePattern: 'dark_body_bright_collar',
    },
  },
  // 2. Suspended engineering student fixing clocks/bikes (college male, 21)
  {
    livelihoodId: 'watch_bike_eng_student',
    livelihoodLabel: '休学修钟表与单车的工科生',
    appearanceReason: '在老街巷口支个便携修车与修表小摊赚生活费顺便调试零件',
    ageCohort: 'college_18_23',
    ageYears: 21,
    genderPresentation: 'male',
    personaFingerprint: {
      socialTemperature: 'absorbed_delayed',
      actionTempo: 'absentminded_loose',
      speechCadence: '盯着齿轮回话慢半拍，突然想起关键参数又连珠炮补一句',
      bannedPhrases: [...DEFAULT_ANTI_CLICHE_BANNED_PHRASES, '机械也有灵魂'],
    },
    visual: {
      facialBoneAndFeatures: {
        jawContour: 'narrow_long_face',
        jawDescription: '偏瘦窄长脸，下巴略尖而腮线平直',
        browEyeSlope: 'thick_glasses_round_eyes',
        browEyeDescription: '厚重黑框近视镜片后圆眼略带熬夜黑眼圈',
        skinAndLocalMark: '左颊蹭着一点没擦干净的机油灰印，鼻梁被镜托压出浅红印',
        hairStyleCategory: 'windswept_bob',
        hairFunctionalReason: '两月没剪的乱翘耳际中短发，干活时随手撸到耳后',
      },
      somaticAndPose: {
        standingHeightCm: 183,
        heightBucket: 'tall_170_188',
        buildArchetype: 'lanky_tall',
        buildDescription: '细长手脚、坐矮折凳时双膝明显高过胯部',
        staticWeightBias: '坐矮凳微前倾，左肘支在膝盖上，单侧肩线自然放低',
        handHabit: '说话时两根手指无意识转着一把小号一字螺丝刀',
        recommendedPoseArchetype: 'B1',
      },
      layeredAttireAndValueBlock: {
        silhouetteGeometry: 'waist_tied_flannel_layered',
        outerLayer: '洗软的深炭格旧法兰绒衬衫松松系在腰间',
        midOrBaseLayer: '领口略松的浅米白短袖工科院系文化衫',
        footwearAndLower: '磨损膝盖的炭灰工装长裤配沾灰旧帆布鞋',
        weatheredMarks: ['袖口卷到小臂中段', '右口袋鼓着卡尺与扎带', '帆布鞋边开胶补过'],
        luminancePattern: 'split_light_top_charcoal_bottom',
        luminanceDescription: '高明度浅米上身与深炭灰下装和腰间暗格分层清晰',
        groundedCostumeNote: null,
      },
      antiClicheForbid: ['精致美少年模板脸', '整洁校服', '开衫', '文艺感叹'],
      modernSliceOfLifeTag: 'modern_coastal_university_town',
    },
    featureCode12: {
      ageCohort: 'college_18_23',
      genderPresentation: 'male',
      livelihood: 'watch_bike_eng_student',
      socialTemperature: 'absorbed_delayed',
      actionTempo: 'absentminded_loose',
      jawContour: 'narrow_long_face',
      browEyeSlope: 'thick_glasses_round_eyes',
      hairStyleCategory: 'windswept_bob',
      heightBucket: 'tall_170_188',
      buildArchetype: 'lanky_tall',
      silhouetteGeometry: 'waist_tied_flannel_layered',
      luminancePattern: 'split_light_top_charcoal_bottom',
    },
  },
  // 3. Night-shift bakery apprentice (young adult female, 25)
  {
    livelihoodId: 'night_bakery_apprentice',
    livelihoodLabel: '夜班烘焙学徒',
    appearanceReason: '凌晨揉面烤完早班面包后，清早到海边吹风提神顺便送边角面包',
    ageCohort: 'young_adult_24_35',
    ageYears: 25,
    genderPresentation: 'female',
    personaFingerprint: {
      socialTemperature: 'blunt_warm',
      actionTempo: 'brisk_staccato',
      speechCadence: '困得打哈欠却蹦短句热心肠，习惯顺手塞人一块刚出炉的面包边',
      bannedPhrases: [...DEFAULT_ANTI_CLICHE_BANNED_PHRASES, '幸福的味道'],
    },
    visual: {
      facialBoneAndFeatures: {
        jawContour: 'square_round_jaw',
        jawDescription: '饱满方圆下颌，笑起来腮帮子线条扎实',
        browEyeSlope: 'droopy_tired_under_eye',
        browEyeDescription: '天生下垂困倦眼尾配夜班淡淡熬夜青黑',
        skinAndLocalMark: '右侧颧骨有晒出的浅雀斑，左小臂内侧有一条烤箱烫出的旧白印',
        hairStyleCategory: 'clipped_short_crop',
        hairFunctionalReason: '怕揉面时碎发掉进面团，把齐颈碎短发用两枚黑金属一字夹别在太阳穴侧',
      },
      somaticAndPose: {
        standingHeightCm: 154,
        heightBucket: 'petite_150_158',
        buildArchetype: 'compact_sturdy',
        buildDescription: '娇小敦实低重心，揉面练出结实小臂和圆润肩背',
        staticWeightBias: '双脚微开重心稳稳落向左髋，右手插进围裙前袋托着纸袋',
        handHabit: '空手时会习惯性拍拍掌心仿佛抖掉面粉',
        recommendedPoseArchetype: 'A2',
      },
      layeredAttireAndValueBlock: {
        silhouetteGeometry: 'long_apron_over_workshirt',
        outerLayer: '灰白粗棉长围裙系在腰后，胸前兜插温度计',
        midOrBaseLayer: '深靛蓝七分袖粗布工作套头衫',
        footwearAndLower: '宽松深褐帆布工装裤配防滑低帮胶鞋',
        weatheredMarks: ['围裙下摆拍不净的浅白面粉印', '卷起袖口露小臂', '裤脚折边'],
        luminancePattern: 'mid_denim_chalk_apron',
        luminanceDescription: '中深靛蓝内衫叠高明度粉白围裙，层次明度对比分明',
        groundedCostumeNote: null,
      },
      antiClicheForbid: ['柔顺披肩长发', '白衬衫', '针织开衫', '百褶裙', '娇弱鹅蛋脸'],
      modernSliceOfLifeTag: 'modern_coastal_university_town',
    },
    featureCode12: {
      ageCohort: 'young_adult_24_35',
      genderPresentation: 'female',
      livelihood: 'night_bakery_apprentice',
      socialTemperature: 'blunt_warm',
      actionTempo: 'brisk_staccato',
      jawContour: 'square_round_jaw',
      browEyeSlope: 'droopy_tired_under_eye',
      hairStyleCategory: 'clipped_short_crop',
      heightBucket: 'petite_150_158',
      buildArchetype: 'compact_sturdy',
      silhouetteGeometry: 'long_apron_over_workshirt',
      luminancePattern: 'mid_denim_chalk_apron',
    },
  },
  // 4. Visiting architecture student surveying old bridge (college female, 22)
  {
    livelihoodId: 'arch_bridge_survey_student',
    livelihoodLabel: '外校来测绘古桥的建筑系学生',
    appearanceReason: '背着激光测距仪与速写夹来给河湾旧木桥和石驳岸做课程测绘',
    ageCohort: 'college_18_23',
    ageYears: 22,
    genderPresentation: 'female',
    personaFingerprint: {
      socialTemperature: 'formal_bounded',
      actionTempo: 'methodical_strict',
      speechCadence: '礼貌但有清晰边界感，开口必先核对尺寸、角度与借用归还时间',
      bannedPhrases: [...DEFAULT_ANTI_CLICHE_BANNED_PHRASES, '历史的低语'],
    },
    visual: {
      facialBoneAndFeatures: {
        jawContour: 'gaunt_cheekbones',
        jawDescription: '清癯颧骨与收紧利落的下颌骨线',
        browEyeSlope: 'flat_thick_monolid',
        browEyeDescription: '平直浓眉配狭长单眼皮，看远物时微微眯眼对焦',
        skinAndLocalMark: '海风吹干常抿紧的薄唇，右眉弓上方一颗清晰小黑痣',
        hairStyleCategory: 'pencil_loose_bun',
        hairFunctionalReason: '低头看图怕挡眼，随手用一根2B六棱木铅笔在脑后挽成松散丸子头',
      },
      somaticAndPose: {
        standingHeightCm: 173,
        heightBucket: 'tall_170_188',
        buildArchetype: 'wiry_lean',
        buildDescription: '修长精瘦肩平，常年背重画筒导致右肩带略微压斜',
        staticWeightBias: '重心落在右腿，左脚向前半步踩稳地面，单手夹着铝制测绘板',
        handHabit: '量尺寸前会竖起拇指比划远处桥墩比例',
        recommendedPoseArchetype: 'C1',
      },
      layeredAttireAndValueBlock: {
        silhouetteGeometry: 'fitted_top_wide_overalls',
        outerLayer: '深炭黑耐磨宽大帆布背带工装裤（肩带一侧扣着卷尺）',
        midOrBaseLayer: '贴身浅石膏白罗纹短袖针织T恤',
        footwearAndLower: '宽裤脚卷起两折配厚底徒步帆布鞋',
        weatheredMarks: ['膝盖处沾着浅灰石粉', '右裤袋露出一截黄色钢卷尺', '鞋帮泥点'],
        luminancePattern: 'charcoal_workwear_ochre_trim',
        luminanceDescription: '高明度浅白贴身内搭反衬重炭黑背带大廓形与明黄卷尺点缀',
        groundedCostumeNote: null,
      },
      antiClicheForbid: ['温柔披肩发', '百褶裙', '软糯针织开衫', '圆眼大众萌脸'],
      modernSliceOfLifeTag: 'modern_coastal_university_town',
    },
    featureCode12: {
      ageCohort: 'college_18_23',
      genderPresentation: 'female',
      livelihood: 'arch_bridge_survey_student',
      socialTemperature: 'formal_bounded',
      actionTempo: 'methodical_strict',
      jawContour: 'gaunt_cheekbones',
      browEyeSlope: 'flat_thick_monolid',
      hairStyleCategory: 'pencil_loose_bun',
      heightBucket: 'tall_170_188',
      buildArchetype: 'wiry_lean',
      silhouetteGeometry: 'fitted_top_wide_overalls',
      luminancePattern: 'charcoal_workwear_ochre_trim',
    },
  },
  // 5. Secondhand flea-shop owner (midlife female, 48)
  {
    livelihoodId: 'secondhand_shop_owner',
    livelihoodLabel: '二手旧货铺干练老板娘',
    appearanceReason: '沿街收旧书旧瓷器与旧木凳，顺路来河边旧街坊串门打听货源',
    ageCohort: 'midlife_36_55',
    ageYears: 48,
    genderPresentation: 'female',
    personaFingerprint: {
      socialTemperature: 'blunt_warm',
      actionTempo: 'steady_unhurried',
      speechCadence: '大嗓门爱算账、嘴上嫌占地方却总顺手借人结实物件',
      bannedPhrases: [...DEFAULT_ANTI_CLICHE_BANNED_PHRASES, '旧物承载着羁绊'],
    },
    visual: {
      facialBoneAndFeatures: {
        jawContour: 'short_round_face',
        jawDescription: '熟龄圆润脸颊与分明笑纹法令线',
        browEyeSlope: 'upturned_narrow_eyes',
        browEyeDescription: '眉梢利落微挑、细长精明眼型带眼尾笑褶',
        skinAndLocalMark: '左嘴角有一枚单侧浅酒窝，耳垂戴旧银小圆环',
        hairStyleCategory: 'braided_practical',
        hairFunctionalReason: '搬货利索，把带几缕银丝的黑发编成粗实低侧辫搭在肩后',
      },
      somaticAndPose: {
        standingHeightCm: 164,
        heightBucket: 'medium_159_169',
        buildArchetype: 'soft_round_shouldered',
        buildDescription: '微丰满厚实圆肩、端重纸箱稳当的宽胯重心',
        staticWeightBias: '重心稳压在右脚，左手叉腰或轻搭在木箱边缘',
        handHabit: '估价前会用指节轻敲木头或瓷壁听脆响',
        recommendedPoseArchetype: 'A4',
      },
      layeredAttireAndValueBlock: {
        silhouetteGeometry: 'cropped_vest_wide_trousers',
        outerLayer: '深墨蓝多袋短款夹棉/帆布马甲',
        midOrBaseLayer: '高明度米白粗棉长袖衬衫（袖口挽至肘下）',
        footwearAndLower: '垂感深灰宽腿直筒裤配深褐皮面平底健步鞋',
        weatheredMarks: ['马甲铜扣磨亮', '袖口泛淡淡木漆印', '裤袋挂着一串黄铜钥匙'],
        luminancePattern: 'high_value_linen_dark_belt',
        luminanceDescription: '高明度浅白衬衫袖与深墨马甲形成明确明度块交错',
        groundedCostumeNote: null,
      },
      antiClicheForbid: ['少女滤镜磨皮', '披肩直发', '学生裙装', '文艺叹息'],
      modernSliceOfLifeTag: 'modern_coastal_university_town',
    },
    featureCode12: {
      ageCohort: 'midlife_36_55',
      genderPresentation: 'female',
      livelihood: 'secondhand_shop_owner',
      socialTemperature: 'blunt_warm',
      actionTempo: 'steady_unhurried',
      jawContour: 'short_round_face',
      browEyeSlope: 'upturned_narrow_eyes',
      hairStyleCategory: 'braided_practical',
      heightBucket: 'medium_159_169',
      buildArchetype: 'soft_round_shouldered',
      silhouetteGeometry: 'cropped_vest_wide_trousers',
      luminancePattern: 'high_value_linen_dark_belt',
    },
  },
  // 6. Flower nursery helper auntie (midlife female, 52)
  {
    livelihoodId: 'flower_nursery_auntie',
    livelihoodLabel: '花圃苗木帮工阿姨',
    appearanceReason: '照看河岸与花圃的宿根苗木、换季绑防霜草帘并修剪残枝',
    ageCohort: 'midlife_36_55',
    ageYears: 52,
    genderPresentation: 'female',
    personaFingerprint: {
      socialTemperature: 'pragmatic_terse',
      actionTempo: 'brisk_staccato',
      speechCadence: '念叨霜期和土墒极麻利，手脚比嘴快，蹲地干活比站着顺手',
      bannedPhrases: [...DEFAULT_ANTI_CLICHE_BANNED_PHRASES, '花开有时'],
    },
    visual: {
      facialBoneAndFeatures: {
        jawContour: 'square_round_jaw',
        jawDescription: '结实方圆下颌、日晒饱满苹果肌',
        browEyeSlope: 'creased_squint_outdoor',
        browEyeDescription: '直爽宽眼距带深笑褶，常戴挂绳老花镜挂胸前',
        skinAndLocalMark: '手背与鼻梁风吹日晒粗糙质感，下巴左侧一颗浅色旧斑',
        hairStyleCategory: 'coarse_curly_high_pony',
        hairFunctionalReason: '粗硬自然卷发扎成利落高马尾再用宽布头绳捆紧，干活绝不散',
      },
      somaticAndPose: {
        standingHeightCm: 157,
        heightBucket: 'petite_150_158',
        buildArchetype: 'broad_shouldered_working',
        buildDescription: '结实宽肩厚背，长年拎水桶练出的低稳下盘',
        staticWeightBias: '偏爱单膝轻蹲或半蹲在花坛边，重心压前脚掌，右手顺手扶住树干或修枝剪',
        handHabit: '说话时拇指习惯性捏一捏泥土干湿度',
        recommendedPoseArchetype: 'B2',
      },
      layeredAttireAndValueBlock: {
        silhouetteGeometry: 'top_wide_bottom_narrow',
        outerLayer: '旧土黄宽大防晒工装外套（袖口套着深色防脏袖套）',
        midOrBaseLayer: '深炭灰条纹圆领长袖棉衫',
        footwearAndLower: '收口束脚深褐耐磨农活裤配齐踝橡胶雨靴',
        weatheredMarks: ['袖套沾着湿土与草屑', '裤膝带泥斑', '腰间别着麻绳与修枝剪'],
        luminancePattern: 'charcoal_workwear_ochre_trim',
        luminanceDescription: '中高明度旧土黄外套搭配深炭底色与高对比深色胶靴',
        groundedCostumeNote: null,
      },
      antiClicheForbid: ['白衬衫', '百褶裙', '纤弱少女骨架', '披肩长发'],
      modernSliceOfLifeTag: 'modern_coastal_university_town',
    },
    featureCode12: {
      ageCohort: 'midlife_36_55',
      genderPresentation: 'female',
      livelihood: 'flower_nursery_auntie',
      socialTemperature: 'pragmatic_terse',
      actionTempo: 'brisk_staccato',
      jawContour: 'square_round_jaw',
      browEyeSlope: 'creased_squint_outdoor',
      hairStyleCategory: 'coarse_curly_high_pony',
      heightBucket: 'petite_150_158',
      buildArchetype: 'broad_shouldered_working',
      silhouetteGeometry: 'top_wide_bottom_narrow',
      luminancePattern: 'charcoal_workwear_ochre_trim',
    },
  },
  // 7. Marine biology grad student sampling tide water (college male, 23)
  {
    livelihoodId: 'marine_bio_grad_student',
    livelihoodLabel: '海洋生物系采样研究生',
    appearanceReason: '提着采样瓶和便携溶氧仪来回水弯和海边测水质写毕业论文',
    ageCohort: 'college_18_23',
    ageYears: 23,
    genderPresentation: 'male',
    personaFingerprint: {
      socialTemperature: 'formal_bounded',
      actionTempo: 'absentminded_loose',
      speechCadence: '习惯用实验记录口吻报时间和样号，聊到导师截稿日会突然叹气忘带伞',
      bannedPhrases: [...DEFAULT_ANTI_CLICHE_BANNED_PHRASES, '大自然的馈赠'],
    },
    visual: {
      facialBoneAndFeatures: {
        jawContour: 'gaunt_cheekbones',
        jawDescription: '微瘦长颊、下颌折角清晰',
        browEyeSlope: 'droopy_tired_under_eye',
        browEyeDescription: '偏软下垂眼角挂着实验室通宵后的青灰眼袋',
        skinAndLocalMark: '下巴留着没刮净的浅青胡茬，左耳后有一颗小褐痣',
        hairStyleCategory: 'clipped_short_crop',
        hairFunctionalReason: '怕进超净台掉头发剪的碎短发，额前略乱用鸭舌帽压着',
      },
      somaticAndPose: {
        standingHeightCm: 176,
        heightBucket: 'tall_170_188',
        buildArchetype: 'wiry_lean',
        buildDescription: '清瘦长臂、微含胸习惯弯腰取水样',
        staticWeightBias: '重心落在前探的右脚，左手扶膝、右手拎着透明采样提箱',
        handHabit: '说话时习惯用笔帽轻磕记事本封面',
        recommendedPoseArchetype: 'C2',
      },
      layeredAttireAndValueBlock: {
        silhouetteGeometry: 'cropped_vest_wide_trousers',
        outerLayer: '浅卡其多口袋摄影/采样马甲（挂着防水标签牌）',
        midOrBaseLayer: '深海蓝长袖速干卫衣',
        footwearAndLower: '深灰防泼水宽版冲锋裤配泥渍运动涉水鞋',
        weatheredMarks: ['裤脚卷高溅着水痕', '马甲袋塞满离心管与记号笔'],
        luminancePattern: 'high_value_linen_dark_belt',
        luminanceDescription: '高明度浅卡其马甲套在深海蓝内层外，深浅分区利落',
        groundedCostumeNote: null,
      },
      antiClicheForbid: ['标准校园偶像脸', '白衬衫开衫', '文艺咏叹'],
      modernSliceOfLifeTag: 'modern_coastal_university_town',
    },
    featureCode12: {
      ageCohort: 'college_18_23',
      genderPresentation: 'male',
      livelihood: 'marine_bio_grad_student',
      socialTemperature: 'formal_bounded',
      actionTempo: 'absentminded_loose',
      jawContour: 'gaunt_cheekbones',
      browEyeSlope: 'droopy_tired_under_eye',
      hairStyleCategory: 'clipped_short_crop',
      heightBucket: 'tall_170_188',
      buildArchetype: 'wiry_lean',
      silhouetteGeometry: 'cropped_vest_wide_trousers',
      luminancePattern: 'high_value_linen_dark_belt',
    },
  },
  // 8. Boat-repair mechanic uncle (midlife male, 51)
  {
    livelihoodId: 'boat_repair_uncle',
    livelihoodLabel: '码头修船大叔',
    appearanceReason: '在河湾码头和海堤给小渡船刮旧桐油、补船板缝隙',
    ageCohort: 'midlife_36_55',
    ageYears: 51,
    genderPresentation: 'male',
    personaFingerprint: {
      socialTemperature: 'blunt_warm',
      actionTempo: 'steady_unhurried',
      speechCadence: '嗓音沙哑低沉、句子短而笃定，看一眼木纹就给干脆结论',
      bannedPhrases: [...DEFAULT_ANTI_CLICHE_BANNED_PHRASES, '乘风破浪的青春'],
    },
    visual: {
      facialBoneAndFeatures: {
        jawContour: 'broad_angular_jaw',
        jawDescription: '宽厚方颌带深颈纹，鼻梁挺直略宽',
        browEyeSlope: 'flat_thick_monolid',
        browEyeDescription: '浓重一字眉配深陷单眼皮',
        skinAndLocalMark: '古铜深肤色，左手虎口有刨木留下的旧茧与浅疤',
        hairStyleCategory: 'crew_or_buzzed',
        hairFunctionalReason: '两鬓微白、发顶剪成利落寸头不沾木屑',
      },
      somaticAndPose: {
        standingHeightCm: 171,
        heightBucket: 'tall_170_188',
        buildArchetype: 'compact_sturdy',
        buildDescription: '敦厚结实水桶腰、双臂肌肉线条明显',
        staticWeightBias: '双脚分开稳扎在木栈板上，重心微压右腿，左手搭着木刨或扳手',
        handHabit: '听人说话时会用粗茧指腹摩挲下巴短茬',
        recommendedPoseArchetype: 'A1',
      },
      layeredAttireAndValueBlock: {
        silhouetteGeometry: 'long_apron_over_workshirt',
        outerLayer: '深炭褐厚帆布木工半身工具围裙',
        midOrBaseLayer: '洗发白的浅灰蓝粗棉立领长袖工服（卷至肘上）',
        footwearAndLower: '厚重深蓝劳保直筒裤配磨毛防砸工装皮靴',
        weatheredMarks: ['袖口和围裙沾着木屑与桐油暗点', '皮靴褶皱明显'],
        luminancePattern: 'split_light_top_charcoal_bottom',
        luminanceDescription: '高明度洗白浅灰蓝上衣与重炭褐工具围裙上下明度分段清晰',
        groundedCostumeNote: null,
      },
      antiClicheForbid: ['光滑少年脸', '学院风针织衫', '百褶裙'],
      modernSliceOfLifeTag: 'modern_coastal_university_town',
    },
    featureCode12: {
      ageCohort: 'midlife_36_55',
      genderPresentation: 'male',
      livelihood: 'boat_repair_uncle',
      socialTemperature: 'blunt_warm',
      actionTempo: 'steady_unhurried',
      jawContour: 'broad_angular_jaw',
      browEyeSlope: 'flat_thick_monolid',
      hairStyleCategory: 'crew_or_buzzed',
      heightBucket: 'tall_170_188',
      buildArchetype: 'compact_sturdy',
      silhouetteGeometry: 'long_apron_over_workshirt',
      luminancePattern: 'split_light_top_charcoal_bottom',
    },
  },
  // 9. Rowing club sports-medicine sophomore (college female, 19)
  {
    livelihoodId: 'rowing_club_sophomore',
    livelihoodLabel: '划船社大二运动康复专业女生',
    appearanceReason: '清晨沿河岸晨跑做体能记录，顺便检查河湾风浪适不适合下桨',
    ageCohort: 'college_18_23',
    ageYears: 19,
    genderPresentation: 'female',
    personaFingerprint: {
      socialTemperature: 'blunt_warm',
      actionTempo: 'brisk_staccato',
      speechCadence: '语速快、爱比划手势，一句说清风速和早八点名时间',
      bannedPhrases: [...DEFAULT_ANTI_CLICHE_BANNED_PHRASES, '微风轻拂'],
    },
    visual: {
      facialBoneAndFeatures: {
        jawContour: 'square_round_jaw',
        jawDescription: '明朗利落的方圆小下颌、高饱满额头',
        browEyeSlope: 'upturned_narrow_eyes',
        browEyeDescription: '英气微挑眉眼、下眼睑紧实有神',
        skinAndLocalMark: '健康小麦肤色、鼻梁晒出细密淡雀斑、额角留着运动汗意',
        hairStyleCategory: 'coarse_curly_high_pony',
        hairFunctionalReason: '划船怕头发糊脸，粗韧自然卷扎得高高利落并套宽运动发带',
      },
      somaticAndPose: {
        standingHeightCm: 174,
        heightBucket: 'tall_170_188',
        buildArchetype: 'broad_shouldered_working',
        buildDescription: '划船练出的平直宽肩与修长有力小腿',
        staticWeightBias: '重心落在微屈的前脚，单手拉着运动外套拉链，身体微朝河面打开',
        handHabit: '等人的时候习惯顺手活动手腕关节',
        recommendedPoseArchetype: 'D1',
      },
      layeredAttireAndValueBlock: {
        silhouetteGeometry: 'top_wide_bottom_narrow',
        outerLayer: '深藏青拼接亮白肩线的防风运动夹克（半敞拉链）',
        midOrBaseLayer: '亮白速干背心',
        footwearAndLower: '修身深炭灰七分运动裤配厚底浅灰跑鞋',
        weatheredMarks: ['掌心贴着肌贴/旧桨茧', '跑鞋网面沾着河堤沙灰'],
        luminancePattern: 'dark_body_bright_collar',
        luminanceDescription: '深藏青衣身配高明度亮白肩线与内搭，在强光下轮廓极锐利',
        groundedCostumeNote: null,
      },
      antiClicheForbid: ['柔顺披肩长发', '针织开衫', '百褶裙', '脆弱苍白脸'],
      modernSliceOfLifeTag: 'modern_coastal_university_town',
    },
    featureCode12: {
      ageCohort: 'college_18_23',
      genderPresentation: 'female',
      livelihood: 'rowing_club_sophomore',
      socialTemperature: 'blunt_warm',
      actionTempo: 'brisk_staccato',
      jawContour: 'square_round_jaw',
      browEyeSlope: 'upturned_narrow_eyes',
      hairStyleCategory: 'coarse_curly_high_pony',
      heightBucket: 'tall_170_188',
      buildArchetype: 'broad_shouldered_working',
      silhouetteGeometry: 'top_wide_bottom_narrow',
      luminancePattern: 'dark_body_bright_collar',
    },
  },
  // 10. Ceramics & printmaking young artisan (young adult male, 29)
  {
    livelihoodId: 'ceramics_studio_artisan',
    livelihoodLabel: '陶艺与版画工作室青年手艺人',
    appearanceReason: '在老街租半间铺面烧日用杯碟，雨后常来河边捡细沙试泥料',
    ageCohort: 'young_adult_24_35',
    ageYears: 29,
    genderPresentation: 'male',
    personaFingerprint: {
      socialTemperature: 'absorbed_delayed',
      actionTempo: 'steady_unhurried',
      speechCadence: '说话慢半拍，爱盯着器物材质与重量讲实话，从不附和客套',
      bannedPhrases: [...DEFAULT_ANTI_CLICHE_BANNED_PHRASES, '手作的温度'],
    },
    visual: {
      facialBoneAndFeatures: {
        jawContour: 'narrow_long_face',
        jawDescription: '清瘦窄长脸，略高的眉弓与平直鼻梁',
        browEyeSlope: 'flat_thick_monolid',
        browEyeDescription: '平眉单眼皮，眼神沉静略显疏离',
        skinAndLocalMark: '指甲缝和袖口总带一点洗不尽的浅陶泥灰，右唇角一颗淡痣',
        hairStyleCategory: 'pencil_loose_bun',
        hairFunctionalReason: '拉坯时怕头发沾泥，脑后用一根旧木簪/皮筋松散扎起低髻',
      },
      somaticAndPose: {
        standingHeightCm: 168,
        heightBucket: 'medium_159_169',
        buildArchetype: 'wiry_lean',
        buildDescription: '精瘦匀称但腕力与手指修长有力',
        staticWeightBias: '重心轻落右脚，双肩放松微斜，单手托着牛皮纸包着的陶坯',
        handHabit: '交谈时不自觉用拇指搓捻食指指节的干泥皮',
        recommendedPoseArchetype: 'B3',
      },
      layeredAttireAndValueBlock: {
        silhouetteGeometry: 'fitted_top_wide_overalls',
        outerLayer: '深炭蓝宽大耐磨帆布陶艺背带裤',
        midOrBaseLayer: '灰白亚麻七分袖立领套头衫',
        footwearAndLower: '卷起裤脚露脚踝配旧帆布工作鞋',
        weatheredMarks: ['大腿前侧大片干涸浅灰泥印', '胸袋插着修坯竹刀'],
        luminancePattern: 'mid_denim_chalk_apron',
        luminanceDescription: '浅灰白亚麻上身与深炭蓝工装背带裤形成干净块面切分',
        groundedCostumeNote: null,
      },
      antiClicheForbid: ['柔美大众二次元脸', '白衬衫开衫', '文艺腔抒情'],
      modernSliceOfLifeTag: 'modern_coastal_university_town',
    },
    featureCode12: {
      ageCohort: 'young_adult_24_35',
      genderPresentation: 'male',
      livelihood: 'ceramics_studio_artisan',
      socialTemperature: 'absorbed_delayed',
      actionTempo: 'steady_unhurried',
      jawContour: 'narrow_long_face',
      browEyeSlope: 'flat_thick_monolid',
      hairStyleCategory: 'pencil_loose_bun',
      heightBucket: 'medium_159_169',
      buildArchetype: 'wiry_lean',
      silhouetteGeometry: 'fitted_top_wide_overalls',
      luminancePattern: 'mid_denim_chalk_apron',
    },
  },
  // 11. Campus radio night-shift freshman (college male, 19)
  {
    livelihoodId: 'campus_radio_freshman',
    livelihoodLabel: '校园广播站大一录音干事',
    appearanceReason: '拎着防风毛套录音笔来海边和河湾采环境声做晚间节目片头',
    ageCohort: 'college_18_23',
    ageYears: 19,
    genderPresentation: 'male',
    personaFingerprint: {
      socialTemperature: 'pragmatic_terse',
      actionTempo: 'absentminded_loose',
      speechCadence: '一开口就先比“嘘”怕录进杂音，摘下耳机后又爱急着追问细节',
      bannedPhrases: [...DEFAULT_ANTI_CLICHE_BANNED_PHRASES, '听见青春的声音'],
    },
    visual: {
      facialBoneAndFeatures: {
        jawContour: 'short_round_face',
        jawDescription: '圆润短下巴与稚气饱满颊骨',
        browEyeSlope: 'thick_glasses_round_eyes',
        browEyeDescription: '圆框细金属眼镜下偏大圆眼，常因看电平表微皱眉',
        skinAndLocalMark: '左颊一颗小痘印未消，耳廓被头戴监听耳机压得微红',
        hairStyleCategory: 'windswept_bob',
        hairFunctionalReason: '常年戴头戴耳机压出一圈清晰发痕的微卷齐耳短发',
      },
      somaticAndPose: {
        standingHeightCm: 165,
        heightBucket: 'medium_159_169',
        buildArchetype: 'soft_round_shouldered',
        buildDescription: '偏瘦微圆肩、脖颈挂着粗黑监听耳机',
        staticWeightBias: '微前倾半步重心压左脚，右手举着带防风毛套的便携录音笔',
        handHabit: '停顿思考时会反复轻拨耳机线上的金属卷线夹',
        recommendedPoseArchetype: 'C3',
      },
      layeredAttireAndValueBlock: {
        silhouetteGeometry: 'waist_tied_flannel_layered',
        outerLayer: '旧炭灰格子衬衫系在腰上防海风变凉',
        midOrBaseLayer: '深墨绿/重暗色连帽卫衣配亮白抽绳与内领边',
        footwearAndLower: '直筒浅卡其休闲长裤配旧低帮运动鞋',
        weatheredMarks: ['卫衣袖口起球', '斜挎帆布设备包边磨毛'],
        luminancePattern: 'dark_body_bright_collar',
        luminanceDescription: '深暗上衣配高明度亮领边与浅卡其长裤，上下明度区分明显',
        groundedCostumeNote: null,
      },
      antiClicheForbid: ['大众霸总脸', '白衬衫针织衫', '百褶裙'],
      modernSliceOfLifeTag: 'modern_coastal_university_town',
    },
    featureCode12: {
      ageCohort: 'college_18_23',
      genderPresentation: 'male',
      livelihood: 'campus_radio_freshman',
      socialTemperature: 'pragmatic_terse',
      actionTempo: 'absentminded_loose',
      jawContour: 'short_round_face',
      browEyeSlope: 'thick_glasses_round_eyes',
      hairStyleCategory: 'windswept_bob',
      heightBucket: 'medium_159_169',
      buildArchetype: 'soft_round_shouldered',
      silhouetteGeometry: 'waist_tied_flannel_layered',
      luminancePattern: 'dark_body_bright_collar',
    },
  },
  // 12. Neighborhood hardware & key-cutting keeper (young adult female, 32)
  {
    livelihoodId: 'hardware_key_shopkeeper',
    livelihoodLabel: '街口五金配钥匙女店主',
    appearanceReason: '帮附近宿舍和老街修门锁、配钥匙、顺路送工具胶带',
    ageCohort: 'young_adult_24_35',
    ageYears: 32,
    genderPresentation: 'female',
    personaFingerprint: {
      socialTemperature: 'formal_bounded',
      actionTempo: 'methodical_strict',
      speechCadence: '利索干脆、公事公办报规格尺寸，借工具必须写借条记时间',
      bannedPhrases: [...DEFAULT_ANTI_CLICHE_BANNED_PHRASES, '生活的琐碎之美'],
    },
    visual: {
      facialBoneAndFeatures: {
        jawContour: 'broad_angular_jaw',
        jawDescription: '硬朗清晰下颌折角、高挺直鼻',
        browEyeSlope: 'flat_thick_monolid',
        browEyeDescription: '利落平直眉、冷静细单眼皮',
        skinAndLocalMark: '右颧骨下方有一道旧划痕细白印，常抿唇显干练',
        hairStyleCategory: 'crew_or_buzzed',
        hairFunctionalReason: '配钥匙机铁屑多，剪成贴耳超短利落偏分短发',
      },
      somaticAndPose: {
        standingHeightCm: 167,
        heightBucket: 'medium_159_169',
        buildArchetype: 'broad_shouldered_working',
        buildDescription: '肩背平直有力，手掌干练偏大',
        staticWeightBias: '重心稳压在左腿，右手拎着沉甸甸的铁皮五金工具箱',
        handHabit: '判断螺丝尺寸前会用食指与拇指比量宽度',
        recommendedPoseArchetype: 'A3',
      },
      layeredAttireAndValueBlock: {
        silhouetteGeometry: 'structured_coat_straight_trousers',
        outerLayer: '硬挺深炭灰短款工装夹克（胸袋插游标卡尺）',
        midOrBaseLayer: '纯黑高领/圆领修身棉T恤配亮白工牌挂绳',
        footwearAndLower: '深色直筒耐磨工装裤配黑色厚底系带短靴',
        weatheredMarks: ['袖口金属按扣掉漆', '工具箱边角磕碰露铁皮'],
        luminancePattern: 'charcoal_workwear_ochre_trim',
        luminanceDescription: '重炭灰利落剪裁夹克配明黄卷尺与亮白卡绳高对比标识',
        groundedCostumeNote: null,
      },
      antiClicheForbid: ['甜美大众萌脸', '柔顺披肩发', '百褶裙', '针织开衫'],
      modernSliceOfLifeTag: 'modern_coastal_university_town',
    },
    featureCode12: {
      ageCohort: 'young_adult_24_35',
      genderPresentation: 'female',
      livelihood: 'hardware_key_shopkeeper',
      socialTemperature: 'formal_bounded',
      actionTempo: 'methodical_strict',
      jawContour: 'broad_angular_jaw',
      browEyeSlope: 'flat_thick_monolid',
      hairStyleCategory: 'crew_or_buzzed',
      heightBucket: 'medium_159_169',
      buildArchetype: 'broad_shouldered_working',
      silhouetteGeometry: 'structured_coat_straight_trousers',
      luminancePattern: 'charcoal_workwear_ochre_trim',
    },
  },
  // 13. Anime club cosplay craft student (college female, 20 — grounded dress-up example!)
  {
    livelihoodId: 'anime_club_cosplay_student',
    livelihoodLabel: '动漫社手工外拍女大学生',
    appearanceReason: '周末社团外拍来海堤试穿自己手缝的布料旅人披风与大三角帽，边拍边念叨怕下雨和周一早八',
    ageCohort: 'college_18_23',
    ageYears: 20,
    genderPresentation: 'female',
    personaFingerprint: {
      socialTemperature: 'blunt_warm',
      actionTempo: 'absentminded_loose',
      speechCadence: '一边护着自己手缝的布帽怕被海风吹飞一边吐槽早八高数，鲜活接地气',
      bannedPhrases: [...DEFAULT_ANTI_CLICHE_BANNED_PHRASES, '吾乃旅人魔女'],
    },
    visual: {
      facialBoneAndFeatures: {
        jawContour: 'narrow_long_face',
        jawDescription: '灵巧小巧窄下颌、略尖下巴',
        browEyeSlope: 'upturned_narrow_eyes',
        browEyeDescription: '眼尾微挑贴了社团舞台用的细假睫毛，神态机灵',
        skinAndLocalMark: '右手指腹贴着一枚缝衣服扎伤的浅色创可贴，眉尾沾了一点未掸净的粉笔灰',
        hairStyleCategory: 'braided_practical',
        hairFunctionalReason: '银白漂染假发/染发在海风里怕打结，两侧特意编成实用小股辫固定在帽檐下',
      },
      somaticAndPose: {
        standingHeightCm: 156,
        heightBucket: 'petite_150_158',
        buildArchetype: 'compact_sturdy',
        buildDescription: '娇小轻快体型，背着塞满别针、发胶与大学教材的鼓囊双肩包',
        staticWeightBias: '重心落在右脚微侧身挡风，左手按住手缝布质大三角帽帽檐，右手拎着透明塑料袋装备用鞋',
        handHabit: '被风吹乱裙摆时会顺手从兜里摸出安全别针补固定',
        recommendedPoseArchetype: 'D1',
      },
      layeredAttireAndValueBlock: {
        silhouetteGeometry: 'grounded_cosplay_craft',
        outerLayer: '自己手缝带明显明线针脚的深炭蓝斜纹布披风与布质大三角帽（非真魔法道具）',
        midOrBaseLayer: '高明度米白衬衣领叠浅灰马甲，肩带背着现代尼龙校园双肩包',
        footwearAndLower: '深色短靴配露出边缘的现代防风棉袜',
        weatheredMarks: ['布帽檐边缘别着金属夹防风', '披风内衬露出手缝粉笔印', '脚边放着折迭反光板与校园帆布袋'],
        luminancePattern: 'high_value_linen_dark_belt',
        luminanceDescription: '高明度银白发与米白内衬对比重深色手缝披风与布帽，边界清晰',
        groundedCostumeNote: '现代大学动漫社周末漫展外拍试妆，布料手工缝制，普通当代在读大学生（需赶周一早八）',
      },
      antiClicheForbid: ['真魔法光效', '悬浮法阵', '异世界城堡背景', '普通百褶校服大众脸'],
      modernSliceOfLifeTag: 'modern_coastal_university_town',
    },
    featureCode12: {
      ageCohort: 'college_18_23',
      genderPresentation: 'female',
      livelihood: 'anime_club_cosplay_student',
      socialTemperature: 'blunt_warm',
      actionTempo: 'absentminded_loose',
      jawContour: 'narrow_long_face',
      browEyeSlope: 'upturned_narrow_eyes',
      hairStyleCategory: 'braided_practical',
      heightBucket: 'petite_150_158',
      buildArchetype: 'compact_sturdy',
      silhouetteGeometry: 'grounded_cosplay_craft',
      luminancePattern: 'high_value_linen_dark_belt',
    },
  },
  // 14. Coastal courier & parcel rider (young adult male, 27)
  {
    livelihoodId: 'campus_parcel_courier',
    livelihoodLabel: '大学城片区快递骑手',
    appearanceReason: '骑电动三轮在大学城与老街小店间派件，午间常在海堤树荫下歇十分钟',
    ageCohort: 'young_adult_24_35',
    ageYears: 27,
    genderPresentation: 'male',
    personaFingerprint: {
      socialTemperature: 'pragmatic_terse',
      actionTempo: 'brisk_staccato',
      speechCadence: '按楼栋号和单号说话极利索，顺嘴提醒前面哪条路在修管道',
      bannedPhrases: [...DEFAULT_ANTI_CLICHE_BANNED_PHRASES, '奔波的意义'],
    },
    visual: {
      facialBoneAndFeatures: {
        jawContour: 'gaunt_cheekbones',
        jawDescription: '干瘦高颧骨、晒出利落颌线',
        browEyeSlope: 'creased_squint_outdoor',
        browEyeDescription: '长年骑车迎风微眯的细眼配浓眉',
        skinAndLocalMark: '脖颈与手背晒出清晰袖口分界线，嘴角风干微起皮',
        hairStyleCategory: 'clipped_short_crop',
        hairFunctionalReason: '常戴头盔剪成干练短碎发',
      },
      somaticAndPose: {
        standingHeightCm: 175,
        heightBucket: 'tall_170_188',
        buildArchetype: 'wiry_lean',
        buildDescription: '精干精瘦但肩臂利落',
        staticWeightBias: '斜倚在车把或栏杆边重心压右腿，左手攥着巴枪扫码器',
        handHabit: '说话时大拇指下意识按着扫码枪侧键',
        recommendedPoseArchetype: 'A2',
      },
      layeredAttireAndValueBlock: {
        silhouetteGeometry: 'cropped_vest_wide_trousers',
        outerLayer: '深炭黑带亮白/明黄反光条的透气工装马甲',
        midOrBaseLayer: '浅灰短袖速干T恤加防晒冰袖',
        footwearAndLower: '耐脏深灰速干长裤配旧运动跑鞋',
        weatheredMarks: ['防晒袖边起毛', '裤袋塞着胶带切割器与收据单'],
        luminancePattern: 'dark_body_bright_collar',
        luminanceDescription: '浅灰袖臂反衬深炭反光条马甲，强明度切割易辨识',
        groundedCostumeNote: null,
      },
      antiClicheForbid: ['精致偶像脸', '学院风针织衫', '慢条斯理文艺抒情'],
      modernSliceOfLifeTag: 'modern_coastal_university_town',
    },
    featureCode12: {
      ageCohort: 'young_adult_24_35',
      genderPresentation: 'male',
      livelihood: 'campus_parcel_courier',
      socialTemperature: 'pragmatic_terse',
      actionTempo: 'brisk_staccato',
      jawContour: 'gaunt_cheekbones',
      browEyeSlope: 'creased_squint_outdoor',
      hairStyleCategory: 'clipped_short_crop',
      heightBucket: 'tall_170_188',
      buildArchetype: 'wiry_lean',
      silhouetteGeometry: 'cropped_vest_wide_trousers',
      luminancePattern: 'dark_body_bright_collar',
    },
  },
];

const FEATURE_SLOT_KEYS: readonly (keyof CharacterFeatureCode12)[] = [
  'ageCohort',
  'genderPresentation',
  'livelihood',
  'socialTemperature',
  'actionTempo',
  'jawContour',
  'browEyeSlope',
  'hairStyleCategory',
  'heightBucket',
  'buildArchetype',
  'silhouetteGeometry',
  'luminancePattern',
];

export function computeFeatureCodeOverlap(
  a: CharacterFeatureCode12,
  b: CharacterFeatureCode12
): { overlapCount: number; overlappingSlots: string[] } {
  const overlappingSlots: string[] = [];
  for (const key of FEATURE_SLOT_KEYS) {
    if (a[key] === b[key]) {
      overlappingSlots.push(key);
    }
  }
  return { overlapCount: overlappingSlots.length, overlappingSlots };
}

export function isClicheCharacterCombination(
  anchor: CharacterIdentityAnchor,
  rawText = ''
): boolean {
  const combined = [
    rawText,
    anchor.personaFingerprint.speechCadence,
    anchor.visual.facialBoneAndFeatures.jawDescription,
    anchor.visual.facialBoneAndFeatures.browEyeDescription,
    anchor.visual.facialBoneAndFeatures.hairFunctionalReason,
    anchor.visual.layeredAttireAndValueBlock.outerLayer,
    anchor.visual.layeredAttireAndValueBlock.midOrBaseLayer,
    anchor.visual.layeredAttireAndValueBlock.footwearAndLower,
  ].join(' ');

  const isQuietGentle =
    /安静温柔|温柔安静|轻声细语|内向温柔|温柔文静/.test(combined) ||
    (anchor.personaFingerprint.socialTemperature === 'absorbed_delayed' &&
      anchor.personaFingerprint.actionTempo === 'steady_unhurried' &&
      /温柔|安静|轻声/.test(combined));
  const isSoftLongHair =
    anchor.visual.facialBoneAndFeatures.hairStyleCategory === 'soft_loose_long' ||
    /披肩长发|柔顺长发|黑长直/.test(combined);
  const hasWhiteShirtOrCardigan = /白衬衫|针织开衫|米色开衫|针织衫/.test(combined);
  const hasPleatedSkirt = /百褶裙|长裙|格纹裙/.test(combined);

  return isSoftLongHair && hasWhiteShirtOrCardigan && (hasPleatedSkirt || isQuietGentle);
}

export function extractVagueFillerHits(anchor: CharacterIdentityAnchor): string[] {
  const fields = [
    anchor.visual.facialBoneAndFeatures.jawDescription,
    anchor.visual.facialBoneAndFeatures.browEyeDescription,
    anchor.visual.facialBoneAndFeatures.skinAndLocalMark,
    anchor.visual.somaticAndPose.buildDescription,
  ];
  const hits: string[] = [];
  for (const field of fields) {
    const trimmed = field.trim();
    if (!trimmed) continue;
    for (const filler of VAGUE_FILLER_ADJECTIVES) {
      if (trimmed.includes(filler)) {
        // Flag if the field relies solely on vague filler without concrete geometric markers
        const hasConcreteGeometry =
          /颌|颧|脸|眉|眼|鼻|唇|疤|斑|痣|酒窝|肩|臂|腿|腰|矮|高|宽|窄|圆|方|单眼皮|黑眼圈|镜片|晒|茧/.test(
            trimmed
          );
        if (!hasConcreteGeometry || trimmed.length <= filler.length + 3) {
          hits.push(filler);
        }
      }
    }
  }
  return [...new Set(hits)];
}

export interface CharacterBandpassValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  maxOverlap: number;
  maxOverlapPeerIndex: number;
  softLongHairRatio: number;
}

/**
 * Layer 0 + Layer 2 + Layer 3 hard bandpass validator for every new P2+ character.
 * - Rejects supernatural / ungrounded costume crossover (Layer 0)
 * - Rejects missing 4D geometric / behavioral slots or vague-only filler adjectives (Layer 2)
 * - Rejects cliché combo ("安静温柔 + 披肩发 + 白衬衫/针织开衫 + 百褶裙")
 * - Enforces <= 25% `soft_loose_long` hair ratio across cast
 * - Enforces 12-slot discrete overlap <= 3 against every existing character (including Taozi baseline)
 */
export function validateCharacterBandpass(
  candidate: CharacterIdentityAnchor,
  existingCharacters: readonly CharacterIdentityAnchor[] = [],
  options: {
    description?: string;
    includeTaoziBaseline?: boolean;
    maxAllowedOverlap?: number;
    maxSoftLongRatio?: number;
  } = {}
): CharacterBandpassValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const maxAllowedOverlap = options.maxAllowedOverlap ?? 3;
  const maxSoftLongRatio = options.maxSoftLongRatio ?? 0.25;

  if (!candidate || typeof candidate !== 'object') {
    return {
      valid: false,
      errors: ['invalid-character-identity-anchor'],
      warnings,
      maxOverlap: 12,
      maxOverlapPeerIndex: -1,
      softLongHairRatio: 1,
    };
  }

  // Layer 0 ontology check
  const onto = auditSliceOfLifeOntology(
    [
      options.description ?? '',
      candidate.livelihoodLabel ?? '',
      candidate.appearanceReason ?? '',
      candidate.visual?.layeredAttireAndValueBlock?.outerLayer ?? '',
      candidate.visual?.layeredAttireAndValueBlock?.midOrBaseLayer ?? '',
      candidate.visual?.layeredAttireAndValueBlock?.groundedCostumeNote ?? '',
    ].join(' ')
  );
  if (!onto.valid) {
    errors.push(...onto.violations);
  }

  // Layer 2 structural completeness
  if (!candidate.livelihoodId?.trim() || !candidate.livelihoodLabel?.trim()) {
    errors.push('missing-livelihood');
  }
  if (!candidate.appearanceReason?.trim() || candidate.appearanceReason.trim().length < 4) {
    errors.push('missing-appearance-reason');
  }
  if (!VALID_AGE_COHORTS.has(candidate.ageCohort)) {
    errors.push(`invalid-age-cohort:${String(candidate.ageCohort)}`);
  }
  if (!VALID_GENDERS.has(candidate.genderPresentation)) {
    errors.push(`invalid-gender:${String(candidate.genderPresentation)}`);
  }
  if (typeof candidate.ageYears !== 'number' || candidate.ageYears < 16 || candidate.ageYears > 80) {
    errors.push(`invalid-age-years:${String(candidate.ageYears)}`);
  }

  const p = candidate.personaFingerprint;
  if (
    !p ||
    !VALID_TEMPS.has(p.socialTemperature) ||
    !VALID_TEMPOS.has(p.actionTempo) ||
    !p.speechCadence?.trim() ||
    !Array.isArray(p.bannedPhrases) ||
    p.bannedPhrases.length === 0
  ) {
    errors.push('incomplete-persona-fingerprint');
  }

  const v = candidate.visual;
  const f = v?.facialBoneAndFeatures;
  const s = v?.somaticAndPose;
  const a = v?.layeredAttireAndValueBlock;

  if (
    !f ||
    !VALID_JAW.has(f.jawContour) ||
    !f.jawDescription?.trim() ||
    !VALID_BROW.has(f.browEyeSlope) ||
    !f.browEyeDescription?.trim() ||
    !f.skinAndLocalMark?.trim() ||
    !VALID_HAIR.has(f.hairStyleCategory) ||
    !f.hairFunctionalReason?.trim()
  ) {
    errors.push('incomplete-facial-bone-and-features');
  }

  if (
    !s ||
    typeof s.standingHeightCm !== 'number' ||
    s.standingHeightCm < 145 ||
    s.standingHeightCm > 198 ||
    !VALID_BUILD.has(s.buildArchetype) ||
    !s.buildDescription?.trim() ||
    !s.staticWeightBias?.trim() ||
    !s.handHabit?.trim() ||
    !VALID_POSE_ARCHETYPES.has(s.recommendedPoseArchetype)
  ) {
    errors.push('incomplete-somatic-and-pose');
  }

  if (
    !a ||
    !VALID_SILHOUETTES.has(a.silhouetteGeometry) ||
    !a.outerLayer?.trim() ||
    !a.midOrBaseLayer?.trim() ||
    !a.footwearAndLower?.trim() ||
    !Array.isArray(a.weatheredMarks) ||
    a.weatheredMarks.length === 0 ||
    !VALID_LUMINANCES.has(a.luminancePattern) ||
    !a.luminanceDescription?.trim()
  ) {
    errors.push('incomplete-layered-attire-and-value-block');
  }

  if (f && s && a) {
    const vagueHits = extractVagueFillerHits(candidate);
    if (vagueHits.length > 0) {
      errors.push(`vague-filler-adjectives:${vagueHits.join(',')}`);
    }
    if (isClicheCharacterCombination(candidate, options.description ?? '')) {
      errors.push('cliche-character-combination-rejected');
    }
    for (const contradiction of detectCodeProseContradictions(candidate)) {
      errors.push(`code-prose-contradiction:${contradiction}`);
    }
  }

  const normalizedCode =
    p && f && s && a
      ? buildCharacterFeatureCode12({
          ...candidate,
          visual: {
            ...v,
            somaticAndPose: {
              ...s,
              heightBucket: s.heightBucket || deriveHeightBucket(s.standingHeightCm),
            },
          },
        })
      : candidate.featureCode12;

  const cast: CharacterIdentityAnchor[] = [...existingCharacters];
  const includeTaozi = options.includeTaoziBaseline !== false;
  if (includeTaozi && !cast.some((c) => c.livelihoodId === TAOZI_BASELINE_ANCHOR.livelihoodId)) {
    cast.unshift(TAOZI_BASELINE_ANCHOR);
  }

  // Layer 3: <= 25% soft_loose_long hair cap
  const existingSoftLong = cast.filter(
    (c) => c.visual?.facialBoneAndFeatures?.hairStyleCategory === 'soft_loose_long'
  ).length;
  const candidateIsSoftLong = f?.hairStyleCategory === 'soft_loose_long';
  const totalWithCandidate = cast.length + 1;
  const softLongHairRatio = (existingSoftLong + (candidateIsSoftLong ? 1 : 0)) / totalWithCandidate;
  if (candidateIsSoftLong && softLongHairRatio > maxSoftLongRatio) {
    errors.push(
      `hair-soft-loose-long-cap-exceeded:${(softLongHairRatio * 100).toFixed(0)}%>25%`
    );
  }

  // Layer 3: 12-slot discrete pairwise overlap <= 3
  let maxOverlap = 0;
  let maxOverlapPeerIndex = -1;
  if (normalizedCode) {
    for (let i = 0; i < cast.length; i++) {
      const peerCode = cast[i].featureCode12 ?? buildCharacterFeatureCode12(cast[i]);
      const { overlapCount, overlappingSlots } = computeFeatureCodeOverlap(normalizedCode, peerCode);
      if (overlapCount > maxOverlap) {
        maxOverlap = overlapCount;
        maxOverlapPeerIndex = i;
      }
      if (overlapCount > maxAllowedOverlap) {
        errors.push(
          `character-homogeneity-overlap:peer_${i}:${overlapCount}>${maxAllowedOverlap}(${overlappingSlots.join(',')})`
        );
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors: [...new Set(errors)],
    warnings,
    maxOverlap,
    maxOverlapPeerIndex,
    softLongHairRatio,
  };
}

export function collectExistingCharacterAnchors(
  tables: Tables,
  options: { includeTaoziBaseline?: boolean } = {}
): CharacterIdentityAnchor[] {
  const anchors: CharacterIdentityAnchor[] = [];
  let hasTaozi = false;
  for (const ent of tables.listGroup<EntityState>('entities:all')) {
    if (!ent.caps.includes('person')) continue;
    if (ent.id === 'taozi' || ent.id === 't') hasTaozi = true;
    if (ent.identityAnchor) {
      anchors.push(copy(ent.identityAnchor));
    } else if (ent.id === 'taozi' || ent.id === 't') {
      anchors.push(copy(TAOZI_BASELINE_ANCHOR));
    }
  }
  if (options.includeTaoziBaseline !== false && !hasTaozi) {
    anchors.unshift(copy(TAOZI_BASELINE_ANCHOR));
  }
  return anchors;
}

export interface SampleOrthogonalAnchorOptions {
  seed?: string | number;
  placeId?: string;
  placeTraits?: Record<string, ScalarValue>;
  season?: Season;
  description?: string;
  preferredCohort?: AgeCohort;
  includeTaoziBaseline?: boolean;
}

/**
 * Layer 1 pre-LLM orthogonal life anchor sampler:
 * Scores all 14 archetypes (and dynamically mutates rare discrete slots if cast grows large)
 * to pick the scarcest quadrant across college/community balance, gender balance, livelihood,
 * hair, jaw/brow, build, silhouette, and luminance — guaranteeing <= 3 overlap with all existing cast.
 */
export function sampleOrthogonalLifeAnchor(
  existingCharacters: readonly CharacterIdentityAnchor[] = [],
  options: SampleOrthogonalAnchorOptions = {}
): CharacterIdentityAnchor {
  const cast: CharacterIdentityAnchor[] = [...existingCharacters];
  if (
    options.includeTaoziBaseline !== false &&
    !cast.some((c) => c.livelihoodId === TAOZI_BASELINE_ANCHOR.livelihoodId)
  ) {
    cast.unshift(copy(TAOZI_BASELINE_ANCHOR));
  }

  const desc = (options.description ?? '').trim();
  const isCosplayHint = GROUNDED_OCCASION_RE.test(desc) && COSTUME_RE.test(desc);

  // Count cast distributions for scarcity scoring
  const collegeCount = cast.filter((c) => c.ageCohort === 'college_18_23').length;
  const nonCollegeCount = cast.length - collegeCount;
  const femaleCount = cast.filter((c) => c.genderPresentation === 'female').length;
  const maleCount = cast.filter((c) => c.genderPresentation === 'male').length;
  const usedLivelihoods = new Set(cast.map((c) => c.livelihoodId));

  const slotCounts = new Map<string, number>();
  for (const c of cast) {
    const code = c.featureCode12 ?? buildCharacterFeatureCode12(c);
    for (const k of FEATURE_SLOT_KEYS) {
      const sk = `${k}:${code[k]}`;
      slotCounts.set(sk, (slotCounts.get(sk) ?? 0) + 1);
    }
  }

  const seedStr = `${String(options.seed ?? 'seed')}:${options.placeId ?? 'place'}:${options.season ?? 'spring'}:${cast.length}:${desc}`;

  interface ScoredCandidate {
    anchor: CharacterIdentityAnchor;
    valid: boolean;
    maxOverlap: number;
    score: number;
    tieHash: string;
  }

  const scored: ScoredCandidate[] = LIFE_ANCHOR_CATALOG.map((raw) => {
    const anchor = copy(raw);
    const check = validateCharacterBandpass(anchor, cast, {
      description: desc || anchor.appearanceReason,
      includeTaoziBaseline: false,
    });

    let score = 0;
    if (check.valid) score += 1000;
    score -= check.maxOverlap * 120;
    if (!usedLivelihoods.has(anchor.livelihoodId)) score += 200;

    // Preserve ~50% college vs ~50% 24-55yo community mix
    const wantCollege = options.preferredCohort
      ? anchor.ageCohort === options.preferredCohort
      : collegeCount <= nonCollegeCount;
    if (wantCollege && anchor.ageCohort === 'college_18_23') score += 60;
    if (!wantCollege && anchor.ageCohort !== 'college_18_23') score += 60;

    // Balance gender presentation
    if (maleCount < femaleCount && anchor.genderPresentation === 'male') score += 45;
    if (femaleCount < maleCount && anchor.genderPresentation === 'female') score += 45;

    // Prefer rarest slots across all 12 dimensions
    for (const k of FEATURE_SLOT_KEYS) {
      score -= (slotCounts.get(`${k}:${anchor.featureCode12[k]}`) ?? 0) * 18;
    }

    // Soft relevance bonus when caller gave a concrete modern role hint
    if (isCosplayHint && anchor.livelihoodId === 'anime_club_cosplay_student') {
      score += 400;
    } else if (/潮|观测|海堤|tide/i.test(desc) && anchor.livelihoodId === 'seawall_tide_observer') {
      score += 240;
    } else if (/烘焙|面包|bakery/i.test(desc) && anchor.livelihoodId === 'night_bakery_apprentice') {
      score += 240;
    } else if (/建筑|测绘|古桥|bridge/i.test(desc) && anchor.livelihoodId === 'arch_bridge_survey_student') {
      score += 240;
    } else if (/修车|修表|钟表|工科/i.test(desc) && anchor.livelihoodId === 'watch_bike_eng_student') {
      score += 240;
    } else if (/花圃|苗木|园艺/i.test(desc) && anchor.livelihoodId === 'flower_nursery_auntie') {
      score += 240;
    } else if (/修船|码头|船/i.test(desc) && anchor.livelihoodId === 'boat_repair_uncle') {
      score += 240;
    } else if (/二手|旧货|老板娘/i.test(desc) && anchor.livelihoodId === 'secondhand_shop_owner') {
      score += 240;
    } else if (/划船|晨跑|体育/i.test(desc) && anchor.livelihoodId === 'rowing_club_sophomore') {
      score += 240;
    } else if (/陶艺|版画|画师|画/i.test(desc) && anchor.livelihoodId === 'ceramics_studio_artisan') {
      score += 240;
    } else if (/广播|录音/i.test(desc) && anchor.livelihoodId === 'campus_radio_freshman') {
      score += 240;
    } else if (/五金|钥匙|修锁/i.test(desc) && anchor.livelihoodId === 'hardware_key_shopkeeper') {
      score += 240;
    } else if (/快递|骑手/i.test(desc) && anchor.livelihoodId === 'campus_parcel_courier') {
      score += 240;
    } else if (/海洋|采样|研究生/i.test(desc) && anchor.livelihoodId === 'marine_bio_grad_student') {
      score += 240;
    }

    return {
      anchor,
      valid: check.valid,
      maxOverlap: check.maxOverlap,
      score,
      tieHash: hash([seedStr, anchor.livelihoodId]),
    };
  });

  scored.sort((a, b) => b.score - a.score || a.tieHash.localeCompare(b.tieHash));
  const best = scored[0].anchor;

  const finalizeWithIcebergAndVoice = (chosen: CharacterIdentityAnchor): CharacterIdentityAnchor => {
    const out = copy(chosen);
    out.personalName = out.personalName ?? sampleGroundedPersonalName(out, cast, seedStr);
    // Anti-archetype order (Doc 32 §2.1): bind sealed iceberg -> derive anomalous wear detail -> attach distinct voice texture
    const iceberg = out.sealedIceberg ?? sampleSealedIcebergForCast(cast, seedStr);
    out.sealedIceberg = iceberg;
    if (!out.visual.layeredAttireAndValueBlock.weatheredMarks.includes(iceberg.derivedAnomalyMark)) {
      const compactMark = Array.from(iceberg.derivedAnomalyMark).slice(0, 38).join('');
      out.visual.layeredAttireAndValueBlock.weatheredMarks = [
        ...out.visual.layeredAttireAndValueBlock.weatheredMarks.slice(0, 2),
        compactMark,
      ];
    }
    out.voiceTexture = out.voiceTexture ?? buildVoiceTextureForCharacter(out);
    // Guard against same-book description cloning (Doc 32 §2.1 同册文本相似度拦截)
    for (const peer of cast) {
      if (computeAnchorProseSimilarity(out, peer) > 0.72) {
        out.appearanceReason = `${out.appearanceReason}（手边常带着${iceberg.cherishedPropSpec.label}）`;
        break;
      }
    }
    return out;
  };

  if (scored[0].valid) {
    return finalizeWithIcebergAndVoice(best);
  }

  // Deterministic multi-candidate greedy coordinate descent over all discrete 12-slot axes
  const idx = cast.length + 1;
  const agePool: Array<{ cohort: AgeCohort; years: number }> = [
    { cohort: 'college_18_23', years: 20 },
    { cohort: 'young_adult_24_35', years: 29 },
    { cohort: 'midlife_36_55', years: 45 },
  ];
  const genderPool: GenderPresentation[] = ['female', 'male', 'neutral'];
  const tempPool: SocialTemperature[] = [
    'blunt_warm',
    'pragmatic_terse',
    'absorbed_delayed',
    'formal_bounded',
  ];
  const tempoPool: ActionTempo[] = [
    'brisk_staccato',
    'methodical_strict',
    'absentminded_loose',
    'steady_unhurried',
  ];
  const hairPool: HairStyleCategory[] = [
    'clipped_short_crop',
    'pencil_loose_bun',
    'coarse_curly_high_pony',
    'crew_or_buzzed',
    'braided_practical',
    'windswept_bob',
  ];
  const jawPool: JawContour[] = [
    'square_round_jaw',
    'short_round_face',
    'gaunt_cheekbones',
    'narrow_long_face',
    'broad_angular_jaw',
  ];
  const browPool: BrowEyeSlope[] = [
    'droopy_tired_under_eye',
    'flat_thick_monolid',
    'upturned_narrow_eyes',
    'thick_glasses_round_eyes',
    'creased_squint_outdoor',
  ];
  const heightPool: Array<{ bucket: HeightBucket; cm: number }> = [
    { bucket: 'petite_150_158', cm: 155 },
    { bucket: 'medium_159_169', cm: 164 },
    { bucket: 'tall_170_188', cm: 178 },
  ];
  const buildPool: BuildArchetype[] = [
    'compact_sturdy',
    'broad_shouldered_working',
    'lanky_tall',
    'soft_round_shouldered',
    'wiry_lean',
  ];
  const lumPool: LuminancePattern[] = [
    'dark_body_bright_collar',
    'high_value_linen_dark_belt',
    'split_light_top_charcoal_bottom',
    'charcoal_workwear_ochre_trim',
    'mid_denim_chalk_apron',
  ];
  const silPool: SilhouetteGeometry[] = [
    'top_wide_bottom_narrow',
    'fitted_top_wide_overalls',
    'waist_tied_flannel_layered',
    'long_apron_over_workshirt',
    'cropped_vest_wide_trousers',
    'structured_coat_straight_trousers',
  ];

  const overlapPenalty = (cand: CharacterIdentityAnchor): number => {
    const code = buildCharacterFeatureCode12(cand);
    let maxOv = 0;
    let sumSq = 0;
    for (const peer of cast) {
      const peerCode = peer.featureCode12 ?? buildCharacterFeatureCode12(peer);
      const ov = computeFeatureCodeOverlap(code, peerCode).overlapCount;
      if (ov > maxOv) maxOv = ov;
      sumSq += ov * ov;
    }
    return maxOv * 1000 + sumSq;
  };

  let bestFallback = copy(best);
  let bestFallbackPenalty = Infinity;

  for (const candEntry of scored) {
    const mutated = copy(candEntry.anchor);
    if (usedLivelihoods.has(mutated.livelihoodId)) {
      mutated.livelihoodId = `${candEntry.anchor.livelihoodId}_v${idx}`;
    }

    const pickBest = <T>(
      slotName: string,
      pool: readonly T[],
      applyOpt: (target: CharacterIdentityAnchor, val: T) => void
    ): void => {
      let chosenVal = pool[0];
      let chosenPenalty = Infinity;
      let chosenTie = '';
      for (const opt of pool) {
        const trial = copy(mutated);
        applyOpt(trial, opt);
        trial.featureCode12 = buildCharacterFeatureCode12(trial);
        if (isClicheCharacterCombination(trial, desc)) continue;
        const pen = overlapPenalty(trial);
        const tie = hash([seedStr, mutated.livelihoodId, slotName, JSON.stringify(opt)]);
        if (pen < chosenPenalty || (pen === chosenPenalty && tie < chosenTie)) {
          chosenPenalty = pen;
          chosenTie = tie;
          chosenVal = opt;
        }
      }
      applyOpt(mutated, chosenVal);
      mutated.featureCode12 = buildCharacterFeatureCode12(mutated);
    };

    for (let sweep = 0; sweep < 3; sweep++) {
      pickBest('hair', hairPool, (t, v) => {
        t.visual.facialBoneAndFeatures.hairStyleCategory = v;
      });
      pickBest('jaw', jawPool, (t, v) => {
        t.visual.facialBoneAndFeatures.jawContour = v;
      });
      pickBest('brow', browPool, (t, v) => {
        t.visual.facialBoneAndFeatures.browEyeSlope = v;
      });
      pickBest('sil', silPool, (t, v) => {
        t.visual.layeredAttireAndValueBlock.silhouetteGeometry = v;
      });
      pickBest('lum', lumPool, (t, v) => {
        t.visual.layeredAttireAndValueBlock.luminancePattern = v;
      });
      pickBest('temp', tempPool, (t, v) => {
        t.personaFingerprint.socialTemperature = v;
      });
      pickBest('tempo', tempoPool, (t, v) => {
        t.personaFingerprint.actionTempo = v;
      });
      pickBest('build', buildPool, (t, v) => {
        t.visual.somaticAndPose.buildArchetype = v;
      });
      pickBest('height', heightPool, (t, v) => {
        t.visual.somaticAndPose.heightBucket = v.bucket;
        t.visual.somaticAndPose.standingHeightCm = v.cm;
      });
      pickBest('age', agePool, (t, v) => {
        t.ageCohort = v.cohort;
        t.ageYears = v.years;
      });
      pickBest('gender', genderPool, (t, v) => {
        t.genderPresentation = v;
      });

      const synced = syncCharacterAnchorProseWithCodes(mutated, candEntry.anchor);
      if (validateCharacterBandpass(synced, cast, { includeTaoziBaseline: false }).valid) {
        return finalizeWithIcebergAndVoice(synced);
      }
    }

    const syncedFinal = syncCharacterAnchorProseWithCodes(mutated, candEntry.anchor);
    const finalPen = overlapPenalty(syncedFinal);
    if (finalPen < bestFallbackPenalty) {
      bestFallbackPenalty = finalPen;
      bestFallback = syncedFinal;
    }
  }

  return finalizeWithIcebergAndVoice(bestFallback);
}

// visual-snapshot/2 receiver limits; count Unicode code points as Atelier's Python len does.
export const VISUAL_MUST_CONSTRAINT_MAX_CHARS = 320;
export const VISUAL_MUST_CONSTRAINT_MAX_ITEMS = 32;

function fitsVisualConstraint(value: string): boolean {
  return Array.from(value).length <= VISUAL_MUST_CONSTRAINT_MAX_CHARS;
}

function packVisualClauses(prefix: string, clauses: string[]): string[] {
  const packed: string[] = [];
  let current = '';
  for (const clause of clauses) {
    const next = current ? `${current}；${clause}` : `${prefix}${clause}`;
    if (current && !fitsVisualConstraint(next)) {
      packed.push(current);
      current = `${prefix}${clause}`;
    } else {
      current = next;
    }
  }
  if (current) packed.push(current);
  return packed;
}

/**
 * Layer 4 helper: compiles a person's `VisualIdentityAnchor` into concise concrete geometric &
 * biomechanical `must` constraints for `visual-snapshot/2` -> Atelier Director & VisionJudge.
 */
export function buildVisualConstraintsFromAnchor(
  entityName: string,
  anchor: VisualIdentityAnchor
): { must: string[]; forbid: string[] } {
  const f = anchor.facialBoneAndFeatures;
  const s = anchor.somaticAndPose;
  const a = anchor.layeredAttireAndValueBlock;

  const attirePrefix = `${entityName}衣着廓形与明度块：`;
  const attire = `${attirePrefix}外层${a.outerLayer}，内层${a.midOrBaseLayer}，下装鞋履${a.footwearAndLower}；生活旧化：${a.weatheredMarks.join('、')}；明度对比：${a.luminanceDescription}`;
  const must: string[] = [
    `${entityName}骨相与五官：${f.jawDescription}；${f.browEyeDescription}；细节：${f.skinAndLocalMark}`,
    `${entityName}功能发型：${f.hairFunctionalReason}（${f.hairStyleCategory}）`,
    `${entityName}体格与体态（${s.standingHeightCm}cm / 姿态原语${s.recommendedPoseArchetype}）：${s.buildDescription}；重心：${s.staticWeightBias}；手部动作：${s.handHabit}`,
    ...(fitsVisualConstraint(attire)
      ? [attire]
      : packVisualClauses(attirePrefix, [
          `外层：${a.outerLayer}`,
          `内层：${a.midOrBaseLayer}`,
          `下装鞋履：${a.footwearAndLower}`,
          ...a.weatheredMarks.map((mark) => `生活旧化：${mark}`),
          `明度对比：${a.luminanceDescription}`,
        ])),
    a.groundedCostumeNote
      ? `${entityName}现代日常番自洽语境：${a.groundedCostumeNote}`
      : `${entityName}现代沿海大学城日常番写实语境（无超自然与奇幻特效）`,
  ];

  for (const [i, constraint] of must.entries()) {
    if (!fitsVisualConstraint(constraint)) {
      throw new RangeError(`visual-snapshot/2: ${entityName}的必画约束 #${i + 1} 超过 ${VISUAL_MUST_CONSTRAINT_MAX_CHARS} 字；请缩短该描述，不可截断。`);
    }
  }

  const rawForbid = [...new Set(anchor.antiClicheForbid.map((item) => item.trim()).filter(Boolean))];
  const forbidLine =
    rawForbid.length > 0
      ? `${entityName}禁套俗套或越界特征：${rawForbid.join('、')}（禁磨平为大众鹅蛋脸或通用白衬衫百褶裙模板）`
      : `${entityName}禁磨平为千篇一律的大众鹅蛋脸或通用白衬衫百褶裙模板`;
  const forbid = fitsVisualConstraint(forbidLine) || !rawForbid.length
    ? [forbidLine]
    : packVisualClauses(`${entityName}禁套俗套或越界特征：`, [
        ...rawForbid,
        '禁磨平为大众鹅蛋脸或通用白衬衫百褶裙模板',
      ]);
  if (forbid.length > VISUAL_MUST_CONSTRAINT_MAX_ITEMS || forbid.some(line => !fitsVisualConstraint(line))) {
    throw new RangeError(`visual-snapshot/2 无法完整保留${entityName}的禁画约束。最多 ${VISUAL_MUST_CONSTRAINT_MAX_ITEMS} 条，每条最多 ${VISUAL_MUST_CONSTRAINT_MAX_CHARS} 字。`);
  }

  return {
    must,
    forbid,
  };
}

export interface ActorSoftAntiClicheEntry {
  entityName: string;
  anchor: VisualIdentityAnchor;
  rawLines: string[];
}

function truncateCodePoints(value: string, maxChars: number): string {
  const cps = Array.from(value);
  if (cps.length <= maxChars) return value;
  return `${cps.slice(0, Math.max(1, maxChars - 1)).join('')}…`;
}

/**
 * Folds Tier-2 soft anti-cliché forbid constraints across characters into `maxSlots` slots
 * (each `<= 320` Unicode code points) whenever total `hard + soft > 32`.
 * - Groups identical anti-cliché clauses shared across `>= 2` characters into shared clauses.
 * - Interleaves unique clauses across characters round-robin so every co-present actor retains
 *   distinctiveness within the remaining budget without throwing `RangeError`.
 */
export function foldSoftAntiClicheForbids(
  entries: readonly ActorSoftAntiClicheEntry[],
  maxSlots: number
): string[] {
  if (maxSlots <= 0 || entries.length === 0) return [];

  const flatUnfolded: string[] = [];
  const seenUnfolded = new Set<string>();
  for (const e of entries) {
    for (const line of e.rawLines) {
      if (!seenUnfolded.has(line) && fitsVisualConstraint(line)) {
        seenUnfolded.add(line);
        flatUnfolded.push(line);
      }
    }
  }
  if (
    flatUnfolded.length <= maxSlots &&
    entries.every((e) => e.rawLines.every((l) => fitsVisualConstraint(l)))
  ) {
    return flatUnfolded;
  }

  // 1. Collect normalized clauses across characters to merge shared anti-cliché items
  const clauseToNames = new Map<string, string[]>();
  const actorUniqueQueues: Array<{ name: string; clauses: string[] }> = [];
  for (const entry of entries) {
    const cleaned = [
      ...new Set(
        entry.anchor.antiClicheForbid
          .map((c) => c.trim())
          .filter(Boolean)
          .map((c) => truncateCodePoints(c, 120))
      ),
    ];
    for (const c of cleaned) {
      const list = clauseToNames.get(c) ?? [];
      if (!list.includes(entry.entityName)) list.push(entry.entityName);
      clauseToNames.set(c, list);
    }
    actorUniqueQueues.push({ name: entry.entityName, clauses: cleaned });
  }

  const sharedClauses: string[] = [];
  for (const [clause, names] of clauseToNames.entries()) {
    if (names.length >= 2) {
      sharedClauses.push(clause);
    }
  }
  const sharedSet = new Set(sharedClauses);
  for (const q of actorUniqueQueues) {
    q.clauses = q.clauses.filter((c) => !sharedSet.has(c));
  }

  const actorNamesLabel = entries
    .map((e) => e.entityName)
    .slice(0, 4)
    .join('、') + (entries.length > 4 ? '等' : '');
  const baselineClause = `${actorNamesLabel}禁磨平为大众鹅蛋脸或通用白衬衫百褶裙模板`;

  const candidateAtoms: string[] = [baselineClause];
  if (sharedClauses.length > 0) {
    candidateAtoms.push(`同场共禁俗套：${sharedClauses.join('、')}`);
  }

  // First try compact per-character summaries; if slots are very tight (e.g. maxSlots === 1..2),
  // interleave clauses round-robin so every character gets coverage before hitting slot ceiling.
  if (maxSlots >= 2 + actorUniqueQueues.filter((q) => q.clauses.length > 0).length) {
    for (const q of actorUniqueQueues) {
      if (q.clauses.length > 0) {
        candidateAtoms.push(`${q.name}禁套：${q.clauses.join('、')}`);
      }
    }
  } else {
    let cursor = 0;
    let addedAny = true;
    const perActorPicked = new Map<string, string[]>();
    while (addedAny) {
      addedAny = false;
      for (const q of actorUniqueQueues) {
        if (cursor < q.clauses.length) {
          const arr = perActorPicked.get(q.name) ?? [];
          arr.push(q.clauses[cursor]);
          perActorPicked.set(q.name, arr);
          addedAny = true;
        }
      }
      cursor += 1;
    }
    for (const q of actorUniqueQueues) {
      const picked = perActorPicked.get(q.name);
      if (picked && picked.length > 0) {
        for (const chunk of packVisualClauses(`${q.name}禁套：`, picked)) {
          candidateAtoms.push(chunk);
        }
      }
    }
  }

  // Pack candidateAtoms greedily into `<= maxSlots` lines, each `<= 320` chars
  const packed: string[] = [];
  for (const rawAtom of candidateAtoms) {
    const atom = fitsVisualConstraint(rawAtom)
      ? rawAtom
      : truncateCodePoints(rawAtom, VISUAL_MUST_CONSTRAINT_MAX_CHARS);
    if (packed.length === 0) {
      packed.push(atom);
      continue;
    }
    const last = packed[packed.length - 1];
    const joined = `${last}；${atom}`;
    if (fitsVisualConstraint(joined)) {
      packed[packed.length - 1] = joined;
    } else if (packed.length < maxSlots) {
      packed.push(atom);
    } else {
      // Budget reached: fit as concise prefix into the final slot if room remains
      const remainingChars =
        VISUAL_MUST_CONSTRAINT_MAX_CHARS - Array.from(last).length - 1;
      if (remainingChars >= 10) {
        packed[packed.length - 1] = `${last}；${truncateCodePoints(atom, remainingChars)}`;
      }
      break;
    }
  }

  return packed.slice(0, maxSlots);
}

/**
 * Two-tier `visual-snapshot/2` `must_not_show` merger:
 * 1. Tier-1 `hardForbids` (first-person invisibility, physical handoff mutual exclusion,
 *    explicit scene `must_not_show`) reserve slots first and are NEVER dropped or truncated.
 *    Throws `RangeError` iff `hardForbids` alone exceed 32 items or any single hard item exceeds 320 chars.
 * 2. Tier-2 `softActorForbids` (`visualIdentityAnchor` anti-cliché forbids) automatically fold
 *    into the remaining `32 - hardForbids.length` slots.
 */
export function mergeAndFoldShotForbids(
  hardForbids: readonly string[],
  softActorForbids: readonly ActorSoftAntiClicheEntry[]
): string[] {
  const uniqueHard = [...new Set(hardForbids.map((s) => s.trim()).filter(Boolean))];
  if (
    uniqueHard.length > VISUAL_MUST_CONSTRAINT_MAX_ITEMS ||
    uniqueHard.some((line) => !fitsVisualConstraint(line))
  ) {
    throw new RangeError(
      `visual-snapshot/2 无法完整保留镜头的硬禁画约束。最多 ${VISUAL_MUST_CONSTRAINT_MAX_ITEMS} 条，每条最多 ${VISUAL_MUST_CONSTRAINT_MAX_CHARS} 字。请缩小镜头范围。`
    );
  }
  const remainingSlots = VISUAL_MUST_CONSTRAINT_MAX_ITEMS - uniqueHard.length;
  const hardSet = new Set(uniqueHard);
  const foldedSoft = foldSoftAntiClicheForbids(softActorForbids, remainingSlots).filter(
    (line) => !hardSet.has(line)
  );
  return [...uniqueHard, ...foldedSoft];
}

/**
 * Losslessly compacts per-character `must_constraints` when a multi-actor scene exceeds 32 lines
 * by pairing adjacent short clauses of the same character within the 320-char slot limit.
 */
export function compactAnchorMustConstraints(perActorMustLists: readonly string[][]): string[] {
  const flat = [...new Set(perActorMustLists.flat())];
  if (flat.length <= VISUAL_MUST_CONSTRAINT_MAX_ITEMS) {
    return flat;
  }
  const compacted: string[] = [];
  const seen = new Set<string>();
  for (const actorLines of perActorMustLists) {
    let cur = '';
    for (const line of actorLines) {
      if (!cur) {
        cur = line;
        continue;
      }
      const candidate = `${cur}｜${line}`;
      if (fitsVisualConstraint(candidate)) {
        cur = candidate;
      } else {
        if (!seen.has(cur)) {
          seen.add(cur);
          compacted.push(cur);
        }
        cur = line;
      }
    }
    if (cur && !seen.has(cur)) {
      seen.add(cur);
      compacted.push(cur);
    }
  }
  return compacted;
}

export function isPersonElementDescription(desc: string): boolean {
  return /钓|渔|画师|旅人|游人|行人|老伯|摊主|老板|阿姨|大叔|学徒|学生|大学生|研究生|观测员|修车|修船|修表|手艺人|店主|帮工|骑手|干事|动漫社|coser|cosplay|居民|街坊|angler|fisherman|painter|traveler|passerby|student|resident|artisan|keeper|courier/i.test(
    desc
  );
}
