import type {
  ActionOutcome,
  BondEdgeMeta,
  BondTargetKind,
  BondTier,
  CharacterIdentityAnchor,
  CherishedPropSpec,
  EntityId,
  EntityState,
  RelationEdge,
  ScarcityVector,
  SealedIcebergKernel,
  Tick,
  VoiceTextureProfile,
} from '../types.ts';
import {
  blocked,
  copy,
  demand,
  Draft,
  edge,
  hash,
  isValidEntityId,
  ok,
  range,
  Tables,
} from '../kernel/index.ts';
import { syncLivingAppellation } from './appellation-growth.ts';

const BOND_TIER_RANK: Record<BondTier, number> = {
  R0: 0,
  R1: 1,
  R2: 2,
  R3: 3,
};

export function bondTierRank(tier: BondTier): number {
  return BOND_TIER_RANK[tier] ?? 0;
}

function readEntities(t: Tables | Draft): EntityState[] {
  return t instanceof Draft
    ? t.entries<EntityState>('entities:all')
    : t.listGroup<EntityState>('entities:all');
}

function readBondEdges(t: Tables | Draft, pattern: string): RelationEdge[] {
  if (t instanceof Draft) {
    const parts = pattern.split(':');
    const from = parts[2] === '*' ? null : parts[2];
    const to = parts[3] === '*' ? null : parts[3];
    return t.links('bond', from, to);
  }
  return t.listGroup<RelationEdge>(pattern);
}

// --- Sealed Iceberg Catalog (Doc 32 §2 & §2.1: L2 daily knots, strictly disjoint from T1-T5 fixtures!) ---

interface RawIcebergSeed {
  id: string;
  quadrant: 'hidden_known' | 'sealed_unconscious';
  pastDailyKnot: string;
  somaticProjection: string;
  triggerKeywords: string[];
  derivedAnomalyMark: string;
  cherishedProp: CherishedPropSpec;
}

