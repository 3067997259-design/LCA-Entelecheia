import type {
  ActionOutcome,
  AmbientField,
  CalendarTime,
  CapabilityName,
  EntityId,
  EntityState,
  PrecisionLevel,
  RouteSpec,
  ScalarValue,
  Season,
  Tick,
  WeatherCondition,
} from '../types.ts';
import {
  blocked,
  capable,
  copy,
  demand,
  Draft,
  isActorEligibleForReactiveInterrupt,
  isValidEntityId,
  location,
  ok,
  scheduleReactiveInterruptTask,
  Tables,
} from '../kernel/index.ts';

export const TICKS_PER_DAY = 1440;
export const DAYS_PER_SEASON = 30;
export const TICKS_PER_SEASON = TICKS_PER_DAY * DAYS_PER_SEASON;

export const SEASONS_ORDER: readonly Season[] = ['spring', 'summer', 'autumn', 'winter'];

export const SUBSTRATE_WEATHER_KEY = 'substrate:weather';
export const SUBSTRATE_CROWD_KEY = 'substrate:crowd';

interface SeasonAnchorEntry {
  sinceAt: Tick;
  season: Season;
  dayIndex: number;
}

interface StoredWeatherRecord {
  startSeason?: Season;
  seasonAnchor?: {
    season: Season;
    dayIndex: number;
    sinceAt?: Tick;
  };
  seasonAnchors?: SeasonAnchorEntry[];
  overrideForSeason?: Season;
  pinnedAcrossSeasons?: boolean;
  weather?: WeatherCondition;
  temperatureC?: number;
  humidity?: number;
  windLevel?: number;
}

const SEASONAL_DEFAULTS: Record<
  Season,
  { weather: WeatherCondition; temperatureC: number; humidity: number; windLevel: number }
> = {
  spring: { weather: 'breeze', temperatureC: 16, humidity: 60, windLevel: 2 },
  summer: { weather: 'clear', temperatureC: 28, humidity: 70, windLevel: 1 },
  autumn: { weather: 'clear', temperatureC: 14, humidity: 50, windLevel: 2 },
  winter: { weather: 'frost', temperatureC: -2, humidity: 45, windLevel: 2 },
};

export const DEFAULT_CAUSAL_WHITELIST: readonly string[] = [
  'gravity',
  'support',
  'containment',
  'flow',
  'overflow',
  'drainage',
  'evaporation',
  'drying',
  'wetting',
  'precipitation',
  'thermal_equilibration',
  'cooling',
  'warming',
  'frost_chill',
  'insulation',
  'seasonal_bloom',
  'petal_drift',
  'water_current',
  'dispersion',
  'coupled_exchange',
  'spatial_diffusion',
  'wave_cycle',
  'flora_metabolism',
  'footfall_viability',
  'upkeep_drain',
  'enthusiasm_drift',
  'threshold_bifurcation',
  'wear',
  'repair',
  'travel',
  'observation',
  'communication',
  'promise',
  'loan',
];

const FORBIDDEN_CAUSAL_PREFIXES = [
  'magic',
  'fate',
  'destiny',
  'plot_',
  'scripted_',
  'telepathy',
  'omniscient',
  'supernatural',
];

function readFrom<T>(t: Tables | Draft, key: string): T | null {
  return t instanceof Draft ? t.read<T>(key) : t.getRecord<T>(key);
}

export function tickToCalendar(tick: Tick, startSeason: Season = 'spring'): CalendarTime {
  const safeTick = Math.max(0, Math.floor(tick));
  const totalDays = Math.floor(safeTick / TICKS_PER_DAY);
  const minuteOfDay = safeTick % TICKS_PER_DAY;
  const hour = Math.floor(minuteOfDay / 60);
  const minute = minuteOfDay % 60;
  const day = totalDays + 1;

  const startIdx = Math.max(0, SEASONS_ORDER.indexOf(startSeason));
  const seasonOffset = Math.floor(totalDays / DAYS_PER_SEASON);
  const season = SEASONS_ORDER[(startIdx + seasonOffset) % SEASONS_ORDER.length];
  const dayOfSeason = (totalDays % DAYS_PER_SEASON) + 1;
  const formatted = `${season} D${dayOfSeason} ${String(hour).padStart(2, '0')}:${String(
    minute
  ).padStart(2, '0')}`;

  return {
    tick: safeTick,
    day,
    minuteOfDay,
    hour,
    minute,
    season,
    dayOfSeason,
    formatted,
  };
}

