import type {
  AmbientField,
  CalendarTime,
  CalendarWaveRecord,
  CapabilityName,
  EntityId,
  PrecisionLevel,
  ScalarValue,
  Season,
  Tick,
  WeatherCondition,
  WorldBiomeSeedId,
} from '../types.ts';
import { copy, demand, Draft, hash, Tables } from '../kernel/index.ts';
import {
  DAYS_PER_SEASON,
  getAmbientField,
  getCalendarAt,
  setWeather,
  TICKS_PER_DAY,
} from '../registry/index.ts';

export const SOIL_MARKOV_STATE_KEY = 'living:soil:markov';
export const SOIL_ACTIVE_WAVE_KEY = 'living:soil:wave';
export const SOIL_BIOME_SEED_KEY = 'meta:biomeSeedId';

export const DEFAULT_WORLD_BIOME_SEED_ID: WorldBiomeSeedId = 'coast_town';

export interface WorldBiomeAnchorPlaceSpec {
  id: EntityId;
  label: string;
  kind: string;
  caps: CapabilityName[];
  precision?: PrecisionLevel;
  traits: Record<string, ScalarValue>;
  crowdDensity: number;
  travelFromRoomTicks: number;
  bondNote: string;
  bondWeight: number;
}

export interface WorldBiomeFrontierSpec {
  id: EntityId;
  anchorPlaceId: EntityId;
  label: string;
  terrainHint: string;
  candidateDesc: string;
  travelTicks: number;
  placeKind: string;
  placeLabel: string;
  placeTraits: Record<string, ScalarValue>;
  discoveryThreshold: number;
}

export interface SeasonalWaveTemplate {
  slug: string;
  title: string;
  venueTags: string[];
  prepNote: string;
  peakNote: string;
  aftermathNote: string;
}

export interface WorldBiomeSeedSpec {
  id: WorldBiomeSeedId;
  label: string;
  subtitle: string;
  frontispieceNote: string;
  settingOntology: 'modern_coastal_university_town';
  climateChainId: 'coastal_breeze' | 'plum_rain_humid' | 'early_frost_long_snow';
  defaultStartSeason: Season;
  baseTempBySeason: Record<Season, number>;
  anchorPlaces: readonly WorldBiomeAnchorPlaceSpec[];
  anchorLinks: ReadonlyArray<{ from: EntityId; to: EntityId; travelTicks: number }>;
  frontierSeeds: readonly WorldBiomeFrontierSpec[];
  seasonalWaves: Record<Season, readonly [SeasonalWaveTemplate, SeasonalWaveTemplate]>;
}

export interface BuiltinNearPlaceSpec {
  id: EntityId;
  legacyIds: readonly string[];
  label: string;
  kind: string;
  caps: CapabilityName[];
  precision: PrecisionLevel;
  traits: Record<string, ScalarValue>;
  crowdDensity: number;
  travelFromRoomTicks: number;
  travelFromPrimaryAnchorTicks: number;
}

export const BUILTIN_PLACE_ID_ALIASES: Readonly<Record<string, EntityId>> = {
  room: 'room',
  'lca.place.room': 'room',
  coast: 'coast',
  'lca.place.coast': 'coast',
  swing: 'swing',
  'lca.place.swing': 'swing',
  rooftop: 'rooftop',
  'lca.place.rooftop': 'rooftop',
  library: 'library',
  'lca.place.library': 'library',
  bookstore: 'bookstore',
  'lca.place.bookstore': 'bookstore',
};

export function normalizeBuiltinPlaceId(rawPlaceId: string): EntityId {
  const trimmed = rawPlaceId.trim();
  if (!trimmed) return 'room';
  const direct =
    BUILTIN_PLACE_ID_ALIASES[trimmed] ?? BUILTIN_PLACE_ID_ALIASES[trimmed.toLowerCase()];
  if (direct) return direct;
  if (trimmed.toLowerCase().startsWith('lca.place.')) {
    const tail = trimmed
      .slice('lca.place.'.length)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_');
    return tail || 'room';
  }
  return trimmed;
}

export const BUILTIN_NEAR_PLACE_SPECS: Readonly<Record<string, BuiltinNearPlaceSpec>> = {
  coast: {
    id: 'coast',
    legacyIds: ['coast', 'lca.place.coast'],
    label: '海堤',
    kind: 'coastal_seawall',
    caps: ['place', 'anchor', 'surface'],
    precision: 'P1',
    traits: { outdoor: true, water: true, coastal: true },
    crowdDensity: 3,
    travelFromRoomTicks: 8,
    travelFromPrimaryAnchorTicks: 6,
  },
  swing: {
    id: 'swing',
    legacyIds: ['swing', 'lca.place.swing'],
    label: '河湾秋千',
    kind: 'river_swing',
    caps: ['place', 'anchor', 'surface'],
    precision: 'P1',
    traits: { outdoor: true, water: true, river: true },
    crowdDensity: 3,
    travelFromRoomTicks: 10,
    travelFromPrimaryAnchorTicks: 6,
  },
  rooftop: {
    id: 'rooftop',
    legacyIds: ['rooftop', 'lca.place.rooftop'],
    label: '天台',
    kind: 'campus_rooftop',
    caps: ['place', 'anchor', 'surface'],
    precision: 'P1',
    traits: { outdoor: true, elevated: true, campus: true },
    crowdDensity: 2,
    travelFromRoomTicks: 4,
    travelFromPrimaryAnchorTicks: 7,
  },
  library: {
    id: 'library',
    legacyIds: ['library', 'lca.place.library'],
    label: '图书馆',
    kind: 'campus_library',
    caps: ['place', 'anchor', 'surface', 'shelter', 'station'],
    precision: 'P1',
    traits: { outdoor: false, indoor: true, campus: true, quiet_study: true },
    crowdDensity: 4,
    travelFromRoomTicks: 7,
    travelFromPrimaryAnchorTicks: 8,
  },
  bookstore: {
    id: 'bookstore',
    legacyIds: ['bookstore', 'lca.place.bookstore'],
    label: '街角书店',
    kind: 'corner_bookstore',
    caps: ['place', 'anchor', 'surface', 'shelter', 'market', 'station'],
    precision: 'P1',
    traits: { outdoor: false, indoor: true, street: true, books: true },
    crowdDensity: 3,
    travelFromRoomTicks: 8,
    travelFromPrimaryAnchorTicks: 6,
  },
};

