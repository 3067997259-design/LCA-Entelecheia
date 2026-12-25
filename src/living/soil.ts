import type {
  AmbientField,
  CalendarTime,
  CalendarWaveRecord,
  Season,
  Tick,
  WeatherCondition,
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

export interface BlindMarkovWeatherState {
  epochIndex: number;
  weather: WeatherCondition;
  temperatureC: number;
  humidity: number;
  windLevel: number;
  sinceAt: Tick;
  nextTransitionAt: Tick;
  frontTag: 'clear_spell' | 'sea_breeze' | 'plum_rain_front' | 'afternoon_squall' | 'cold_snap';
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
  hourOfDay: number
): WeatherTransitionRow[] {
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
  hourOfDay: number
): { temperatureC: number; humidity: number; windLevel: number } {
  const baseTempBySeason: Record<Season, number> = {
    spring: 17,
    summer: 28,
    autumn: 19,
    winter: 4,
  };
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
    baseTempBySeason[season] + diurnalOffset + weatherTempDelta[weather] + jitter;

  const humidity =
    weather === 'rain'
      ? seededIntRange([String(worldSeed), 'hum', epochIndex], 84, 96)
      : weather === 'overcast'
        ? seededIntRange([String(worldSeed), 'hum', epochIndex], 68, 82)
        : weather === 'frost'
          ? seededIntRange([String(worldSeed), 'hum', epochIndex], 52, 68)
          : seededIntRange([String(worldSeed), 'hum', epochIndex], 48, 66);

  const windLevel =
    weather === 'breeze' || weather === 'rain'
      ? seededIntRange([String(worldSeed), 'wind', epochIndex], 2, 4)
      : seededIntRange([String(worldSeed), 'wind', epochIndex], 1, 2);

  return { temperatureC, humidity, windLevel };
}

/**
 * Steps the blind Markov climate chain strictly from `(worldSeed, tick, season)` + previous Markov state.
 * Duration per weather epoch varies irregularly (210..780 ticks, i.e. 3.5h..13h; afternoon squalls 120..260 ticks)
 * so weather never repeats on fixed calendar intervals.
 */
export function advanceBlindClimateSoil(
  draft: Draft,
  worldSeed: string | number,
  blindContext: { at?: Tick } = {}
): { changed: boolean; state: BlindMarkovWeatherState; ambient: AmbientField } {
  assertBlindSoilInputs(blindContext as Record<string, unknown>);
  const at = blindContext.at ?? draft.at;
  const cal = getCalendarAt(draft, at);
  const prev = draft.read<BlindMarkovWeatherState>(SOIL_MARKOV_STATE_KEY);

  if (prev && at < prev.nextTransitionAt) {
    return {
      changed: false,
      state: copy(prev),
      ambient: getAmbientField(draft, at),
    };
  }

  const nextEpoch = prev ? prev.epochIndex + 1 : 1;
  const curWeather = prev?.weather ?? getAmbientField(draft, at).weather;
  const rows = getMarkovTransitions(cal.season, curWeather, cal.hour);
  const totalWeight = rows.reduce((acc, r) => acc + r.weight, 0);
  let pick = seededUnitFloat([String(worldSeed), 'markov-weather', cal.season, nextEpoch]) * totalWeight;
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
    cal.hour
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

interface SeasonalWaveTemplate {
  slug: string;
  title: string;
  venueTags: string[];
  prepNote: string;
  peakNote: string;
  aftermathNote: string;
}

const SEASONAL_WAVE_CATALOG: Record<Season, readonly [SeasonalWaveTemplate, SeasonalWaveTemplate]> = {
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

/**
 * Evaluates the current seasonal public calendar wave purely from `(worldSeed, calendar)`.
 * Each season has 2 irregularly spaced waves (`prep` 2 days -> `peak` 1 day -> `aftermath` 1 day),
 * reading ZERO character positions or wishes.
 */
export function evaluateCalendarWaveAt(
  worldSeed: string | number,
  cal: CalendarTime
): CalendarWaveRecord {
  const yearCycle = Math.floor((cal.day - 1) / (DAYS_PER_SEASON * 4));
  const templates = SEASONAL_WAVE_CATALOG[cal.season];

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
  at: Tick
): CalendarWaveRecord {
  const cal = getCalendarAt(tablesOrDraft, at);
  return evaluateCalendarWaveAt(worldSeed, cal);
}

void TICKS_PER_DAY;