export function getCalendarAt(
  tablesOrDraft: Tables | Draft,
  tick: Tick,
  defaultStartSeason?: Season
): CalendarTime {
  const safeTick = Math.max(0, Math.floor(tick));
  const stored = readFrom<StoredWeatherRecord>(tablesOrDraft, SUBSTRATE_WEATHER_KEY);

  // Pick the latest seasonAnchor effective at or before safeTick so historical queries stay immutable
  let activeAnchor: { season: Season; dayIndex: number } | null = null;
  if (stored?.seasonAnchors && stored.seasonAnchors.length > 0) {
    for (const anchor of stored.seasonAnchors) {
      if (anchor.sinceAt <= safeTick) {
        activeAnchor = anchor;
      } else {
        break;
      }
    }
  } else if (stored?.seasonAnchor) {
    const anchorSince = stored.seasonAnchor.sinceAt ?? stored.seasonAnchor.dayIndex * TICKS_PER_DAY;
    if (anchorSince <= safeTick) {
      activeAnchor = stored.seasonAnchor;
    }
  }

  if (activeAnchor) {
    const totalDays = Math.floor(safeTick / TICKS_PER_DAY);
    const deltaDays = totalDays - activeAnchor.dayIndex;
    const anchorIdx = Math.max(0, SEASONS_ORDER.indexOf(activeAnchor.season));
    const seasonShift = Math.floor(deltaDays / DAYS_PER_SEASON);
    const seasonIdx =
      ((anchorIdx + seasonShift) % SEASONS_ORDER.length + SEASONS_ORDER.length) %
      SEASONS_ORDER.length;
    const season = SEASONS_ORDER[seasonIdx];
    const dayOfSeason =
      (((deltaDays % DAYS_PER_SEASON) + DAYS_PER_SEASON) % DAYS_PER_SEASON) + 1;
    const minuteOfDay = safeTick % TICKS_PER_DAY;
    const hour = Math.floor(minuteOfDay / 60);
    const minute = minuteOfDay % 60;
    const day = totalDays + 1;
    const formatted = `${season} D${dayOfSeason} ${String(hour).padStart(2, '0')}:${String(
      minute
    ).padStart(2, '0')}`;
    return {
      tick: safeTick,
      day,
      minuteOfDay,
      hour,
      minute,
      season,
      dayOfSeason,
      formatted,
    };
  }
  return tickToCalendar(safeTick, stored?.startSeason ?? defaultStartSeason ?? 'spring');
}

export function nextSeasonBoundaryAfter(
  tablesOrDraft: Tables | Draft,
  afterTick: Tick,
  defaultStartSeason?: Season
): Tick {
  const cal = getCalendarAt(tablesOrDraft, afterTick, defaultStartSeason);
  const currentDay = Math.floor(Math.max(0, afterTick) / TICKS_PER_DAY);
  const remainingDays = DAYS_PER_SEASON - cal.dayOfSeason + 1;
  return Math.max(afterTick + 1, (currentDay + remainingDays) * TICKS_PER_DAY);
}

export function nextMatchingSeasonTick(
  tablesOrDraft: Tables | Draft,
  afterTick: Tick,
  allowedSeasons: readonly Season[]
): Tick | null {
  if (allowedSeasons.length === 0) return null;
  const current = getCalendarAt(tablesOrDraft, afterTick);
  if (allowedSeasons.includes(current.season)) {
    return afterTick + 1;
  }
  // Step forward season-by-season (at most 4 seasons) to find the exact tick of next allowed season
  let probeDayStart =
    Math.floor(afterTick / TICKS_PER_DAY) + (DAYS_PER_SEASON - current.dayOfSeason + 1);
  for (let i = 0; i < 4; i++) {
    const candidateTick = probeDayStart * TICKS_PER_DAY;
    const cal = getCalendarAt(tablesOrDraft, candidateTick);
    if (allowedSeasons.includes(cal.season)) {
      return Math.max(afterTick + 1, candidateTick);
    }
    probeDayStart += DAYS_PER_SEASON;
  }
  return null;
}

export interface WeatherPatch {
  season?: Season;
  startSeason?: Season;
  weather?: WeatherCondition;
  temperatureC?: number;
  humidity?: number;
  windLevel?: number;
  pinnedAcrossSeasons?: boolean;
}