const COAST_TOWN_WAVES: Record<Season, readonly [SeasonalWaveTemplate, SeasonalWaveTemplate]> = {
  spring: [
    {
      slug: 'old_lane_book_craft_swap',
      title: '旧街巷换书与手作小集',
      venueTags: ['street', 'market', 'station'],
      prepNote: '旧街几家铺子陆续往檐下搬木架、清点旧书与手作摊位号牌',
      peakNote: '巷口支起了几张临时旧木桌，顺路淘旧书和借工具的人比平时密了不少',
      aftermathNote: '小集收摊次日，街巷恢复清静，只剩檐下还没撤完的空木箱与粉笔标价擦痕',
    },
    {
      slug: 'campus_club_outdoor_week',
      title: '大学城社团露天采风与试拍日',
      venueTags: ['coastal', 'river', 'outdoor'],
      prepNote: '大学城几个社团赶在周末前清点录音笔、测绘板和手缝道具',
      peakNote: '海堤与河湾陆续有人带着设备试音、测桥或趁光线抢拍外景',
      aftermathNote: '采风日过后，石阶边安静下来，晒干的防潮布还搭在栏杆一角',
    },
  ],
  summer: [
    {
      slug: 'plum_rain_damp_clearance',
      title: '入夏防潮晒书与清仓日',
      venueTags: ['station', 'market', 'indoor'],
      prepNote: '趁闷热锋面来临前，街角铺面忙着垫高底排纸箱、备防雨油布',
      peakNote: '潮气最重的一天，店里店外都在腾挪怕受潮的旧纸品和木器',
      aftermathNote: '雨后放晴，铺子门口摆出几摞微潮的旧册子慢慢通风阴干',
    },
    {
      slug: 'seawall_evening_breeze_stall',
      title: '海堤傍晚纳凉旧物夜摊',
      venueTags: ['coastal', 'street'],
      prepNote: '傍晚起风前有人往海堤石阶搬保温桶和便携小灯',
      peakNote: '海堤晚风里散落着三两个纳凉歇脚与顺手修车换物的小摊',
      aftermathNote: '次日清早海堤空旷安静，石缝边只留着昨晚压防风布的小鹅卵石',
    },
  ],
  autumn: [
    {
      slug: 'river_bridge_sketch_review',
      title: '秋日河湾测绘与写生交图周',
      venueTags: ['river', 'trail', 'station'],
      prepNote: '临近课程交图与换季盘点，背画筒和测距仪路过河湾的人行色匆匆',
      peakNote: '河湾与旧街铺子成了临时拼桌核对草图、借尺子和歇脚的交汇点',
      aftermathNote: '交图截止次日，大家都松了一口气，茶摊和店里只剩慢悠悠闲聊的人',
    },
    {
      slug: 'autumn_harbor_maintenance',
      title: '秋分防波堤与渡船检修日',
      venueTags: ['coastal', 'water'],
      prepNote: '海堤边提前堆起了桐油桶、麻绳和待换的木楔',
      peakNote: '趁秋高气爽，海堤与码头几拨人搭手紧缆绳、刷防潮漆',
      aftermathNote: '检修完的次日清晨，海风里还带一点淡淡的新刷木油味',
    },
  ],
  winter: [
    {
      slug: 'winter_frost_wrap_day',
      title: '初冬河岸苗木防霜包扎日',
      venueTags: ['river', 'flora', 'coastal'],
      prepNote: '降温前花圃和街坊开始归拢草帘、麻绳与旧保温壶',
      peakNote: '寒风起时，路过河岸与海堤的人顺手帮忙按住被风吹翻的防霜草帘',
      aftermathNote: '霜降次日阳光清冷，裹好草帘的树干安安静静立在岸边',
    },
    {
      slug: 'term_end_old_shop_clearing',
      title: '期末前旧街寄存与清点周',
      venueTags: ['street', 'station', 'indoor'],
      prepNote: '期末临近，学生和店主忙着打包旧教材、归还借了一学期的物件',
      peakNote: '旧街铺面里寄存纸箱与还东西的人络绎不绝，柜台边腾不出空手',
      aftermathNote: '清点忙完后的第二天，铺子里格外清静，热茶壶一直温在炉边',
    },
  ],
};