const DAILY_ICEBERG_SEEDS: readonly RawIcebergSeed[] = [
  {
    id: 'ice_darkroom_timer',
    quadrant: 'hidden_known',
    pastDailyKnot: '大一时把摄影社公用暗房定时器摔坏过一次，自己掏生活费悄悄买了个二手铜壳机械秒表赔上，却没好意思跟老社长解释误会就退了群',
    somaticProjection: '听见急促的机械滴答声或别人提起社团公物损坏时，手指会下意识按住口袋边确认东西还在',
    triggerKeywords: ['秒表', '暗房', '退社', '公物', '定时器'],
    derivedAnomalyMark: '外套内袋口有一圈被圆表壳长期坠出的弧形磨白印',
    cherishedProp: {
      kind: 'brass_pocket_timer',
      label: '磨白铜壳机械秒表',
      caps: ['portable', 'rigid'],
      v: { mass: 1, area: 1 },
      wearDetail: '表圈磕过一道小坑，背面贴着半截褪色胶布',
      originAnchor: '大一退社前自己攒生活费买来顶替暗房坏件后留下的二手铜秒表',
    },
  },
  {
    id: 'ice_family_ledger_favor',
    quadrant: 'hidden_known',
    pastDailyKnot: '老家小五金铺前年周转吃紧时受过隔壁木匠叔一笔没打借条的垫款，总记挂着攒够兼职结余先把人情还清',
    somaticProjection: '遇到别人逞强硬扛开销或算不清零钱时，嘴上不说但会顺手多塞一件耐用的小工具过去',
    triggerKeywords: ['借条', '周转', '垫款', '记账本', '五金'],
    derivedAnomalyMark: '随身皮夹边缘夹着一张折得起毛的牛皮纸小账页',
    cherishedProp: {
      kind: 'canvas_ledger_pouch',
      label: '磨边帆布零钱工具袋',
      caps: ['portable', 'pouch', 'closable'],
      v: { mass: 1, area: 1, opened: false },
      wearDetail: '拉链头换成了手拧的细黄铜丝环',
      originAnchor: '从老家五金铺带出来一直装零钱和小工具的旧帆布袋',
    },
  },
  {
    id: 'ice_burnt_first_batch',
    quadrant: 'sealed_unconscious',
    pastDailyKnot: '刚当学徒头一周替师姐看炉时睡过去烤焦过整炉预订餐包，师姐替她担了责没扣工钱，从此对定闹钟和炉温格外紧绷',
    somaticProjection: '闻到焦糊味或听人说“替你顶一下班”时，会莫名坐不住想先去确认时间刻度',
    triggerKeywords: ['看炉', '烤焦', '顶班', '闹钟', '预订'],
    derivedAnomalyMark: '左腕内侧总戴着一只表带缠过线头的旧电子震动表',
    cherishedProp: {
      kind: 'enamel_thermos_mug',
      label: '磕掉一点白漆的搪瓷保温杯',
      caps: ['portable', 'vessel', 'closable'],
      v: { mass: 1, area: 1, warmth: 52, water: 2, opened: false },
      limits: { water: 4, warmth: 100 },
      wearDetail: '杯把缠着防烫棉绳，杯底有一圈旧茶渍',
      originAnchor: '刚进店学徒那年带班师姐分给她熬夜提神用的旧搪瓷杯',
    },
  },
  {
    id: 'ice_unreturned_field_compass',
    quadrant: 'hidden_known',
    pastDailyKnot: '上学期野外实习向带队学长借过一只旧地质罗盘，还没来得及当面还对方就提前出国交换了，一直妥善收在包里怕磕碰',
    somaticProjection: '别人随手借东西不记归还日子时，会多嘴叮嘱一句放稳当些',
    triggerKeywords: ['罗盘', '交换', '归还', '实习', '借物'],
    derivedAnomalyMark: '背包侧袋专门缝了一道防滑魔术贴扣条',
    cherishedProp: {
      kind: 'brass_field_compass',
      label: '带皮套旧测向罗盘',
      caps: ['portable', 'rigid'],
      v: { mass: 1, area: 1 },
      wearDetail: '皮套搭扣磨出了深褐包浆，内侧写着缩写字母',
      originAnchor: '一位提前出国交换的前辈临走前借给自己、还没来得及当面归还的旧罗盘',
    },
  },
  {
    id: 'ice_cancelled_late_radio',
    quadrant: 'hidden_known',
    pastDailyKnot: '接手过一档只播了三周就被合并停掉的深夜海风环境音栏目，留着唯一一盘没播出的雨夜防波堤磁带收在随身铁盒里',
    somaticProjection: '听见窗外雨声打在铁皮檐上时，会习惯性放轻说话嗓门像怕吵着旁人',
    triggerKeywords: ['停播', '夜班栏目', '环境音', '磁带', '底噪'],
    derivedAnomalyMark: '帆布包带根部别着一枚磨掉字迹的旧金属小圆章',
    cherishedProp: {
      kind: 'taped_cassette_tin',
      label: '贴美纹纸的旧薄荷铁盒',
      caps: ['portable', 'pouch', 'closable'],
      v: { mass: 1, area: 1, opened: false },
      wearDetail: '铁盒角贴着写有“海堤03”的泛黄纸胶带',
      originAnchor: '以前录深夜海风环境音时自己专门拿来收备用磁带与小零件的薄荷铁盒',
    },
  },
  {
    id: 'ice_cracked_kiln_plate',
    quadrant: 'sealed_unconscious',
    pastDailyKnot: '第一回独立做器物时急着趁热拆封，冷风灌进去惊裂了准备送家里人的整套杯碟，后来养成凡事等凉透再动手的慢脾气',
    somaticProjection: '旁人催着“赶紧趁热拆开看看”时，手头反而会慢下来先把边角压稳',
    triggerKeywords: ['惊裂', '趁热', '青釉', '心急', '杯碟'],
    derivedAnomalyMark: '右拇指外侧有一小块常年干活留下的浅茧',
    cherishedProp: {
      kind: 'linen_wrapped_teacup_case',
      label: '粗亚麻布裹着的旧木纹随身杯套',
      caps: ['portable', 'pouch'],
      v: { mass: 1, area: 1 },
      wearDetail: '系带染着洗不掉的一点浅青灰印',
      originAnchor: '自己早年做器物留下的第一只没裂的素烧杯与粗亚麻布套',
    },
  },
  {
    id: 'ice_rowing_ankle_bench',
    quadrant: 'hidden_known',
    pastDailyKnot: '去年秋季校际赛前一周扭伤脚踝没能上场，坐在岸边替队友记了一整天分段表，嘴上说无所谓其实一直留着那块记事夹板',
    somaticProjection: '站在水边看船过弯时，手指会无意识在腿侧轻轻打起节拍',
    triggerKeywords: ['分段表', '替补', '脚踝', '校际赛', '航道'],
    derivedAnomalyMark: '右脚运动袜口总比左脚多折一道护踝边',
    cherishedProp: {
      kind: 'waterproof_lap_clipboard',
      label: '磕弯过一角的A5防水记事夹板',
      caps: ['portable', 'surface', 'rigid'],
      v: { mass: 1, area: 2, limit: 6, seat: 'flat' },
      limits: { load: 6 },
      wearDetail: '铝边右上角磕弯了一点又自己掰平过',
      originAnchor: '去年秋季赛坐在岸边替队友记了一整天时间留下来的防水夹板',
    },
  },
  {
    id: 'ice_missed_ferry_parcel',
    quadrant: 'hidden_known',
    pastDailyKnot: '前年台风封航那天替一位赶毕业离校的朋友冒雨送落下的档案袋去渡口，只赶上船尾浪花，自那以后出门总多备两只密封防雨袋',
    somaticProjection: '一听见别人说“明天一早就要交/要走”，脚下步子就会不自觉加快半拍',
    triggerKeywords: ['封航', '档案袋', '渡口', '离校', '急件'],
    derivedAnomalyMark: '挎包内层永远多塞着两只叠得方正的厚透明密封防雨袋',
    cherishedProp: {
      kind: 'tarpaulin_dispatch_satchel',
      label: '补过肩带的双层防雨斜挎袋',
      caps: ['portable', 'pouch', 'closable'],
      v: { mass: 1, area: 2, opened: false },
      wearDetail: '肩带垫肩处用粗尼龙线密密补过两道',
      originAnchor: '前年台风天跑渡口淋透之后自己亲手拿粗尼龙线加固过的防雨斜挎袋',
    },
  },
  {
    id: 'ice_old_bridge_sketchbook',
    quadrant: 'hidden_known',
    pastDailyKnot: '第一次交现场实测作业时漏记了涨潮时刻被老师打回重跑一趟，自那以后宁可多核对两遍绝不凭印象估摸',
    somaticProjection: '听到别人说“差不多就行、估摸着来吧”时，眉头会轻轻拧一下再低头确认手头刻度',
    triggerKeywords: ['打回重测', '估摸', '潮水时刻', '漏算', '核对'],
    derivedAnomalyMark: '随身硬壳本封底贴着一张手抄的高低潮时刻简表',
    cherishedProp: {
      kind: 'taped_hardcover_pad',
      label: '封脊缠黄胶带的硬壳速写垫板',
      caps: ['portable', 'surface', 'rigid'],
      v: { mass: 1, area: 2, limit: 8, seat: 'flat' },
      limits: { load: 8 },
      wearDetail: '垫板侧边自己用刀尖刻了十厘米比对刻度',
      originAnchor: '大二第一次实测返工后自己刻上比对刻度一直用到现在的硬壳垫板',
    },
  },
  {
    id: 'ice_seawall_retired_partner',
    quadrant: 'sealed_unconscious',
    pastDailyKnot: '以前带过自己的前辈搬去内陆前留下一把旧黄铜折叠尺，头两年还常通消息，这两年渐渐只剩逢年过节一句问候',
    somaticProjection: '遇到年轻学生认真蹲在岸边记东西时，原本生硬的语气会不自觉放缓半分',
    triggerKeywords: ['前辈', '搬去内陆', '黄铜折尺', '逢年过节', '抄数'],
    derivedAnomalyMark: '外套内袋扣眼磨得发亮，专挂那根防丢细棉绳',
    cherishedProp: {
      kind: 'brass_folding_ruler_case',
      label: '系防丢棉绳的旧黄铜折尺套',
      caps: ['portable', 'rigid', 'closable'],
      v: { mass: 1, area: 1, opened: false },
      wearDetail: '皮套棱角被海风和手汗磨得圆滑发亮',
      originAnchor: '退休搬去内陆的老搭档临走前留给他的旧黄铜折尺',
    },
  },
  {
    id: 'ice_nursery_frost_graft',
    quadrant: 'hidden_known',
    pastDailyKnot: '三年前倒春寒那晚家里老院子两株嫁接老梅树没盖严实冻伤了半边枝，后来一到起北风的傍晚就总想多巡一圈苗木',
    somaticProjection: '傍晚风向转北或天色发白时，说话间手就会顺手去摸草绳结紧不紧',
    triggerKeywords: ['倒春寒', '嫁接', '北风', '冻伤', '老梅树'],
    derivedAnomalyMark: '帆布工具兜外侧总挂着一小捆裁好长度的备用软麻绳',
    cherishedProp: {
      kind: 'oiled_wood_pruner_roll',
      label: '抹过菜籽油的旧木柄修枝剪袋',
      caps: ['portable', 'pouch'],
      v: { mass: 1, area: 1 },
      wearDetail: '木柄握把处印着深浅不一的五指握痕',
      originAnchor: '在自家老院子侍弄花木用了好几年、定期抹菜籽油保养的旧布剪袋',
    },
  },
  {
    id: 'ice_flea_shop_unsold_radio',
    quadrant: 'hidden_known',
    pastDailyKnot: '开店头一年不懂行情，把一位搬家老教授托她代管半年的旧电子管收音机当寻常杂货卖掉了，找不回买主成了心底一桩亏欠',
    somaticProjection: '凡是熟客随口提过“先寄放两天”的旧物件，哪怕占地方也绝不往外摆价签',
    triggerKeywords: ['寄放', '代管', '电子管', '价签', '找不回'],
    derivedAnomalyMark: '钥匙串上总多挂着一枚贴红纸条的里屋寄放柜小铜锁钥匙',
    cherishedProp: {
      kind: 'wooden_abacus_tray',
      label: '包铜角旧樟木算盘托盘',
      caps: ['portable', 'surface', 'rigid'],
      v: { mass: 2, area: 3, limit: 12, seat: 'flat' },
      limits: { load: 12 },
      wearDetail: '盘沿有一道用蜂蜡仔细填平的旧裂纹',
      originAnchor: '开店第一年盘点旧货留下来自己填过蜂蜡一直顺手在用的樟木托盘',
    },
  },
];