export function setWeather(draft: Draft, weatherPatch: WeatherPatch): AmbientField {
  const prev = draft.read<StoredWeatherRecord>(SUBSTRATE_WEATHER_KEY) ?? {};
  const prevAmbient = getAmbientField(draft, draft.at);
  const next: StoredWeatherRecord = { ...copy(prev) };

  if (weatherPatch.startSeason !== undefined) {
    next.startSeason = weatherPatch.startSeason;
  }
  if (weatherPatch.season !== undefined) {
    const newAnchor: SeasonAnchorEntry = {
      sinceAt: draft.at,
      season: weatherPatch.season,
      dayIndex: Math.floor(draft.at / TICKS_PER_DAY),
    };
    const existingAnchors: SeasonAnchorEntry[] = next.seasonAnchors
      ? [...next.seasonAnchors]
      : next.seasonAnchor
        ? [
            {
              sinceAt: next.seasonAnchor.sinceAt ?? next.seasonAnchor.dayIndex * TICKS_PER_DAY,
              season: next.seasonAnchor.season,
              dayIndex: next.seasonAnchor.dayIndex,
            },
          ]
        : [];
    const filtered = existingAnchors.filter((a) => a.sinceAt !== draft.at);
    filtered.push(newAnchor);
    filtered.sort((a, b) => a.sinceAt - b.sinceAt);
    next.seasonAnchors = filtered;
    next.seasonAnchor = newAnchor;
  }

  // Compute active season after applying any season/startSeason update
  draft.write(SUBSTRATE_WEATHER_KEY, next);
  const cal = getCalendarAt(draft, draft.at);

  const hasWeatherOverrides =
    weatherPatch.weather !== undefined ||
    weatherPatch.temperatureC !== undefined ||
    weatherPatch.humidity !== undefined ||
    weatherPatch.windLevel !== undefined;

  if (weatherPatch.season !== undefined && !hasWeatherOverrides) {
    // Switching season without explicit weather overrides adopts clean defaults for the new season
    delete next.weather;
    delete next.temperatureC;
    delete next.humidity;
    delete next.windLevel;
    next.overrideForSeason = cal.season;
  } else if (hasWeatherOverrides) {
    if (weatherPatch.weather !== undefined) next.weather = weatherPatch.weather;
    if (weatherPatch.temperatureC !== undefined) next.temperatureC = weatherPatch.temperatureC;
    if (weatherPatch.humidity !== undefined) next.humidity = weatherPatch.humidity;
    if (weatherPatch.windLevel !== undefined) next.windLevel = weatherPatch.windLevel;
    next.overrideForSeason = cal.season;
  }

  if (weatherPatch.pinnedAcrossSeasons !== undefined) {
    next.pinnedAcrossSeasons = weatherPatch.pinnedAcrossSeasons;
  }

  draft.write(SUBSTRATE_WEATHER_KEY, next);
  const nextAmbient = getAmbientField(draft, draft.at);

  // Phase 0.3: Sudden rain / frost transition interrupts outdoor P2-P4 residents immediately
  const isSuddenSevereShift =
    (nextAmbient.weather === 'rain' || nextAmbient.weather === 'frost') &&
    prevAmbient.weather !== nextAmbient.weather &&
    (draft.at > 0 || prev.weather !== undefined);
  if (isSuddenSevereShift) {
    for (const person of draft.byCap('person')) {
      if (!isActorEligibleForReactiveInterrupt(draft, person.id)) continue;
      const placeId = location(draft, person.id);
      if (!placeId) continue;
      const placeEnt = draft.entity(placeId);
      if (!placeEnt || placeEnt.v.outdoor === false || placeEnt.caps.includes('shelter')) {
        continue;
      }
      const obs = draft.notice({
        who: person.id,
        placeId,
        mode: 'seen',
        topic: 'weather_shift',
        subject: placeId,
        aspect: 'weather',
        detail: { from: prevAmbient.weather, to: nextAmbient.weather, temperatureC: nextAmbient.temperatureC },
        salience: 2,
      });
      scheduleReactiveInterruptTask(
        draft,
        person.id,
        draft.at + 1,
        {
          source: 'weather',
          ref: `o:${obs.id}`,
          topic: 'weather_shift',
          salience: 2,
        },
        { dedupeKey: `seen:weather_shift:${nextAmbient.weather}` }
      );
    }
  }

  return nextAmbient;
}

export function setPlaceCrowd(draft: Draft, placeId: EntityId, density: number): number {
  demand(isValidEntityId(placeId), `invalid-place-id:${String(placeId)}`);
  demand(typeof density === 'number' && Number.isFinite(density), 'invalid-crowd-density');
  const clamped = Math.max(0, Math.floor(density));
  const map = draft.read<Record<EntityId, number>>(SUBSTRATE_CROWD_KEY) ?? {};
  const updated = { ...map, [placeId]: clamped };
  draft.write(SUBSTRATE_CROWD_KEY, updated);

  const place = draft.entity(placeId);
  if (place) {
    draft.alter(placeId, { crowd_p0: clamped });
  }
  return clamped;
}