const CANAL_RAIN_WAVES: Record<Season, readonly [SeasonalWaveTemplate, SeasonalWaveTemplate]> = {
  spring: [
    {
      slug: 'canal_arcade_umbrella_swap',
      title: '水巷骑楼修伞与旧书互换日',
      venueTags: ['river', 'bridge', 'street', 'market'],
      prepNote: '春雨欲来前，石桥两侧檐廊陆续支起晒架与修伞木箱',
      peakNote: '细雨绵密时骑楼下聚起避雨淘书和借干毛巾的学园街坊',
      aftermathNote: '雨歇后青石桥面映着天光，檐下挂着一排晾干的竹骨油布伞',
    },
    {
      slug: 'canal_bend_botany_sample_day',
      title: '水巷河湾苔藓与水文采风周',
      venueTags: ['water', 'river', 'outdoor'],
      prepNote: '院系实验课前，几个学生背着采样瓶在石桥埠头核对水位尺',
      peakNote: '缓流河湾石阶旁陆续有人蹲着记水色、测流速或画桥拱速写',
      aftermathNote: '采风收队后埠头重归安静，石缝边留着粉笔记下的水位标线',
    },
  ],
  summer: [
    {
      slug: 'plum_rain_book_airing',
      title: '梅雨出梅晒书与清渠日',
      venueTags: ['river', 'indoor', 'station', 'market'],
      prepNote: '连绵梅雨间隙，水巷各处忙着疏通石桥落水口、垫高书箱',
      peakNote: '难得放晴的午后，桥头与廊下摆开通风晾晒的旧讲义与木画板',
      aftermathNote: '傍晚微风拂过水面，收进屋里的书页还带着日晒后的干爽草木气',
    },
    {
      slug: 'stone_bridge_lantern_breeze',
      title: '石桥夏夜乘凉茶摊周',
      venueTags: ['bridge', 'river', 'street'],
      prepNote: '入夜前埠头搬出了竹躺椅、蒲扇和冰镇麦茶桶',
      peakNote: '水巷晚风穿过桥洞，乘凉闲聊与顺路借打气筒的学生三三两两',
      aftermathNote: '清晨石桥微湿清凉，埠头石阶干干净净只剩茶桶压过的浅印',
    },
  ],
  autumn: [
    {
      slug: 'canal_arch_survey_week',
      title: '秋日古石桥测绘与写生交图周',
      venueTags: ['bridge', 'river', 'station'],
      prepNote: '秋水澄澈，建筑与美术社团带着测距仪和速写夹在桥头碰头',
      peakNote: '石桥栏杆旁排开核对拱券尺寸与借钢卷尺的同学',
      aftermathNote: '交图后的午后，河湾水声平缓，廊下只剩慢悠悠喝热茶的人',
    },
    {
      slug: 'osmanthus_canal_dredge_day',
      title: '秋分水巷清淤与木船检修日',
      venueTags: ['water', 'river'],
      prepNote: '埠头石阶旁备好了竹篙、桐油与替换的缆桩麻绳',
      peakNote: '街坊与兼职学生搭手清理回水弯落叶、给渡口木板补刷防潮油',
      aftermathNote: '次日水面清亮见底，空气里混着淡淡桂花与新刷桐油香',
    },
  ],
  winter: [
    {
      slug: 'winter_rain_stove_tea_week',
      title: '冬雨骑楼暖茶与期末温书周',
      venueTags: ['indoor', 'station', 'bridge'],
      prepNote: '湿冷冬雨前，连廊与茶铺提前备好炭盆、烘鞋架与姜茶壶',
      peakNote: '避雨温书的学生在廊下拼桌对笔记，顺手帮店主看顾炉火',
      aftermathNote: '考完放晴的清晨，石桥薄雾散开，檐下挂着烘干的帆布包',
    },
    {
      slug: 'year_end_canal_parcel_hold',
      title: '岁末水巷旧书寄存与归还日',
      venueTags: ['street', 'market', 'indoor'],
      prepNote: '寒假将近，巷口铺面贴出免费暂存重书箱与归还借伞的便条',
      peakNote: '桥头往来打包旧书与还伞道谢的人络绎不绝',
      aftermathNote: '寄存妥当后水巷格外静谧，慢流映着灰瓦白墙的倒影',
    },
  ],
};

const PINE_SNOW_WAVES: Record<Season, readonly [SeasonalWaveTemplate, SeasonalWaveTemplate]> = {
  spring: [
    {
      slug: 'snowmelt_pine_trail_sweep',
      title: '春融松林坡道清扫与换书集',
      venueTags: ['trail', 'pine_forest', 'station'],
      prepNote: '残雪初融，坡道旁归拢起扫帚、防滑砂袋与待换的旧课本',
      peakNote: '松林晴光下大家顺手清开松针球果，在书廊台阶前摆开换书小摊',
      aftermathNote: '清扫后的石板坡道干爽利落，松影里飘着新晒纸页的气息',
    },
    {
      slug: 'mountain_greenhouse_seedling_day',
      title: '山麓春分育苗与气象校表日',
      venueTags: ['outdoor', 'trail', 'flora'],
      prepNote: '气温回升前，学园社团忙着检修百叶箱与移栽耐寒宿根苗',
      peakNote: '松林坡道与暖房外陆续有人搬花盆、记风速或借园艺铲',
      aftermathNote: '次日清早泥土微润，坡道木牌旁整整齐齐排开新栽的幼苗',
    },
  ],
  summer: [
    {
      slug: 'pine_shade_reading_camp',
      title: '盛夏松荫避暑读书与修琴周',
      venueTags: ['pine_forest', 'station', 'indoor'],
      prepNote: '山下暑热渐起，山麓书廊推开高窗通风、搬出松木长凳',
      peakNote: '凉爽松风穿过坡道，檐下聚着看书、调乐器与借工具的师生',
      aftermathNote: '傍晚山风清凉，木长凳上留着一两本夹着松针书签的旧杂志',
    },
    {
      slug: 'foothill_ridge_stargaze_night',
      title: '山麓夏夜露台观星与测风夜',
      venueTags: ['outdoor', 'trail'],
      prepNote: '入夜前几个社团往坡顶搬三脚架、保温壶和防露布',
      peakNote: '晴朗山夜里大家轮流校对星图、借手电筒与分享热可可',
      aftermathNote: '清晨松林挂着薄露，坡道石阶旁还留着昨晚记风向的粉笔箭头',
    },
  ],
  autumn: [
    {
      slug: 'early_frost_firewood_and_wrap',
      title: '早秋山麓防霜包扎与备柴日',
      venueTags: ['pine_forest', 'trail', 'warm_hearth', 'station'],
      prepNote: '第一场早霜前，书廊后檐开始码放干松柴、检修暖炉烟道',
      peakNote: '山风转冷时路过坡道的人搭手替苗木裹草帘、往书廊搬木柴',
      aftermathNote: '霜后晴空高远，书廊烟囱升起第一缕淡淡松木暖烟',
    },
    {
      slug: 'pine_cone_sketch_submission',
      title: '深秋松林写生与标本整理周',
      venueTags: ['trail', 'station', 'indoor'],
      prepNote: '落针铺满坡道，背画板与标本夹的学生来回采集球果与落叶',
      peakNote: '暖炉书廊长桌上排满烘干的植物标本、速写本和借用的裁纸刀',
      aftermathNote: '交完作业的午后，书廊窗台边整齐摆着一排松果小标本',
    },
  ],
  winter: [
    {
      slug: 'long_snow_slope_clearing',
      title: '长冬松林铲雪开道与热饮互助日',
      venueTags: ['pine_forest', 'trail', 'outdoor'],
      prepNote: '大雪预报前，坡道口立起木雪铲、防滑麻垫与路标竹竿',
      peakNote: '新雪初停，早起的学生与店员分段铲开松林石阶、互相递热姜茶',
      aftermathNote: '踩实的雪道两侧堆着干净雪墙，松枝积雪在冷日下亮得刺眼',
    },
    {
      slug: 'hearth_gallery_finals_vigil',
      title: '冬夜暖炉书廊期末温书周',
      venueTags: ['warm_hearth', 'indoor', 'station'],
      prepNote: '期末周开启，暖炉书廊添足炭火、在门廊备好拍雪刷与烘手套架',
      peakNote: '窗外飘雪无声，书廊暖灯下坐满安静看书、低声借笔记与温茶的人',
      aftermathNote: '考完放假前夕，炉火微温，留言板上贴满归还借书与道别的便笺',
    },
  ],
};