export function sealIcebergKernel(
  seedKey: string,
  raw: Omit<SealedIcebergKernel, 'sealedHash'>
): SealedIcebergKernel {
  const sealedHash = hash([
    'sealed-iceberg-v2',
    seedKey,
    raw.kernelId,
    raw.quadrant,
    raw.pastDailyKnot,
    raw.derivedAnomalyMark,
    raw.cherishedPropSpec.kind,
  ]);
  return {
    ...copy(raw),
    sealedHash,
  };
}

/**
 * Verifies that a character's sealed iceberg commitment has NEVER been mutated or flipped
 * after `t_spawn` to flatter a user's leading question (`Doc 32 §5.2 冰山抗暗示翻转率 = 0%`).
 */
export function verifySealedIcebergCommitment(
  seedKey: string,
  kernel: SealedIcebergKernel
): boolean {
  const expected = sealIcebergKernel(seedKey, kernel).sealedHash;
  return expected === kernel.sealedHash;
}

/**
 * Deterministic anti-archetype iceberg sampler:
 * Step 1 of Doc 32 §2.1 ("内核先行 -> 表面反常细节与随身旧物派生").
 * Ensures no two characters in the same cast share the same sealed iceberg kernel or cherished prop!
 */
export function sampleSealedIcebergForCast(
  existingCharacters: readonly CharacterIdentityAnchor[],
  seedStr: string
): SealedIcebergKernel {
  const usedIds = new Set(
    existingCharacters
      .map((c) => c.sealedIceberg?.kernelId)
      .filter((id): id is string => typeof id === 'string' && id.length > 0)
  );
  const usedProps = new Set(
    existingCharacters
      .map((c) => c.sealedIceberg?.cherishedPropSpec.kind)
      .filter((k): k is string => typeof k === 'string' && k.length > 0)
  );

  const candidates = DAILY_ICEBERG_SEEDS.filter(
    (s) => !usedIds.has(s.id) && !usedProps.has(s.cherishedProp.kind)
  );
  const pool = candidates.length > 0 ? candidates : DAILY_ICEBERG_SEEDS;

  const sorted = [...pool].sort((a, b) =>
    hash([seedStr, a.id]).localeCompare(hash([seedStr, b.id]))
  );
  const picked = sorted[0];

  return sealIcebergKernel(seedStr, {
    kernelId: picked.id,
    quadrant: picked.quadrant,
    pastDailyKnot: picked.pastDailyKnot,
    somaticProjection: picked.somaticProjection,
    triggerKeywords: [...picked.triggerKeywords],
    derivedAnomalyMark: picked.derivedAnomalyMark,
    cherishedPropSpec: copy(picked.cherishedProp),
    secondaryTownSlot: null,
  });
}