export function getPlaceCrowd(tablesOrDraft: Tables | Draft, placeId: EntityId): number {
  const map = readFrom<Record<EntityId, number>>(tablesOrDraft, SUBSTRATE_CROWD_KEY);
  if (map && typeof map[placeId] === 'number') {
    return map[placeId];
  }
  const place = readFrom<EntityState>(tablesOrDraft, `e:${placeId}`);
  if (place && typeof place.v.crowd_p0 === 'number') {
    return place.v.crowd_p0;
  }
  return 0;
}

export function getAmbientField(tablesOrDraft: Tables | Draft, tick: Tick): AmbientField {
  const cal = getCalendarAt(tablesOrDraft, tick);
  const defaults = SEASONAL_DEFAULTS[cal.season];
  const stored = readFrom<StoredWeatherRecord>(tablesOrDraft, SUBSTRATE_WEATHER_KEY);

  const applyOverrides =
    stored &&
    (stored.pinnedAcrossSeasons === true ||
      stored.overrideForSeason === undefined ||
      stored.overrideForSeason === cal.season);

  const crowdMap = copy(
    readFrom<Record<EntityId, number>>(tablesOrDraft, SUBSTRATE_CROWD_KEY) ?? {}
  );
  const places =
    tablesOrDraft instanceof Draft
      ? tablesOrDraft.byCap('place')
      : tablesOrDraft.listGroup<EntityState>('cap:place');
  for (const p of places) {
    if (crowdMap[p.id] === undefined) {
      crowdMap[p.id] = typeof p.v.crowd_p0 === 'number' ? p.v.crowd_p0 : 0;
    }
  }

  return {
    season: cal.season,
    weather: (applyOverrides ? stored?.weather : undefined) ?? defaults.weather,
    temperatureC: (applyOverrides ? stored?.temperatureC : undefined) ?? defaults.temperatureC,
    humidity: (applyOverrides ? stored?.humidity : undefined) ?? defaults.humidity,
    windLevel: (applyOverrides ? stored?.windLevel : undefined) ?? defaults.windLevel,
    crowdDensityByPlace: crowdMap,
  };
}

export interface EnsurePlaceSpec {
  id: EntityId;
  label: string;
  kind?: string;
  caps?: CapabilityName[];
  precision?: PrecisionLevel;
  traits?: Record<string, ScalarValue>;
  v?: Record<string, ScalarValue>;
  tags?: string[];
  crowdDensity?: number;
}

export function ensurePlace(draft: Draft, spec: EnsurePlaceSpec): EntityState {
  demand(isValidEntityId(spec.id), `invalid-place-id:${String(spec.id)}`);
  const existing = draft.entity(spec.id);
  if (existing) {
    demand(capable(existing, 'place'), `not-a-place:${spec.id}`);
    const traitsToSet = { ...(spec.v ?? {}), ...(spec.traits ?? {}) };
    if (Object.keys(traitsToSet).length > 0) {
      crystallizePlaceTraits(draft, spec.id, traitsToSet);
    }
    if (spec.crowdDensity !== undefined) {
      setPlaceCrowd(draft, spec.id, spec.crowdDensity);
    }
    return draft.entity(spec.id)!;
  }

  const initialTraits = { ...(spec.v ?? {}), ...(spec.traits ?? {}) };
  const spawned = draft.spawnEntity({
    id: spec.id,
    label: spec.label,
    kind: spec.kind ?? 'place',
    caps: [...new Set<CapabilityName>(['place', 'anchor', ...(spec.caps ?? [])])],
    precision: spec.precision ?? 'P2',
    v: initialTraits,
    tags: spec.tags,
  });

  const crystallizedKeys = Object.keys(initialTraits).filter(
    (k) => initialTraits[k] !== null && initialTraits[k] !== undefined
  );
  if (crystallizedKeys.length > 0) {
    draft.write(`substrate:crystallized:${spec.id}`, crystallizedKeys.sort());
  }
  if (spec.crowdDensity !== undefined) {
    setPlaceCrowd(draft, spec.id, spec.crowdDensity);
  }
  return draft.entity(spec.id) ?? spawned;
}