export const WORLD_BIOME_SEEDS: Readonly<Record<WorldBiomeSeedId, WorldBiomeSeedSpec>> = {
  coast_town: {
    id: 'coast_town',
    label: '滨海河湾大学城',
    subtitle: '默认故乡 A · 房间、海堤与河湾秋千',
    frontispieceNote: '海风微咸、潮声往复的沿海大学城。从窗边书桌推门便是海堤石阶与河湾秋千。',
    settingOntology: 'modern_coastal_university_town',
    climateChainId: 'coastal_breeze',
    defaultStartSeason: 'spring',
    baseTempBySeason: { spring: 17, summer: 28, autumn: 19, winter: 4 },
    anchorPlaces: [
      {
        id: 'coast',
        label: '海堤',
        kind: 'coastal_seawall',
        caps: ['place', 'anchor', 'surface'],
        precision: 'P2',
        traits: { outdoor: true, water: true, coastal: true },
        crowdDensity: 4,
        travelFromRoomTicks: 8,
        bondNote: '常去散步的海堤',
        bondWeight: 32,
      },
      {
        id: 'swing',
        label: '河湾秋千',
        kind: 'river_swing',
        caps: ['place', 'anchor', 'surface'],
        precision: 'P2',
        traits: { outdoor: true, water: true, river: true },
        crowdDensity: 3,
        travelFromRoomTicks: 10,
        bondNote: '河湾秋千',
        bondWeight: 28,
      },
    ],
    anchorLinks: [{ from: 'coast', to: 'swing', travelTicks: 6 }],
    frontierSeeds: [
      {
        id: 'frontier_north_seawall',
        anchorPlaceId: 'coast',
        label: '北延海堤石阶',
        terrainHint: 'coastal_seawall_north',
        candidateDesc: '海堤北段旧石砌灯塔',
        travelTicks: 7,
        placeKind: 'coastal_promontory',
        placeLabel: '北海堤灯塔岬角',
        placeTraits: { outdoor: true, water: true, coastal: true },
        discoveryThreshold: 3,
      },
      {
        id: 'frontier_old_lane',
        anchorPlaceId: 'coast',
        label: '海堤旁旧街巷口',
        terrainHint: 'coastal_old_lane',
        candidateDesc: '街角旧书店',
        travelTicks: 6,
        placeKind: 'old_street',
        placeLabel: '大学城旧街巷',
        placeTraits: { outdoor: true, street: true, market_corridor: true },
        discoveryThreshold: 3,
      },
      {
        id: 'frontier_upstream_path',
        anchorPlaceId: 'swing',
        label: '河湾上游林荫小径',
        terrainHint: 'river_upstream_trail',
        candidateDesc: '河湾上游海岸小径',
        travelTicks: 5,
        placeKind: 'river_trail',
        placeLabel: '河湾上游林荫道',
        placeTraits: { outdoor: true, water: true, trail: true },
        discoveryThreshold: 3,
      },
    ],
    seasonalWaves: COAST_TOWN_WAVES,
  },
  canal_rain_town: {
    id: 'canal_rain_town',
    label: '水巷梅雨学园镇',
    subtitle: '新册风土 · 房间、多雨石桥与缓流河湾',
    frontispieceNote: '青石拱桥、骑楼檐廊与绵长梅雨的水乡大学镇。雨落河湾时，廊下常有避雨晒书的人。',
    settingOntology: 'modern_coastal_university_town',
    climateChainId: 'plum_rain_humid',
    defaultStartSeason: 'spring',
    baseTempBySeason: { spring: 18, summer: 27, autumn: 18, winter: 6 },
    anchorPlaces: [
      {
        id: 'stone_bridge',
        label: '多雨石桥',
        kind: 'canal_stone_bridge',
        caps: ['place', 'anchor', 'surface', 'connector'],
        precision: 'P1',
        traits: { outdoor: true, water: true, river: true, bridge: true, railingHeightCm: 102 },
        crowdDensity: 4,
        travelFromRoomTicks: 7,
        bondNote: '常路过的多雨石桥',
        bondWeight: 32,
      },
      {
        id: 'canal_bend',
        label: '缓流河湾',
        kind: 'canal_slow_bend',
        caps: ['place', 'anchor', 'surface'],
        precision: 'P1',
        traits: { outdoor: true, water: true, river: true },
        crowdDensity: 3,
        travelFromRoomTicks: 9,
        bondNote: '水巷缓流河湾',
        bondWeight: 28,
      },
    ],
    anchorLinks: [{ from: 'stone_bridge', to: 'canal_bend', travelTicks: 5 }],
    frontierSeeds: [
      {
        id: 'frontier_canal_arcade',
        anchorPlaceId: 'stone_bridge',
        label: '石桥东侧骑楼水巷',
        terrainHint: 'canal_covered_arcade',
        candidateDesc: '街角旧书店',
        travelTicks: 6,
        placeKind: 'canal_arcade_street',
        placeLabel: '水巷骑楼旧街',
        placeTraits: { outdoor: true, street: true, market_corridor: true, river: true },
        discoveryThreshold: 3,
      },
      {
        id: 'frontier_ferry_steps',
        anchorPlaceId: 'canal_bend',
        label: '河湾青石埠头阶',
        terrainHint: 'canal_ferry_steps',
        candidateDesc: '临水石阶木长椅',
        travelTicks: 6,
        placeKind: 'canal_landing',
        placeLabel: '青石水埠渡口',
        placeTraits: { outdoor: true, water: true, river: true },
        discoveryThreshold: 3,
      },
      {
        id: 'frontier_campus_covered_walk',
        anchorPlaceId: 'stone_bridge',
        label: '通往校舍的避雨连廊',
        terrainHint: 'campus_rain_corridor',
        candidateDesc: '旧街角画材铺',
        travelTicks: 5,
        placeKind: 'covered_walkway',
        placeLabel: '学园风雨连廊',
        placeTraits: { outdoor: false, indoor: true, shelter: true, station: true },
        discoveryThreshold: 3,
      },
    ],
    seasonalWaves: CANAL_RAIN_WAVES,
  },
  pine_snow_campus: {
    id: 'pine_snow_campus',
    label: '山麓松林冬雪学园',
    subtitle: '新册风土 · 房间、松林坡道与暖炉书廊',
    frontispieceNote: '秋霜早落、冬雪绵长的山麓大学城。穿过覆雪的松林坡道，便能推开暖炉书廊的木门。',
    settingOntology: 'modern_coastal_university_town',
    climateChainId: 'early_frost_long_snow',
    defaultStartSeason: 'winter',
    baseTempBySeason: { spring: 12, summer: 23, autumn: 10, winter: -3 },
    anchorPlaces: [
      {
        id: 'pine_slope',
        label: '松林坡道',
        kind: 'pine_campus_slope',
        caps: ['place', 'anchor', 'surface', 'trail'],
        precision: 'P1',
        traits: { outdoor: true, trail: true, pine_forest: true },
        crowdDensity: 3,
        travelFromRoomTicks: 7,
        bondNote: '通往校舍的松林坡道',
        bondWeight: 30,
      },
      {
        id: 'hearth_gallery',
        label: '暖炉书廊',
        kind: 'warm_book_gallery',
        caps: ['place', 'anchor', 'surface', 'shelter', 'station'],
        precision: 'P1',
        traits: { outdoor: false, indoor: true, warm_hearth: true, station: true },
        crowdDensity: 4,
        travelFromRoomTicks: 8,
        bondNote: '常去温书的暖炉书廊',
        bondWeight: 34,
      },
    ],
    anchorLinks: [{ from: 'pine_slope', to: 'hearth_gallery', travelTicks: 5 }],
    frontierSeeds: [
      {
        id: 'frontier_observatory_ridge',
        anchorPlaceId: 'pine_slope',
        label: '后山松林测风台小径',
        terrainHint: 'mountain_pine_ridge',
        candidateDesc: '防波堤遮阳木长椅',
        travelTicks: 7,
        placeKind: 'pine_lookout',
        placeLabel: '山麓测风望台',
        placeTraits: { outdoor: true, trail: true, pine_forest: true },
        discoveryThreshold: 3,
      },
      {
        id: 'frontier_clock_arcade',
        anchorPlaceId: 'hearth_gallery',
        label: '书廊外侧钟楼石阶',
        terrainHint: 'campus_clock_steps',
        candidateDesc: '街角旧书店',
        travelTicks: 6,
        placeKind: 'campus_slope_lane',
        placeLabel: '钟楼坡下旧书巷',
        placeTraits: { outdoor: true, street: true, market_corridor: true },
        discoveryThreshold: 3,
      },
      {
        id: 'frontier_greenhouse_eaves',
        anchorPlaceId: 'pine_slope',
        label: '植物园玻璃暖房侧门',
        terrainHint: 'winter_greenhouse_corner',
        candidateDesc: '防霜护树草帘',
        travelTicks: 5,
        placeKind: 'campus_greenhouse',
        placeLabel: '学园越冬玻璃暖房',
        placeTraits: { outdoor: false, indoor: true, flora: true, warm_hearth: true },
        discoveryThreshold: 3,
      },
    ],
    seasonalWaves: PINE_SNOW_WAVES,
  },
};