/**
 * Derives a rich, anti-棒读 `VoiceTextureProfile` tailored to a character's livelihood,
 * socialTemperature, actionTempo, and off-duty daily personality.
 */
export function buildVoiceTextureForCharacter(
  anchor: Pick<
    CharacterIdentityAnchor,
    'livelihoodId' | 'livelihoodLabel' | 'ageCohort' | 'personaFingerprint'
  >
): VoiceTextureProfile {
  const id = anchor.livelihoodId;
  const temp = anchor.personaFingerprint.socialTemperature;
  const tempo = anchor.personaFingerprint.actionTempo;

  if (id === 'college_companion_student') {
    return {
      sentenceLengthBias: 'medium_conversational',
      lexicalRegister: '平实清淡的大学日常口语，留心眼前光线、水痕与小物件，不讲大道理也不端架子',
      openingHabit: '顺着眼前看到的一处小动静自然接话，不复述对方问句，不喊口号式开场白',
      deflectionHabit: '不好意思或拿不准时，指腹轻轻摩一下笔记本边角，先把话题落回茶杯冷热或外头风声上',
      familiarityShift: {
        strangerR0R1: '温和有礼但留出半步分寸，不贸然打听别人私事',
        familiarR2R3: '省掉寒暄客套，敢轻轻吐槽一句，也会默默记着对方随口提过的小缺口',
      },
      offDutyQuirks: ['怕午后闷潮', '散步爱看水面漂过的小东西', '桌上爱留一杯温水'],
      specialistWakeTriggers: ['整理散乱笔记', '核对日程约定', '帮朋友收拾受潮纸页'],
    };
  }

  if (id.startsWith('seawall_tide_observer')) {
    return {
      sentenceLengthBias: 'short_clipped',
      lexicalRegister: '海边老街坊实在短句，少修饰词，闲聊时只聊茶浓不浓、风硬不硬，干活时才提潮位水尺',
      openingHabit: '先看一眼天色或手头水杯，两三个字干脆起头，绝不绕弯客套',
      deflectionHabit: '被问到旧事或犯难时，闷头拧紧保温杯盖或拿拇指弹一下夹板铁夹，只丢半句“早翻篇的事了”',
      familiarityShift: {
        strangerR0R1: '点头应声、言简意赅，提醒一句路滑就忙自己的',
        familiarR2R3: '会顺手给你倒半杯热浓茶，嘴上嫌外头风大别瞎晃，其实记着你上次来的钟点',
      },
      offDutyQuirks: ['爱喝酽热的苦荞茶', '嫌塑料雨衣闷汗宁可穿旧夹克', '歇脚喜欢背风坐石阶低处'],
      specialistWakeTriggers: ['大风浪逼近防波堤', '水尺浮标卡滞', '海堤地面反常积水倒灌'],
    };
  }

  if (id.startsWith('watch_bike_eng_student')) {
    return {
      sentenceLengthBias: 'hesitant_fragmented',
      lexicalRegister: '工科男生松散口语，平时有点走神慢半拍，说到手头卡住的活计才会突然补一句很具体的实在话',
      openingHabit: '先“啊？”或“等下”慢半拍回过神，直接接后半截意思，从不完整复述问题',
      deflectionHabit: '心虚或不想多聊休学原因时，低头拿两根手指转小螺丝刀或擦镜片，把话岔去链条松紧上',
      familiarityShift: {
        strangerR0R1: '有点闷、问一句答半句，只报修不修得了',
        familiarR2R3: '会边干活边嘟囔刚踩的坑，顺手帮你把松掉的伞骨或车闸紧一下还不收钱',
      },
      offDutyQuirks: ['下午容易犯困找冰美式', '口袋里总攒着扎带和垫片', '怕吵闹人多的摊位'],
      specialistWakeTriggers: ['机械卡壳异响', '折页/支架松动承重不稳', '精细零件受潮生锈'],
    };
  }

  if (id.startsWith('night_bakery_apprentice')) {
    return {
      sentenceLengthBias: 'short_clipped',
      lexicalRegister: '爽快带点犯困烟火气的短句，爱拿吃食和冷暖打比方，嘴快心热不拿腔拿调',
      openingHabit: '常带着刚下早班的松快劲直接搭腔，有时顺手先把热乎纸袋递过去再说话',
      deflectionHabit: '被戳中心事或累极了时，拍拍围裙上并不存在的面粉，打个小哈欠岔开话头说该回去补觉了',
      familiarityShift: {
        strangerR0R1: '大方利落不怯场，指路借东西都很爽快',
        familiarR2R3: '见面先塞一块烤得最脆的边角料，看你脸色不好直接问是不是没吃早饭',
      },
      offDutyQuirks: ['清早下班最馋咸豆浆', '海风一吹就爱眯眼伸懒腰', '见不得粮食和干净纸袋淋湿'],
      specialistWakeTriggers: ['受潮发软的纸箱面袋', '赶早班交货时间撞车', '保温与封口防潮处理'],
    };
  }

  if (id.startsWith('arch_bridge_survey_student')) {
    return {
      sentenceLengthBias: 'measured_precise',
      lexicalRegister: '条理清楚、干净克制的学生口语，平时聊天礼貌清爽，不背教材术语，借还东西边界极清',
      openingHabit: '不绕圈子，直接点明自己确认过的那部分事实，没见过的干脆说没赶上',
      deflectionHabit: '不好意思求人或藏着心意时，把铅笔从发髻抽出来重新别紧一遍，借核对归还钟点掩过去',
      familiarityShift: {
        strangerR0R1: '客气周到、称呼礼貌，借一尺地方也会先问过',
        familiarR2R3: '放下生分客套，会主动把干爽的半边夹板或伞檐让给你，冷幽默吐槽一句评图死线',
      },
      offDutyQuirks: ['喝水只喝常温怕烫舌头', '走路不喜欢踩积水砖缝', '包里总备着干纸巾'],
      specialistWakeTriggers: ['木桥/棚架受力倾斜', '屋檐漏水走向排查', '狭窄场地拼桌摆放大件'],
    };
  }

  if (id.startsWith('secondhand_shop_owner')) {
    return {
      sentenceLengthBias: 'medium_conversational',
      lexicalRegister: '老街熟面孔老板娘的利落家常话，带点接地气的算账口吻，嘴上嫌麻烦手底下最护旧物和熟客',
      openingHabit: '嗓门清亮直接接茬，爱先挑对方手里拎着或淋湿的东西说事，绝不背书式寒暄',
      deflectionHabit: '心软帮了人怕对方客气时，拿指节敲敲樟木盘边摆摆手，推说“放我这儿也是占地方”',
      familiarityShift: {
        strangerR0R1: '敞亮干脆、在商言商，不乱探听来历',
        familiarR2R3: '跟自家晚辈似的念叨两句穿太少，柜台底下留着干毛巾和空木箱随时给你救急',
      },
      offDutyQuirks: ['雨天爱在柜台后剥橘子烤陈皮', '最烦别人把湿伞直接戳在旧书堆旁', '午后爱听收音机老歌'],
      specialistWakeTriggers: ['梅雨漏水抢救旧书木器', '辨认旧物磨损与来历', '腾挪店面空位救急寄存'],
    };
  }

  if (id.startsWith('anime_club_cosplay_student')) {
    return {
      sentenceLengthBias: 'medium_conversational',
      lexicalRegister: '鲜活接地气的女大学生日常口吻，完全不端中二角色架子，张口就是布料掉色、别针不够和周一早八',
      openingHabit: '像同校同学偶遇一样自然搭话，常一边按着帽子或背包带一边直奔眼前的麻烦',
      deflectionHabit: '别人夸手缝针脚或问起为什么一个人来试拍时，低头摸兜找安全别针，随口推说社团群里大家都在忙',
      familiarityShift: {
        strangerR0R1: '怕造型显眼挡路会主动侧身让道，客气道谢很干脆',
        familiarR2R3: '毫无包袱地吐槽假发扎脖子和缝纫机卡线，会大方借你透明防雨袋',
      },
      offDutyQuirks: ['包里永远塞着创可贴和别针', '怕海风吹乱刘海定型喷雾', '拍完照最想喝热奶茶'],
      specialistWakeTriggers: ['突发阵雨抢护怕湿布料与纸品', '临时用别针夹子固定防风棚布', '赶在天黑前抢光线'],
    };
  }

  // Fallback general mapping across remaining 7 archetypes so every single one has distinct voice texture!
  const byTempAndTempo: VoiceTextureProfile = {
    sentenceLengthBias:
      tempo === 'brisk_staccato'
        ? 'short_clipped'
        : tempo === 'absentminded_loose'
          ? 'hesitant_fragmented'
          : tempo === 'methodical_strict'
            ? 'measured_precise'
            : 'medium_conversational',
    lexicalRegister:
      temp === 'blunt_warm'
        ? '实在热乎的街坊日常口语，句子短促有烟火气，不拽文词也不说场面套话'
        : temp === 'pragmatic_terse'
          ? '惜字如金的干脆口语，平时只聊冷暖脚程，不主动抒情也不顺竿爬'
          : temp === 'formal_bounded'
            ? '清爽克制、分寸感强的现代日常交谈，有一说一，不替没见过的事打包票'
            : '慢半拍、沉浸在眼前小事里的松弛口语，想到哪处具体细节就只说那一处',
    openingHabit: '直接顺着眼前的天色、手头物件或对方最核心的一点接话，绝不复述对方原句',
    deflectionHabit: '有话不想直说时，顺手拨弄一下随身旧物或收拾手头边角，留半句白不往下点破',
    familiarityShift: {
      strangerR0R1: '礼貌简短、留有余地，交浅不言深',
      familiarR2R3: '熟稔自然，省去主语和客套寒暄，能直接递东西搭把手',
    },
    offDutyQuirks:
      anchor.ageCohort === 'midlife_36_55'
        ? ['阴雨天膝盖怕凉', '歇脚爱找背风檐下', '随身带擦手粗布巾']
        : ['困了爱找热饮提神', '鞋边沾泥会顺脚蹭掉', '惦记傍晚食堂或巷口小摊'],
    specialistWakeTriggers: [`${anchor.livelihoodLabel}本行活计卡壳`, '邻里突发漏水或大风搭手救急', '撞见反常磨损或物理痕迹'],
  };
  return byTempAndTempo;
}