export function crystallizePlaceTraits(
  draft: Draft,
  placeId: EntityId,
  traits: Record<string, ScalarValue>,
  overrideOrOptions?: boolean | { override?: boolean }
): ActionOutcome<{ crystallized: string[]; conflicts: string[] }> {
  const place = draft.entity(placeId);
  if (!place || !capable(place, 'place')) {
    return blocked('missing-place', `Place ${placeId} does not exist`);
  }

  const allowOverride =
    typeof overrideOrOptions === 'boolean'
      ? overrideOrOptions
      : Boolean(overrideOrOptions?.override);

  const tracked = new Set<string>(
    draft.read<string[]>(`substrate:crystallized:${placeId}`) ?? []
  );
  for (const [k, v] of Object.entries(place.v)) {
    if (v !== null && v !== undefined && k !== 'crowd_p0') {
      tracked.add(k);
    }
  }

  const conflicts: string[] = [];
  const patch: Record<string, ScalarValue> = {};
  const crystallized: string[] = [];

  for (const [k, val] of Object.entries(traits)) {
    if (val === undefined) continue;
    const prevVal = place.v[k];
    const isAlreadyCrystallized =
      tracked.has(k) && prevVal !== undefined && prevVal !== null;

    if (isAlreadyCrystallized && prevVal !== val && !allowOverride) {
      conflicts.push(k);
      continue;
    }

    patch[k] = val;
    if (val !== null) {
      tracked.add(k);
      crystallized.push(k);
    }
  }

  if (conflicts.length > 0 && !allowOverride) {
    return blocked(
      'trait-already-crystallized',
      `Refused silent overwrite of crystallized traits on ${placeId}: ${conflicts.join(', ')}`,
      { crystallized: [], conflicts }
    );
  }

  if (Object.keys(patch).length > 0) {
    draft.alter(placeId, patch);
    draft.write(`substrate:crystallized:${placeId}`, [...tracked].sort());
  }

  return ok('crystallized', { crystallized, conflicts: [] });
}

export interface ConnectPlacesInput extends Omit<RouteSpec, 'id'> {
  id?: string;
  bidirectional?: boolean;
}

export function connectPlaces(draft: Draft, routeSpec: ConnectPlacesInput): RouteSpec {
  demand(
    isValidEntityId(routeSpec.from) && isValidEntityId(routeSpec.to),
    'invalid-route-endpoints'
  );
  demand(routeSpec.from !== routeSpec.to, `self-route:${routeSpec.from}`);
  demand(
    typeof routeSpec.travelTicks === 'number' &&
      Number.isFinite(routeSpec.travelTicks) &&
      routeSpec.travelTicks >= 1,
    `invalid-travel-ticks:${String(routeSpec.travelTicks)}`
  );

  const travelTicks = Math.max(1, Math.round(routeSpec.travelTicks));
  const id = routeSpec.id ?? `${routeSpec.from}->${routeSpec.to}`;
  demand(isValidEntityId(id), `invalid-route-id:${id}`);

  const forward: RouteSpec = {
    id,
    from: routeSpec.from,
    to: routeSpec.to,
    travelTicks,
    ...(routeSpec.mode ? { mode: routeSpec.mode } : {}),
    ...(routeSpec.blocked !== undefined ? { blocked: routeSpec.blocked } : {}),
  };

  draft.write(`route:${id}`, forward);
  if (!routeSpec.blocked) {
    draft.link('adjacent', routeSpec.from, routeSpec.to, { routeId: id, travelTicks });
  }

  if (routeSpec.bidirectional) {
    const revId = routeSpec.id ? `${id}__rev` : `${routeSpec.to}->${routeSpec.from}`;
    const reverse: RouteSpec = {
      id: revId,
      from: routeSpec.to,
      to: routeSpec.from,
      travelTicks,
      ...(routeSpec.mode ? { mode: routeSpec.mode } : {}),
      ...(routeSpec.blocked !== undefined ? { blocked: routeSpec.blocked } : {}),
    };
    draft.write(`route:${revId}`, reverse);
    if (!routeSpec.blocked) {
      draft.link('adjacent', routeSpec.to, routeSpec.from, { routeId: revId, travelTicks });
    }
  }

  return forward;
}

export function isCausalMechanismAllowed(
  tag: string,
  whitelist: readonly string[] = DEFAULT_CAUSAL_WHITELIST
): boolean {
  if (typeof tag !== 'string') return false;
  const normalized = tag.trim().toLowerCase();
  if (normalized.length === 0) return false;
  const normalizedSet = new Set(whitelist.map((w) => w.trim().toLowerCase()));
  if (normalizedSet.has(normalized)) return true;
  if (FORBIDDEN_CAUSAL_PREFIXES.some((p) => normalized.startsWith(p))) {
    return false;
  }
  return false;
}