export function isWorldBiomeSeedId(value: unknown): value is WorldBiomeSeedId {
  return (
    value === 'coast_town' ||
    value === 'canal_rain_town' ||
    value === 'pine_snow_campus'
  );
}

export function getWorldBiomeSeed(seedId?: WorldBiomeSeedId | string | null): WorldBiomeSeedSpec {
  if (isWorldBiomeSeedId(seedId)) {
    return WORLD_BIOME_SEEDS[seedId];
  }
  return WORLD_BIOME_SEEDS[DEFAULT_WORLD_BIOME_SEED_ID];
}

export function listWorldBiomeSeeds(): readonly WorldBiomeSeedSpec[] {
  return [
    WORLD_BIOME_SEEDS.coast_town,
    WORLD_BIOME_SEEDS.canal_rain_town,
    WORLD_BIOME_SEEDS.pine_snow_campus,
  ];
}

export interface BlindMarkovWeatherState {
  epochIndex: number;
  weather: WeatherCondition;
  temperatureC: number;
  humidity: number;
  windLevel: number;
  sinceAt: Tick;
  nextTransitionAt: Tick;
  frontTag: 'clear_spell' | 'sea_breeze' | 'plum_rain_front' | 'afternoon_squall' | 'cold_snap';
  biomeSeedId?: WorldBiomeSeedId;
}

const FORBIDDEN_WISH_KEYS = [
  'protagonistId',
  'taoziPlace',
  'actorLocations',
  'userWish',
  'writerDesire',
  'targetActorId',
] as const;