// --- Same-Cast Prose Similarity & Reverse Code-Text Alignment (Doc 32 §2.1) ---

function extractBigrams(text: string): Set<string> {
  const cleaned = text.replace(/[\s，。；：、！？“”‘’（）().,;:!?-]/g, '');
  const out = new Set<string>();
  for (let i = 0; i + 1 < cleaned.length; i++) {
    out.add(cleaned.slice(i, i + 2));
  }
  return out;
}

export function computeAnchorProseSimilarity(
  a: CharacterIdentityAnchor,
  b: CharacterIdentityAnchor
): number {
  const textA = [
    a.appearanceReason,
    a.visual.facialBoneAndFeatures.jawDescription,
    a.visual.facialBoneAndFeatures.browEyeDescription,
    a.visual.facialBoneAndFeatures.skinAndLocalMark,
    a.visual.layeredAttireAndValueBlock.outerLayer,
    a.visual.layeredAttireAndValueBlock.midOrBaseLayer,
  ].join(' ');
  const textB = [
    b.appearanceReason,
    b.visual.facialBoneAndFeatures.jawDescription,
    b.visual.facialBoneAndFeatures.browEyeDescription,
    b.visual.facialBoneAndFeatures.skinAndLocalMark,
    b.visual.layeredAttireAndValueBlock.outerLayer,
    b.visual.layeredAttireAndValueBlock.midOrBaseLayer,
  ].join(' ');
  const biA = extractBigrams(textA);
  const biB = extractBigrams(textB);
  if (biA.size === 0 || biB.size === 0) return 0;
  let inter = 0;
  for (const x of biA) {
    if (biB.has(x)) inter += 1;
  }
  return inter / Math.min(biA.size, biB.size);
}