/**
 * Hard F34 / Doc 32 §3.4 invariant:
 * Blind climate & calendar waves NEVER read any actor's position, state, or writer wish.
 */
export function assertBlindSoilInputs(input: Record<string, unknown>): void {
  for (const forbidden of FORBIDDEN_WISH_KEYS) {
    demand(!Object.hasOwn(input, forbidden), `blind-soil-violation:${forbidden}`);
  }
}

function seededUnitFloat(parts: readonly unknown[]): number {
  const hex = hash(parts).slice(0, 8);
  return parseInt(hex, 16) / 0xffffffff;
}

function seededIntRange(parts: readonly unknown[], min: number, max: number): number {
  const u = seededUnitFloat(parts);
  return min + Math.floor(u * (max - min + 1));
}

interface WeatherTransitionRow {
  to: WeatherCondition;
  frontTag: BlindMarkovWeatherState['frontTag'];
  weight: number;
}

function getMarkovTransitions(
  season: Season,
  current: WeatherCondition,
  hourOfDay: number,
  biomeSeedId: WorldBiomeSeedId = DEFAULT_WORLD_BIOME_SEED_ID
): WeatherTransitionRow[] {
  if (biomeSeedId === 'canal_rain_town') {
    if (season === 'spring' || season === 'summer') {
      const afternoonBoost = season === 'summer' && hourOfDay >= 13 && hourOfDay <= 19 ? 18 : 0;
      switch (current) {
        case 'rain':
          return [
            { to: 'rain', frontTag: 'plum_rain_front', weight: 44 },
            { to: 'overcast', frontTag: 'plum_rain_front', weight: 28 },
            { to: 'breeze', frontTag: 'sea_breeze', weight: 18 },
            { to: 'clear', frontTag: 'clear_spell', weight: 10 },
          ];
        case 'overcast':
          return [
            { to: 'rain', frontTag: 'plum_rain_front', weight: 42 + afternoonBoost },
            { to: 'overcast', frontTag: 'plum_rain_front', weight: 24 },
            { to: 'breeze', frontTag: 'sea_breeze', weight: 20 },
            { to: 'clear', frontTag: 'clear_spell', weight: 14 },
          ];
        default:
          return [
            { to: 'rain', frontTag: 'plum_rain_front', weight: 28 + afternoonBoost },
            { to: 'overcast', frontTag: 'plum_rain_front', weight: 28 },
            { to: 'breeze', frontTag: 'sea_breeze', weight: 24 },
            { to: 'clear', frontTag: 'clear_spell', weight: 20 },
          ];
      }
    }
    if (season === 'winter') {
      return [
        { to: 'overcast', frontTag: 'plum_rain_front', weight: 34 },
        { to: 'rain', frontTag: 'plum_rain_front', weight: 28 },
        { to: 'clear', frontTag: 'clear_spell', weight: 24 },
        { to: 'frost', frontTag: 'cold_snap', weight: 14 },
      ];
    }
  }

  if (biomeSeedId === 'pine_snow_campus') {
    if (season === 'winter' || season === 'autumn') {
      const frostWeight = season === 'winter' ? 46 : 26;
      switch (current) {
        case 'frost':
          return [
            { to: 'frost', frontTag: 'cold_snap', weight: frostWeight },
            { to: 'overcast', frontTag: 'cold_snap', weight: 30 },
            { to: 'clear', frontTag: 'clear_spell', weight: 24 },
          ];
        default:
          return [
            { to: 'frost', frontTag: 'cold_snap', weight: frostWeight - 6 },
            { to: 'overcast', frontTag: 'cold_snap', weight: 28 },
            { to: 'clear', frontTag: 'clear_spell', weight: 26 },
            { to: 'breeze', frontTag: 'sea_breeze', weight: 12 },
          ];
      }
    }
    if (season === 'spring') {
      return [
        { to: 'clear', frontTag: 'clear_spell', weight: 36 },
        { to: 'breeze', frontTag: 'sea_breeze', weight: 30 },
        { to: 'overcast', frontTag: 'cold_snap', weight: 20 },
        { to: 'frost', frontTag: 'cold_snap', weight: 14 },
      ];
    }
  }

  if (season === 'winter') {
    switch (current) {
      case 'clear':
        return [
          { to: 'clear', frontTag: 'clear_spell', weight: 42 },
          { to: 'breeze', frontTag: 'sea_breeze', weight: 26 },
          { to: 'overcast', frontTag: 'cold_snap', weight: 20 },
          { to: 'frost', frontTag: 'cold_snap', weight: 12 },
        ];
      case 'frost':
        return [
          { to: 'frost', frontTag: 'cold_snap', weight: 30 },
          { to: 'overcast', frontTag: 'cold_snap', weight: 35 },
          { to: 'clear', frontTag: 'clear_spell', weight: 35 },
        ];
      default:
        return [
          { to: 'clear', frontTag: 'clear_spell', weight: 34 },
          { to: 'overcast', frontTag: 'cold_snap', weight: 30 },
          { to: 'frost', frontTag: 'cold_snap', weight: 22 },
          { to: 'rain', frontTag: 'plum_rain_front', weight: 14 },
        ];
      }
  }

  if (season === 'summer') {
    const afternoonConvectiveBoost = hourOfDay >= 13 && hourOfDay <= 18 ? 22 : 0;
    switch (current) {
      case 'clear':
        return [
          { to: 'clear', frontTag: 'clear_spell', weight: 38 },
          { to: 'breeze', frontTag: 'sea_breeze', weight: 28 },
          { to: 'overcast', frontTag: 'afternoon_squall', weight: 16 },
          { to: 'rain', frontTag: 'afternoon_squall', weight: 14 + afternoonConvectiveBoost },
        ];
      case 'rain':
        return [
          { to: 'breeze', frontTag: 'sea_breeze', weight: 40 },
          { to: 'clear', frontTag: 'clear_spell', weight: 34 },
          { to: 'overcast', frontTag: 'plum_rain_front', weight: 16 },
          { to: 'rain', frontTag: 'plum_rain_front', weight: 10 },
        ];
      default:
        return [
          { to: 'clear', frontTag: 'clear_spell', weight: 36 },
          { to: 'breeze', frontTag: 'sea_breeze', weight: 28 },
          { to: 'rain', frontTag: 'afternoon_squall', weight: 20 + afternoonConvectiveBoost },
          { to: 'overcast', frontTag: 'plum_rain_front', weight: 16 },
        ];
    }
  }

  if (season === 'spring') {
    switch (current) {
      case 'rain':
        return [
          { to: 'rain', frontTag: 'plum_rain_front', weight: 32 },
          { to: 'overcast', frontTag: 'plum_rain_front', weight: 28 },
          { to: 'breeze', frontTag: 'sea_breeze', weight: 24 },
          { to: 'clear', frontTag: 'clear_spell', weight: 16 },
        ];
      case 'overcast':
        return [
          { to: 'rain', frontTag: 'plum_rain_front', weight: 34 },
          { to: 'breeze', frontTag: 'sea_breeze', weight: 28 },
          { to: 'clear', frontTag: 'clear_spell', weight: 24 },
          { to: 'overcast', frontTag: 'plum_rain_front', weight: 14 },
        ];
      default:
        return [
          { to: 'clear', frontTag: 'clear_spell', weight: 34 },
          { to: 'breeze', frontTag: 'sea_breeze', weight: 32 },
          { to: 'overcast', frontTag: 'plum_rain_front', weight: 20 },
          { to: 'rain', frontTag: 'afternoon_squall', weight: 14 },
        ];
    }
  }

  // autumn
  switch (current) {
    case 'rain':
      return [
        { to: 'breeze', frontTag: 'sea_breeze', weight: 42 },
        { to: 'clear', frontTag: 'clear_spell', weight: 38 },
        { to: 'overcast', frontTag: 'plum_rain_front', weight: 20 },
      ];
    default:
      return [
        { to: 'clear', frontTag: 'clear_spell', weight: 44 },
        { to: 'breeze', frontTag: 'sea_breeze', weight: 30 },
        { to: 'overcast', frontTag: 'sea_breeze', weight: 15 },
        { to: 'rain', frontTag: 'afternoon_squall', weight: 11 },
      ];
  }
}