// --- Unified `bond` Graph (`R0-R3`, `person -> person | place | item`, Doc 32 §3.1) ---

export function setBondEdge(
  draft: Draft,
  fromActorId: EntityId,
  toTargetId: EntityId,
  meta: BondEdgeMeta
): void {
  demand(isValidEntityId(fromActorId) && isValidEntityId(toTargetId), 'invalid-bond-endpoints');
  demand(fromActorId !== toTargetId, 'self-bond-disallowed');
  draft.unlink('bond', fromActorId, toTargetId);
  draft.link('bond', fromActorId, toTargetId, {
    ...copy(meta),
  } as unknown as Record<string, unknown>);

  // Mirror R1/R2/R3 person<->person into legacy `bonded` / `acquainted` AND evolve living appellation ledger
  if (meta.targetKind === 'person') {
    if (bondTierRank(meta.tier) >= 1) {
      if (draft.links('acquainted', fromActorId, toTargetId).length === 0) {
        draft.link('acquainted', fromActorId, toTargetId);
      }
    }
    if (bondTierRank(meta.tier) >= 2) {
      if (draft.links('bonded', fromActorId, toTargetId).length === 0) {
        draft.link('bonded', fromActorId, toTargetId);
      }
    }
    syncLivingAppellation(draft, fromActorId, toTargetId, {
      tier: meta.tier,
      eventBasis: meta.note ?? 'bond_update',
    });
  }
}

function readSingleRelation(
  t: Tables | Draft,
  kind: 'bond' | 'bonded' | 'acquainted',
  from: EntityId,
  to: EntityId
): RelationEdge | null {
  const k = edge(kind, from, to);
  return t instanceof Draft ? t.read<RelationEdge>(k) : t.getRecord<RelationEdge>(k);
}

export function getBondEdge(
  tablesOrDraft: Tables | Draft,
  fromActorId: EntityId,
  toTargetId: EntityId
): BondEdgeMeta | null {
  const found = readSingleRelation(tablesOrDraft, 'bond', fromActorId, toTargetId);
  if (found?.meta && typeof found.meta.tier === 'string') {
    return copy(found.meta as unknown as BondEdgeMeta);
  }
  // Fallback compatibility with legacy `bonded` / `acquainted` links
  const legacyBonded =
    readSingleRelation(tablesOrDraft, 'bonded', fromActorId, toTargetId) !== null ||
    readSingleRelation(tablesOrDraft, 'bonded', toTargetId, fromActorId) !== null;
  if (legacyBonded) {
    return { tier: 'R2', targetKind: 'person', weight: 65 };
  }
  const legacyAcq =
    readSingleRelation(tablesOrDraft, 'acquainted', fromActorId, toTargetId) !== null ||
    readSingleRelation(tablesOrDraft, 'acquainted', toTargetId, fromActorId) !== null;
  if (legacyAcq) {
    return { tier: 'R1', targetKind: 'person', weight: 30 };
  }
  return null;
}

export function getBondTier(
  tablesOrDraft: Tables | Draft,
  fromActorId: EntityId,
  toTargetId: EntityId
): BondTier {
  return getBondEdge(tablesOrDraft, fromActorId, toTargetId)?.tier ?? 'R0';
}

export function listBondsForActor(
  tablesOrDraft: Tables | Draft,
  actorId: EntityId
): Array<{ to: EntityId; meta: BondEdgeMeta }> {
  const edges =
    tablesOrDraft instanceof Draft
      ? tablesOrDraft.links('bond', actorId, null)
      : tablesOrDraft.listGroup<RelationEdge>(range('bond', actorId, null));
  return edges
    .filter((e) => e.from === actorId && e.meta && typeof e.meta.tier === 'string')
    .map((e) => ({
      to: e.to,
      meta: copy(e.meta as unknown as BondEdgeMeta),
    }));
}

/**
 * Natural bond progression via lived co-experience (collaborative assist, keeping a promise, repeated shop visits):
 * R0 -> R1 (first shared task/visit) -> R2 (trusted regular / friend) -> R3 (shared stronghold / emergent circle).
 */
export function upgradeBondBySharedExperience(
  draft: Draft,
  fromActorId: EntityId,
  toTargetId: EntityId,
  targetKind: BondTargetKind,
  deltaWeight = 22,
  note?: string
): BondEdgeMeta {
  const explicitBond = readSingleRelation(draft, 'bond', fromActorId, toTargetId);
  const prev: BondEdgeMeta =
    explicitBond?.meta && typeof explicitBond.meta.tier === 'string'
      ? copy(explicitBond.meta as unknown as BondEdgeMeta)
      : {
          tier: 'R0' as BondTier,
          targetKind,
          weight: 0,
          sharedCompletions: 0,
        };
  const nextWeight = Math.min(100, prev.weight + deltaWeight);
  const nextCompletions = (prev.sharedCompletions ?? 0) + 1;
  const nextTier: BondTier =
    nextWeight >= 80 || nextCompletions >= 4
      ? 'R3'
      : nextWeight >= 48
        ? 'R2'
        : nextWeight >= 14
          ? 'R1'
          : 'R0';

  const updated: BondEdgeMeta = {
    ...prev,
    tier: bondTierRank(nextTier) > bondTierRank(prev.tier) ? nextTier : prev.tier,
    weight: nextWeight,
    sharedCompletions: nextCompletions,
    ...(note ? { note } : {}),
  };
  setBondEdge(draft, fromActorId, toTargetId, updated);
  return updated;
}