function deriveAmbientMetrics(
  worldSeed: string | number,
  season: Season,
  weather: WeatherCondition,
  epochIndex: number,
  hourOfDay: number,
  biomeSeedId: WorldBiomeSeedId = DEFAULT_WORLD_BIOME_SEED_ID
): { temperatureC: number; humidity: number; windLevel: number } {
  const biome = getWorldBiomeSeed(biomeSeedId);
  const diurnalOffset = hourOfDay >= 11 && hourOfDay <= 16 ? 3 : hourOfDay <= 6 ? -3 : 0;
  const weatherTempDelta: Record<WeatherCondition, number> = {
    clear: 2,
    breeze: 0,
    overcast: -1,
    rain: -3,
    frost: -6,
  };
  const jitter = seededIntRange([String(worldSeed), 'temp', epochIndex], -1, 2);
  const temperatureC =
    biome.baseTempBySeason[season] + diurnalOffset + weatherTempDelta[weather] + jitter;

  const humidityBonus =
    biomeSeedId === 'canal_rain_town' ? 8 : biomeSeedId === 'pine_snow_campus' ? -5 : 0;
  const rawHumidity =
    weather === 'rain'
      ? seededIntRange([String(worldSeed), 'hum', epochIndex], 84, 96)
      : weather === 'overcast'
        ? seededIntRange([String(worldSeed), 'hum', epochIndex], 68, 82)
        : weather === 'frost'
          ? seededIntRange([String(worldSeed), 'hum', epochIndex], 52, 68)
          : seededIntRange([String(worldSeed), 'hum', epochIndex], 48, 66);
  const humidity = Math.max(30, Math.min(98, rawHumidity + humidityBonus));

  const windLevel =
    weather === 'breeze' || weather === 'rain'
      ? seededIntRange([String(worldSeed), 'wind', epochIndex], 2, 4)
      : seededIntRange([String(worldSeed), 'wind', epochIndex], 1, 2);

  return { temperatureC, humidity, windLevel };
}

function readStoredBiomeSeedId(tablesOrDraft: Tables | Draft): WorldBiomeSeedId {
  const raw =
    tablesOrDraft instanceof Draft
      ? tablesOrDraft.read<unknown>(SOIL_BIOME_SEED_KEY)
      : tablesOrDraft.getRecord<unknown>(SOIL_BIOME_SEED_KEY);
  return isWorldBiomeSeedId(raw) ? raw : DEFAULT_WORLD_BIOME_SEED_ID;
}

/**
 * Steps the blind Markov climate chain strictly from `(worldSeed, tick, season, biomeSeedId)` + previous Markov state.
 * Duration per weather epoch varies irregularly (210..780 ticks, i.e. 3.5h..13h; afternoon squalls 120..260 ticks)
 * so weather never repeats on fixed calendar intervals.
 */
export function advanceBlindClimateSoil(
  draft: Draft,
  worldSeed: string | number,
  blindContext: { at?: Tick; biomeSeedId?: WorldBiomeSeedId } = {}
): { changed: boolean; state: BlindMarkovWeatherState; ambient: AmbientField } {
  assertBlindSoilInputs(blindContext as Record<string, unknown>);
  const at = blindContext.at ?? draft.at;
  const biomeSeedId = blindContext.biomeSeedId ?? readStoredBiomeSeedId(draft);
  const cal = getCalendarAt(draft, at);
  const prev = draft.read<BlindMarkovWeatherState>(SOIL_MARKOV_STATE_KEY);

  if (
    prev &&
    at < prev.nextTransitionAt &&
    (prev.biomeSeedId ?? DEFAULT_WORLD_BIOME_SEED_ID) === biomeSeedId
  ) {
    return {
      changed: false,
      state: copy(prev),
      ambient: getAmbientField(draft, at),
    };
  }

  const nextEpoch = prev ? prev.epochIndex + 1 : 1;
  const curWeather = prev?.weather ?? getAmbientField(draft, at).weather;
  const rows = getMarkovTransitions(cal.season, curWeather, cal.hour, biomeSeedId);
  const totalWeight = rows.reduce((acc, r) => acc + r.weight, 0);
  let pick =
    seededUnitFloat(
      biomeSeedId === DEFAULT_WORLD_BIOME_SEED_ID
        ? [String(worldSeed), 'markov-weather', cal.season, nextEpoch]
        : [String(worldSeed), 'markov-weather', biomeSeedId, cal.season, nextEpoch]
    ) * totalWeight;
  let chosen = rows[0];
  for (const row of rows) {
    pick -= row.weight;
    if (pick <= 0) {
      chosen = row;
      break;
    }
  }

  const durationTicks =
    chosen.frontTag === 'afternoon_squall'
      ? seededIntRange([String(worldSeed), 'dur-squall', nextEpoch], 110, 240)
      : chosen.frontTag === 'plum_rain_front'
        ? seededIntRange([String(worldSeed), 'dur-plum', nextEpoch], 420, 900)
        : seededIntRange([String(worldSeed), 'dur-std', nextEpoch], 240, 760);

  const metrics = deriveAmbientMetrics(
    worldSeed,
    cal.season,
    chosen.to,
    nextEpoch,
    cal.hour,
    biomeSeedId
  );

  const nextState: BlindMarkovWeatherState = {
    epochIndex: nextEpoch,
    weather: chosen.to,
    temperatureC: metrics.temperatureC,
    humidity: metrics.humidity,
    windLevel: metrics.windLevel,
    sinceAt: at,
    nextTransitionAt: at + durationTicks,
    frontTag: chosen.frontTag,
    biomeSeedId,
  };

  draft.write(SOIL_MARKOV_STATE_KEY, nextState);
  const changed = !prev || prev.weather !== nextState.weather;
  const ambient = setWeather(draft, {
    weather: nextState.weather,
    temperatureC: nextState.temperatureC,
    humidity: nextState.humidity,
    windLevel: nextState.windLevel,
  });

  return {
    changed,
    state: nextState,
    ambient,
  };
}

/**
 * Evaluates the current seasonal public calendar wave purely from `(worldSeed, calendar, biomeSeedId)`.
 * Each season has 2 irregularly spaced waves (`prep` 2 days -> `peak` 1 day -> `aftermath` 1 day),
 * reading ZERO character positions or wishes.
 */
export function evaluateCalendarWaveAt(
  worldSeed: string | number,
  cal: CalendarTime,
  biomeSeedId: WorldBiomeSeedId = DEFAULT_WORLD_BIOME_SEED_ID
): CalendarWaveRecord {
  const yearCycle = Math.floor((cal.day - 1) / (DAYS_PER_SEASON * 4));
  const templates = getWorldBiomeSeed(biomeSeedId).seasonalWaves[cal.season];

  const peak1 = seededIntRange([String(worldSeed), 'wave-1', cal.season, yearCycle], 5, 11);
  const peak2 = seededIntRange([String(worldSeed), 'wave-2', cal.season, yearCycle], 19, 26);
  const peaks = [
    { idx: 0, tpl: templates[0], peakDay: peak1 },
    { idx: 1, tpl: templates[1], peakDay: peak2 },
  ];

  for (const w of peaks) {
    const prepStart = Math.max(1, w.peakDay - 2);
    const aftermathDay = Math.min(DAYS_PER_SEASON, w.peakDay + 1);
    if (cal.dayOfSeason >= prepStart && cal.dayOfSeason < w.peakDay) {
      return {
        id: `wave_${cal.season}_${yearCycle}_${w.tpl.slug}`,
        season: cal.season,
        title: w.tpl.title,
        phase: 'prep',
        prepStartDayOfSeason: prepStart,
        peakDayOfSeason: w.peakDay,
        aftermathDayOfSeason: aftermathDay,
        venueTags: [...w.tpl.venueTags],
        ambientNote: w.tpl.prepNote,
      };
    }
    if (cal.dayOfSeason === w.peakDay) {
      return {
        id: `wave_${cal.season}_${yearCycle}_${w.tpl.slug}`,
        season: cal.season,
        title: w.tpl.title,
        phase: 'peak',
        prepStartDayOfSeason: prepStart,
        peakDayOfSeason: w.peakDay,
        aftermathDayOfSeason: aftermathDay,
        venueTags: [...w.tpl.venueTags],
        ambientNote: w.tpl.peakNote,
      };
    }
    if (cal.dayOfSeason === aftermathDay) {
      return {
        id: `wave_${cal.season}_${yearCycle}_${w.tpl.slug}`,
        season: cal.season,
        title: w.tpl.title,
        phase: 'aftermath',
        prepStartDayOfSeason: prepStart,
        peakDayOfSeason: w.peakDay,
        aftermathDayOfSeason: aftermathDay,
        venueTags: [...w.tpl.venueTags],
        ambientNote: w.tpl.aftermathNote,
      };
    }
  }

  return {
    id: `wave_${cal.season}_${yearCycle}_quiet_${cal.dayOfSeason}`,
    season: cal.season,
    title: '平日空窗',
    phase: 'quiet',
    prepStartDayOfSeason: cal.dayOfSeason,
    peakDayOfSeason: cal.dayOfSeason,
    aftermathDayOfSeason: cal.dayOfSeason,
    venueTags: [],
    ambientNote: '街巷与河岸按平日的散漫步调运转',
  };
}

export function getActiveCalendarWave(
  tablesOrDraft: Tables | Draft,
  worldSeed: string | number,
  at: Tick,
  biomeSeedId?: WorldBiomeSeedId
): CalendarWaveRecord {
  const cal = getCalendarAt(tablesOrDraft, at);
  return evaluateCalendarWaveAt(
    worldSeed,
    cal,
    biomeSeedId ?? readStoredBiomeSeedId(tablesOrDraft)
  );
}

void TICKS_PER_DAY;