/**
 * T4 Rule (Doc 32 §3.1):
 * Normally a `person -> item` bond with `cherishedLock: true` is locked against selling/dismantling.
 * It unlocks ONLY when the actor faces a hard scarcity deadlock (`money < neededCost` and `timeSlack <= 25`)
 * in service of ANOTHER `bond` edge of strictly higher weight!
 */
export function canUnlockCherishedSacrifice(
  tablesOrDraft: Tables | Draft,
  actorId: EntityId,
  itemId: EntityId,
  context: {
    forBondTargetId?: EntityId;
    requiredMoneyCost?: number;
    scarcities: ScarcityVector;
  }
): { allowed: boolean; reason: string } {
  const itemBond = getBondEdge(tablesOrDraft, actorId, itemId);
  if (!itemBond || !itemBond.cherishedLock) {
    return { allowed: true, reason: 'not_cherished_locked' };
  }
  if (!context.forBondTargetId) {
    return { allowed: false, reason: 'cherished_item_locked_without_higher_bond_purpose' };
  }
  const targetBond = getBondEdge(tablesOrDraft, actorId, context.forBondTargetId);
  if (!targetBond || targetBond.weight <= itemBond.weight) {
    return { allowed: false, reason: 'target_bond_not_heavier_than_cherished_item' };
  }
  const needed = context.requiredMoneyCost ?? 30;
  const hardMoneyDeadlock =
    context.scarcities.money < needed && context.scarcities.timeSlack <= 25;
  if (!hardMoneyDeadlock) {
    return { allowed: false, reason: 'no_hard_scarcity_deadlock_requiring_sacrifice' };
  }
  return {
    allowed: true,
    reason: `unlocked_for_higher_bond:${context.forBondTargetId}(${targetBond.weight}>${itemBond.weight})`,
  };
}

/**
 * T4 Gift Delivery Settlement (Doc 32 §3.1):
 * Transfers `giftItemId` from `giverId` to `recipientId`.
 * If `pairedTargetItemId` (e.g. the recipient's treasured item this accessory was meant to pair with)
 * is no longer owned/held by `recipientId` or was retired/traded away, settles NOT as an error,
 * but as a high-salience (`salience: 3`) mutual impact `intent_landed_premise_changed`!
 */
export function settleGiftDeliveryWithPremiseCheck(
  draft: Draft,
  params: {
    giverId: EntityId;
    recipientId: EntityId;
    giftItemId: EntityId;
    placeId: EntityId;
    pairedTargetItemId?: EntityId;
    at?: Tick;
  }
): ActionOutcome<{
  premiseIntact: boolean;
  topic: 'gift_received' | 'intent_landed_premise_changed';
}> {
  const gift = draft.entity(params.giftItemId);
  if (!gift || gift.lifecycle !== 'active') {
    return blocked('missing-gift-item', `Gift ${params.giftItemId} not active`);
  }

  // Transfer ownership & physical possession cleanly
  draft.unlink('held', params.giftItemId, null);
  draft.unlink('on', params.giftItemId, null);
  draft.unlink('inside', params.giftItemId, null);
  draft.unlink('at', params.giftItemId, null);
  draft.unlink('owner', params.giftItemId, null);
  draft.link('held', params.giftItemId, params.recipientId);
  draft.link('owner', params.giftItemId, params.recipientId);

  let premiseIntact = true;
  if (params.pairedTargetItemId) {
    const pairedEnt = draft.entity(params.pairedTargetItemId);
    const stillOwned =
      draft.links('owner', params.pairedTargetItemId, params.recipientId).length > 0 ||
      draft.links('held', params.pairedTargetItemId, params.recipientId).length > 0;
    if (!pairedEnt || pairedEnt.lifecycle !== 'active' || !stillOwned) {
      premiseIntact = false;
    }
  }

  const topic = premiseIntact ? 'gift_received' : 'intent_landed_premise_changed';
  const salience = premiseIntact ? 2 : 3;

  // Mutual bond deepens regardless — in fact O. Henry premise mismatch deepens mutual bond weight even more!
  upgradeBondBySharedExperience(
    draft,
    params.giverId,
    params.recipientId,
    'person',
    premiseIntact ? 18 : 28,
    topic
  );
  upgradeBondBySharedExperience(
    draft,
    params.recipientId,
    params.giverId,
    'person',
    premiseIntact ? 18 : 28,
    topic
  );

  for (const who of [params.giverId, params.recipientId]) {
    draft.notice({
      who,
      placeId: params.placeId,
      mode: 'seen',
      topic,
      subject: params.giftItemId,
      detail: {
        giverId: params.giverId,
        recipientId: params.recipientId,
        giftLabel: gift.label,
        pairedTargetItemId: params.pairedTargetItemId ?? null,
        premiseIntact,
      },
      salience,
    });
  }

  return ok(premiseIntact ? 'gift-delivered' : 'gift-landed-premise-changed', {
    premiseIntact,
    topic,
  });
}

void readEntities;
