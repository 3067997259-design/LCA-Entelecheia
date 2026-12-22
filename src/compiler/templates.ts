import type {
  CapabilityName,
  CompileInput,
  EntityId,
  PotentialBlueprint,
  ProcessSpec,
  RelationKind,
  RoutineWindow,
  ScalarValue,
} from '../types.ts';
import { copy, demand, hash } from '../kernel/index.ts';
import {
  isPersonElementDescription,
  sampleOrthogonalLifeAnchor,
} from './character-bandpass.ts';

const FORBIDDEN_BIAS_KEYS = [
  'userWish',
  'protagonistPreference',
  'protagonistId',
  'searchTarget',
  'desiredOutcome',
  'readerFavorite',
  'targetActor',
] as const;

export function assertNeutralCompileInput(input: CompileInput): void {
  demand(input !== null && typeof input === 'object', 'invalid-compile-input');
  const raw = input as unknown as Record<string, unknown>;
  for (const forbidden of FORBIDDEN_BIAS_KEYS) {
    demand(
      !Object.hasOwn(raw, forbidden) || raw[forbidden] === undefined,
      `non-neutral-compile-input:${forbidden}`
    );
  }
  demand(
    typeof input.elementDescription === 'string' &&
      input.elementDescription.trim().length > 0,
    'empty-element-description'
  );
  demand(
    typeof input.placeId === 'string' && input.placeId.trim().length > 0,
    'missing-compile-place'
  );
}

function findAdjacentWaterPlace(
  input: CompileInput
): { id: EntityId; label: string } | null {
  const waterRegex = /回水|河|溪|水|湾|渠|塘|湖|川|bend|river|stream|water|creek|canal/i;
  for (const adj of input.adjacentPlaces) {
    if (
      adj.traits?.water === true ||
      adj.traits?.water === 1 ||
      adj.traits?.kind === 'water' ||
      waterRegex.test(`${adj.id} ${adj.label}`)
    ) {
      return { id: adj.id, label: adj.label };
    }
  }
  if (
    input.placeTraits?.water === true ||
    input.placeTraits?.water === 1 ||
    waterRegex.test(`${input.placeId} ${input.placeLabel ?? ''}`)
  ) {
    return { id: input.placeId, label: input.placeLabel ?? input.placeId };
  }
  return null;
}

function deriveBlueprintId(input: CompileInput): string {
  return (
    'bp_' +
    hash([
      input.placeId,
      input.calendar.tick,
      input.calendar.season,
      input.elementDescription.trim(),
    ]).slice(0, 12)
  );
}

function extractSubjectPhrase(desc: string): string {
  const trimmed = desc.trim();
  const deIdx = trimmed.lastIndexOf('的');
  if (deIdx >= 0 && deIdx < trimmed.length - 1) {
    const tail = trimmed.slice(deIdx + 1).trim();
    if (tail.length > 0) return tail;
  }
  const enPrepMatch = trimmed.match(
    /^(.+?)\s+(?:outside|near|by|beside|in\s+front\s+of|behind|under|north\s+of|south\s+of|east\s+of|west\s+of|at|on)\s+/i
  );
  if (enPrepMatch && enPrepMatch[1].trim().length > 0) {
    return enPrepMatch[1].trim();
  }
  return trimmed;
}

function compileMatchedArchetype(
  target: string,
  desc: string,
  input: CompileInput,
  bpId: string
): PotentialBlueprint | null {
  // 1. Flowering / Deciduous Tree (`樱` / `花树` / `梅` / `桃树` / `cherry` / `tree`)
  if (/樱|花树|梅|桃树|杏树|海棠|柳树|树|cherry|plum|peach|blossom|tree/i.test(target)) {
    const isWinterOrFreeze =
      input.calendar.season === 'winter' || input.ambient.temperatureC <= 2;
    const initiallyBlooming = /盛开|开花|满树花|正开|blooming|in\s+bloom/i.test(desc);
    const waterPlace = findAdjacentWaterPlace(input);

    const v: Record<string, ScalarValue> = isWinterOrFreeze
      ? {
          bud_vitality: 60,
          frost_shield: 0,
          petals: 20,
          blossoms: initiallyBlooming ? 1 : 0,
          leaves: 0,
          frostbitten: false,
          plantedSeason: input.calendar.season,
        }
      : {
          bud_vitality: 85,
          frost_shield: 0,
          petals: 24,
          blossoms: input.calendar.season === 'spring' || initiallyBlooming ? 1 : 0,
          leaves: 1,
          frostbitten: false,
          plantedSeason: input.calendar.season,
        };

    const processes: ProcessSpec[] = [];

    if (isWinterOrFreeze) {
      const chillSeasons =
        input.calendar.season === 'winter'
          ? (['winter'] as const)
          : ([input.calendar.season, 'winter'] as const);
      processes.push({
        id: `${bpId}_cold_chill`,
        kind: 'equilibrate',
        subjectId: 'tree_1',
        quantity: 'bud_vitality',
        targetValue: 10,
        ratePerStep: 5,
        intervalTicks: 60,
        shieldField: 'frost_shield',
        gate: {
          field: 'frost_shield',
          max: 0,
          seasonIn: [...chillSeasons],
        },
      });

      processes.push({
        id: `${bpId}_frostbite_bifurcate`,
        kind: 'bifurcate',
        subjectId: 'tree_1',
        watchQuantity: 'bud_vitality',
        operator: '<=',
        threshold: 20,
        consequenceTier: 'L2',
        oncePerThreshold: true,
        latchField: 'frostbitten',
        transition: {
          patchV: {
            frostbitten: true,
            blossoms: 0,
            leaves: 1,
          },
          addTags: ['frostbitten'],
          emitTopic: 'flora_frostbitten',
        },
        fallbackL2Transition: {
          patchV: {
            frostbitten: true,
            blossoms: 0,
            leaves: 1,
          },
          addTags: ['frostbitten'],
          emitTopic: 'flora_frostbitten',
        },
      });

      // Wrapping with straw mat (`wrapProtect` -> `frost_shield >= 1`) nurtures bud vitality back
      processes.push({
        id: `${bpId}_wrap_recovery`,
        kind: 'metabolism',
        subjectId: 'tree_1',
        quantity: 'bud_vitality',
        deltaPerCycle: 8,
        intervalTicks: 120,
        clampToLimits: true,
        gate: {
          field: 'frost_shield',
          min: 1,
        },
      });
    }

    // Spring bloom metabolism on non-conserved `bud_vitality` (declaratively blocked when frostbitten)
    processes.push({
      id: `${bpId}_spring_bloom`,
      kind: 'metabolism',
      subjectId: 'tree_1',
      quantity: 'bud_vitality',
      deltaPerCycle: 10,
      intervalTicks: 120,
      seasonFilter: ['spring'],
      clampToLimits: true,
      blockedByField: {
        field: 'frostbitten',
        equals: true,
        fallbackPatchV: { blossoms: 0, leaves: 1 },
      },
    });

    processes.push({
      id: `${bpId}_bloom_ready`,
      kind: 'bifurcate',
      subjectId: 'tree_1',
      watchQuantity: 'bud_vitality',
      operator: '>=',
      threshold: 75,
      consequenceTier: 'L1',
      oncePerThreshold: true,
      gate: {
        field: 'frostbitten',
        equals: false,
      },
      transition: {
        patchV: {
          frostbitten: false,
          blossoms: 1,
          leaves: 1,
        },
        emitTopic: 'flora_bloom',
      },
    });

    // Wind-petal drift onto adjacent water place in spring (conserving `petals` stock!)
    if (waterPlace) {
      processes.push({
        id: `${bpId}_petal_drift`,
        kind: 'metabolism',
        subjectId: 'tree_1',
        quantity: 'petals',
        deltaPerCycle: 0,
        intervalTicks: 10,
        seasonFilter: ['spring'],
        gate: {
          field: 'frostbitten',
          equals: false,
        },
        spawn: {
          targetEntity: waterPlace.id,
          targetRelation: 'adjacent',
          targetPlaceTraits: { water: true },
          spawnKind: 'petal_raft',
          spawnLabel: '花筏',
          spawnCaps: ['surface', 'organic', 'material', 'dispersible'],
          spawnV: {
            petals: 4,
            dispersed: false,
          },
          spawnLimits: {
            petals: 40,
          },
          costQuantity: 'petals',
          costAmount: 4,
          minSourceAmount: 4,
          mergeIntoExistingKind: true,
        },
      });
    }

    return {
      blueprintId: bpId,
      sourceDescription: desc,
      entities: [
        {
          localKey: 'tree_1',
          label: desc,
          kind: /梅|plum/i.test(desc)
            ? 'plum_tree'
            : /桃树|peach/i.test(desc)
              ? 'peach_tree'
              : 'cherry_tree',
          caps: ['flora', 'anchor', 'protectable'],
          precision: 'P2',
          v,
          limits: {
            bud_vitality: 100,
            frost_shield: 3,
            petals: 40,
          },
          tags: isWinterOrFreeze ? ['winter_planted'] : ['temperate_flora'],
        },
      ],
      relations: [{ kind: 'at', from: 'tree_1', to: input.placeId }],
      processes,
      newAffordances: [
        'observe',
        'inspect',
        'wrapProtect',
        ...(waterPlace ? ['collectSample', 'disperse'] : []),
      ],
      gaps: [
        { field: 'profile.standingHeightCm', reason: '描述未给定树高与树冠幅径，保留未知' },
        { field: 'treeAgeYears', reason: '描述未给定树龄与根系深浅，保留未知' },
      ],
      compilerMode: 'template',
    };
  }

  // 2a. Traversable Paths / Trails / Boardwalks (`小径` / `海岸小径` / `步道` / `trail` / `path`)
  if (
    /小径|路径|步道|小路|海岸小径|林间小道|堤路|trail|path|footpath|boardwalk|lane|roadway/i.test(
      target
    )
  ) {
    const relations: Array<{ kind: RelationKind; from: string; to: string }> = [
      { kind: 'at', from: 'trail_1', to: input.placeId },
      { kind: 'adjacent', from: input.placeId, to: 'trail_1' },
      { kind: 'adjacent', from: 'trail_1', to: input.placeId },
    ];
    return {
      blueprintId: bpId,
      sourceDescription: desc,
      entities: [
        {
          localKey: 'trail_1',
          label: desc,
          kind: 'trail',
          caps: ['place', 'trail', 'connector', 'anchor', 'surface'],
          precision: 'P2',
          v: {
            water: 0,
            surface_wet: false,
            outdoor: true,
            seat: 'flat',
            area: 16,
            limit: 300,
          },
          limits: {
            water: 10,
            load: 300,
          },
          tags: ['traversable_trail'],
        },
      ],
      relations,
      routes: [
        {
          from: input.placeId,
          to: 'trail_1',
          bidirectional: true,
          travelTicks: 5,
        },
      ],
      processes: [
        {
          id: `${bpId}_rain_puddle`,
          kind: 'equilibrate',
          subjectId: 'trail_1',
          quantity: 'water',
          targetValue: 6,
          ratePerStep: 2,
          intervalTicks: 15,
          conservationSource: 'ambient_rain',
          ambientCondition: {
            weatherIn: ['rain'],
            unshelteredOnly: true,
          },
        },
        {
          id: `${bpId}_puddle_dry`,
          kind: 'equilibrate',
          subjectId: 'trail_1',
          quantity: 'water',
          targetValue: 0,
          ratePerStep: 1,
          intervalTicks: 60,
          ambientCondition: {
            weatherIn: ['clear', 'breeze', 'overcast'],
          },
        },
        {
          id: `${bpId}_wet_surface`,
          kind: 'bifurcate',
          subjectId: 'trail_1',
          watchQuantity: 'water',
          operator: '>=',
          threshold: 2,
          consequenceTier: 'L1',
          oncePerThreshold: true,
          latchField: 'surface_wet',
          transition: {
            patchV: {
              surface_wet: true,
            },
            addTags: ['wet_ground'],
            emitTopic: 'trail_wet_surface',
          },
        },
      ],
      traceEmitters: [
        {
          traceKind: 'footprint',
          label: '湿漉漉的鞋印',
          topic: 'footprint',
          aspect: 'trail_trace',
          minWater: 1,
          ttlTicks: 720,
        },
      ],
      newAffordances: ['move', 'observe', 'inspect', 'place'],
      gaps: [
        { field: 'lengthM', reason: '描述未给定小径全长与坡度，保留未知' },
        { field: 'pavingMaterial', reason: '描述未指定路面石子或泥土材质，保留未知' },
      ],
      compilerMode: 'template',
    };
  }

  // 2b. Fixed Landmarks / Towers / Lighthouses (`灯塔` / `钟楼` / `凉亭` / `lighthouse` / `landmark`)
  if (
    /灯塔|钟楼|水塔|石塔|瞭望台|凉亭|亭|雕像|纪念碑|码头|lighthouse|tower|beacon|pavilion|monument|landmark/i.test(
      target
    )
  ) {
    const isLighthouse = /灯塔|lighthouse|beacon/i.test(target);
    return {
      blueprintId: bpId,
      sourceDescription: desc,
      entities: [
        {
          localKey: 'landmark_1',
          label: desc,
          kind: isLighthouse ? 'lighthouse' : 'landmark',
          caps: ['anchor', 'landmark', 'shelter'],
          precision: 'P2',
          v: {
            beacon_lux: 20,
            visibility_range_m: 120,
            outdoor: true,
            beacon_lit: false,
          },
          limits: {
            beacon_lux: 100,
            visibility_range_m: 2000,
          },
          tags: [isLighthouse ? 'coastal_beacon' : 'fixed_landmark'],
        },
      ],
      customQuantities: [
        {
          name: 'beacon_lux',
          unit: 'lx',
          kind: 'intensity',
          conserved: false,
          min: 0,
          max: 100,
        },
        {
          name: 'visibility_range_m',
          unit: 'm',
          kind: 'intensity',
          conserved: false,
          min: 0,
          max: 2000,
        },
      ],
      relations: [{ kind: 'at', from: 'landmark_1', to: input.placeId }],
      processes: [
        {
          id: `${bpId}_beacon_power`,
          kind: 'equilibrate',
          subjectId: 'landmark_1',
          quantity: 'beacon_lux',
          targetValue: 85,
          ratePerStep: 20,
          intervalTicks: 60,
          ambientCondition: {
            weatherIn: ['rain', 'overcast', 'frost'],
          },
        },
        {
          id: `${bpId}_beacon_lit`,
          kind: 'bifurcate',
          subjectId: 'landmark_1',
          watchQuantity: 'beacon_lux',
          operator: '>=',
          threshold: 60,
          consequenceTier: 'L1',
          oncePerThreshold: true,
          latchField: 'beacon_lit',
          transition: {
            patchV: {
              beacon_lit: true,
              visibility_range_m: 800,
            },
            addTags: ['beacon_active'],
            emitTopic: 'landmark_beacon_lit',
          },
        },
      ],
      newAffordances: ['observe', 'inspect', 'wait'],
      gaps: [
        { field: 'profile.heightAbovePlaneCm', reason: '描述未指定建筑精确高度，保留未知' },
        { field: 'builtYear', reason: '描述未给定修建年份与维护记录，保留未知' },
      ],
      compilerMode: 'template',
    };
  }

  // 2c. Living Creatures / Animals (`流浪猫` / `猫` / `狗` / `海鸥` / `cat` / `creature`)
  if (
    /流浪猫|小猫|花猫|猫|小狗|狗|犬|水鸟|海鸥|鸥|鸭|鹅|兔|松鼠|鹿|狐|cat|stray|dog|bird|duck|rabbit|squirrel|animal|creature/i.test(
      target
    )
  ) {
    const kind = /猫|cat/i.test(target)
      ? 'stray_cat'
      : /狗|犬|dog/i.test(target)
        ? 'stray_dog'
        : /鸟|鸥|鸭|鹅|bird|duck/i.test(target)
          ? 'waterbird'
          : 'creature';
    const routines: RoutineWindow[] = [
      {
        id: `${bpId}_creature_roam`,
        actorId: 'creature_1',
        startMinuteOfDay: 420,
        endMinuteOfDay: 1140,
        targetPlaceId: input.placeId,
        preferredOps: ['observe', 'wait'],
        intervalTicks: 90,
      },
    ];
    return {
      blueprintId: bpId,
      sourceDescription: desc,
      entities: [
        {
          localKey: 'creature_1',
          label: desc,
          kind,
          caps: ['creature', 'routine', 'organic'],
          precision: 'P2',
          v: {
            affinity: 25,
            hunger: 30,
            mass: 4,
            shy: true,
            friendly: false,
          },
          limits: {
            affinity: 100,
            hunger: 100,
          },
          tags: ['living_creature'],
          attention: {
            interests: ['food', 'weather', 'movement'],
            bandwidth: 2,
          },
        },
      ],
      customQuantities: [
        {
          name: 'affinity',
          unit: 'pt',
          kind: 'intensity',
          conserved: false,
          min: 0,
          max: 100,
        },
        {
          name: 'hunger',
          unit: 'pt',
          kind: 'intensity',
          conserved: false,
          min: 0,
          max: 100,
        },
      ],
      relations: [{ kind: 'at', from: 'creature_1', to: input.placeId }],
      processes: [
        {
          id: `${bpId}_creature_hunger`,
          kind: 'metabolism',
          subjectId: 'creature_1',
          quantity: 'hunger',
          deltaPerCycle: 5,
          intervalTicks: 180,
          clampToLimits: true,
        },
        {
          id: `${bpId}_creature_trust`,
          kind: 'bifurcate',
          subjectId: 'creature_1',
          watchQuantity: 'affinity',
          operator: '>=',
          threshold: 60,
          consequenceTier: 'L1',
          oncePerThreshold: true,
          latchField: 'friendly',
          transition: {
            patchV: {
              friendly: true,
              shy: false,
            },
            addTags: ['approaches_people'],
            emitTopic: 'creature_warmed_up',
          },
        },
      ],
      routines,
      newAffordances: ['observe', 'inspect', 'wait'],
      gaps: [
        { field: 'coatPattern', reason: '描述未指定毛色与花纹细节，保留未知' },
        { field: 'homeDen', reason: '描述未指定夜间栖息窝点，保留未知' },
      ],
      compilerMode: 'template',
    };
  }

  // 2d. Fixed Benches / Seats (`长椅` / `木椅` / `石凳` / `bench` / `seat`)
  if (/长椅|木椅|石凳|座椅|凉椅|长凳|bench|seat|pew/i.test(target)) {
    return {
      blueprintId: bpId,
      sourceDescription: desc,
      entities: [
        {
          localKey: 'bench_1',
          label: desc,
          kind: 'bench',
          caps: ['surface', 'anchor', 'rigid'],
          precision: 'P2',
          v: {
            seat: 'flat',
            area: 6,
            limit: 200,
            outdoor: true,
          },
          limits: {
            load: 200,
          },
          tags: ['fixed_seat'],
        },
      ],
      relations: [{ kind: 'at', from: 'bench_1', to: input.placeId }],
      processes: [],
      newAffordances: ['place', 'inspect', 'observe'],
      gaps: [
        { field: 'profile.heightAbovePlaneCm', reason: '描述未指明椅面离地高度，保留未知' },
        { field: 'woodFinish', reason: '描述未指定漆面颜色与磨损程度，保留未知' },
      ],
      compilerMode: 'template',
    };
  }

  // 3. Shop / Bookstore / Venue (`书店` / `小店` / `茶铺` / `画材` / `bookstore` / `shop`)
  if (/书店|旧书铺|小店|茶铺|茶室|画材|杂货|花店|咖啡|商铺|bookstore|shop|teahouse|cafe|store/i.test(target)) {
    const kind = /书店|书铺|bookstore/i.test(target)
      ? 'bookstore'
      : /茶|teahouse/i.test(target)
        ? 'teahouse'
        : /画材/i.test(target)
          ? 'art_shop'
          : 'local_shop';

    return {
      blueprintId: bpId,
      sourceDescription: desc,
      entities: [
        {
          localKey: 'shop_1',
          label: desc,
          kind,
          caps: ['station', 'surface', 'market', 'anchor'],
          precision: 'P2',
          v: {
            viability: 60,
            units: 12,
            area: 10,
            limit: 50,
            seat: 'flat',
          },
          limits: {
            viability: 100,
            units: 50,
            load: 50,
          },
          tags: ['commercial_venue'],
        },
      ],
      relations: [{ kind: 'at', from: 'shop_1', to: input.placeId }],
      processes: [
        {
          id: `${bpId}_shop_upkeep`,
          kind: 'metabolism',
          subjectId: 'shop_1',
          quantity: 'viability',
          deltaPerCycle: -3,
          intervalTicks: 360,
          clampToLimits: true,
        },
        {
          id: `${bpId}_shop_closure`,
          kind: 'bifurcate',
          subjectId: 'shop_1',
          watchQuantity: 'viability',
          operator: '<=',
          threshold: 0,
          consequenceTier: 'L2',
          oncePerThreshold: true,
          transition: {
            setLifecycle: 'retired',
            fossilize: true,
            addTags: ['closed_shop'],
            emitTopic: 'shop_closed',
          },
          fallbackL2Transition: {
            setLifecycle: 'dormant',
            addTags: ['shortened_hours'],
            emitTopic: 'shop_reduced_hours',
          },
        },
        {
          id: `${bpId}_shop_thriving`,
          kind: 'bifurcate',
          subjectId: 'shop_1',
          watchQuantity: 'viability',
          operator: '>=',
          threshold: 85,
          consequenceTier: 'L1',
          oncePerThreshold: true,
          transition: {
            addTags: ['community_venue'],
            emitTopic: 'community_hub_ready',
          },
        },
      ],
      newAffordances: ['visitStation', 'inspect', 'borrow', 'giveBack'],
      gaps: [
        { field: 'door_color', reason: '描述未指定门面与招牌配色，留待现场观察或画室提案' },
        { field: 'floorAreaSqm', reason: '描述未指定室内精确坪数与座位布局' },
      ],
      compilerMode: 'template',
    };
  }

  // 4. Angler / Passerby / Modern Coastal University-Town Resident
  if (
    isPersonElementDescription(target) ||
    /钓|渔|画师|旅人|游人|行人|老伯|摊主|angler|fisherman|painter|traveler|passerby/i.test(target)
  ) {
    const isAngler = /钓|渔|angler|fisherman/i.test(target);
    const isPainter = /画师|painter/i.test(target);
    const isLegacyPasserby = isAngler || isPainter || /旅人|游人|行人|老伯|摊主|passerby|traveler/i.test(target);
    const identityAnchor =
      input.sampledLifeAnchor ??
      sampleOrthogonalLifeAnchor(input.existingCharacters ?? [], {
        seed: bpId,
        placeId: input.placeId,
        placeTraits: input.placeTraits,
        season: input.calendar.season,
        description: desc,
      });

    const kind = isAngler
      ? 'angler'
      : isPainter
        ? 'sketch_painter'
        : isLegacyPasserby
          ? 'passerby'
          : identityAnchor.livelihoodId;
    const routines: RoutineWindow[] = [
      {
        id: `${bpId}_routine`,
        actorId: 'resident_1',
        startMinuteOfDay: 360,
        endMinuteOfDay: 720,
        targetPlaceId: input.placeId,
        preferredOps: ['observe', 'wait', 'chat'],
        intervalTicks: 60,
      },
    ];

    const residentEntity: PotentialBlueprint['entities'][number] = {
      localKey: 'resident_1',
      label: desc,
      kind,
      caps: ['person', 'routine'],
      precision: 'P2',
      v: {
        enthusiasm: 50,
      },
      limits: {
        enthusiasm: 100,
      },
      tags: isAngler
        ? ['skill:fishing', `livelihood:${identityAnchor.livelihoodId}`]
        : isLegacyPasserby
          ? ['skill:sketching', 'skill:fishing', `livelihood:${identityAnchor.livelihoodId}`]
          : [`livelihood:${identityAnchor.livelihoodId}`, `cohort:${identityAnchor.ageCohort}`],
      profile: {
        standingHeightCm: identityAnchor.visual.somaticAndPose.standingHeightCm,
        heightBasis: `anchor:${identityAnchor.livelihoodId}`,
      },
      attention: {
        interests: isAngler
          ? ['water_surface', 'fish', 'weather']
          : ['weather', 'local_craft', 'water_surface'],
        bandwidth: 2,
      },
      identityAnchor,
    };

    const entities: PotentialBlueprint['entities'] = [residentEntity];
    const relations: PotentialBlueprint['relations'] = [
      { kind: 'at', from: 'resident_1', to: input.placeId },
    ];

    if (isLegacyPasserby) {
      entities.push({
        localKey: 'folding_stool_1',
        label: '折凳',
        kind: 'folding_stool',
        caps: ['portable', 'surface', 'rigid'],
        precision: 'P2',
        v: {
          mass: 1,
          area: 2,
          limit: 15,
          seat: 'flat',
        },
        limits: {
          load: 15,
        },
      });
      relations.push(
        { kind: 'at', from: 'folding_stool_1', to: input.placeId },
        { kind: 'owner', from: 'folding_stool_1', to: 'resident_1' }
      );
    }

    return {
      blueprintId: bpId,
      sourceDescription: desc,
      entities,
      relations,
      processes: [
        {
          id: `${bpId}_enthusiasm_drift`,
          kind: 'metabolism',
          subjectId: 'resident_1',
          quantity: 'enthusiasm',
          deltaPerCycle: -5,
          intervalTicks: 720,
          clampToLimits: true,
        },
        {
          id: `${bpId}_spot_departure`,
          kind: 'bifurcate',
          subjectId: 'resident_1',
          watchQuantity: 'enthusiasm',
          operator: '<=',
          threshold: 10,
          consequenceTier: 'L2',
          oncePerThreshold: true,
          transition: {
            setLifecycle: 'retired',
            fossilize: true,
            addTags: ['left_spot'],
            emitTopic: 'resident_departed',
          },
          fallbackL2Transition: {
            setLifecycle: 'dormant',
            addTags: ['paused_visits'],
            emitTopic: 'resident_paused',
          },
        },
      ],
      routines,
      newAffordances: isLegacyPasserby
        ? ['chat', 'borrow', 'giveBack', 'teach_fishing', 'teach']
        : ['chat', 'observe', 'borrow', 'giveBack'],
      gaps: [
        { field: 'profile.dominantHand', reason: '描述未指定惯用手细节，保留未知' },
        { field: 'homePlaceId', reason: '描述未指定该居民常住点，仅登记日常出没点' },
      ],
      compilerMode: 'template',
    };
  }

  // 4a. Bridge / Connector (`木桥` / `桥` / `栈道` / `bridge`)
  if (/木桥|石桥|便桥|桥|栈道|连廊|渡口|bridge|footbridge|connector/i.test(target)) {
    const relations: Array<{ kind: RelationKind; from: string; to: string }> = [
      { kind: 'at', from: 'bridge_1', to: input.placeId },
      { kind: 'adjacent', from: input.placeId, to: 'bridge_1' },
      { kind: 'adjacent', from: 'bridge_1', to: input.placeId },
    ];
    const routes = [
      {
        from: input.placeId,
        to: 'bridge_1',
        bidirectional: true,
        travelTicks: 2,
      },
    ];
    if (input.adjacentPlaces.length > 0) {
      const otherId = input.adjacentPlaces[0].id;
      relations.push(
        { kind: 'adjacent', from: 'bridge_1', to: otherId },
        { kind: 'adjacent', from: otherId, to: 'bridge_1' }
      );
      routes.push({
        from: 'bridge_1',
        to: otherId,
        bidirectional: true,
        travelTicks: 2,
      });
    }
    return {
      blueprintId: bpId,
      sourceDescription: desc,
      entities: [
        {
          localKey: 'bridge_1',
          label: desc,
          kind: 'bridge',
          caps: ['place', 'connector', 'surface', 'anchor', 'rigid'],
          precision: 'P2',
          v: {
            seat: 'flat',
            area: 12,
            limit: 200,
          },
          limits: {
            load: 200,
          },
        },
      ],
      relations,
      routes,
      processes: [],
      newAffordances: ['move', 'observe', 'place', 'inspect'],
      gaps: [
        { field: 'spanM', reason: '描述未提供桥跨长度与桥宽米数，保留未知' },
        { field: 'clearanceAboveWaterCm', reason: '描述未提供桥面距水面净空高度，保留未知' },
      ],
      compilerMode: 'template',
    };
  }

  // 4b. Shelter / Frost Straw Mat (`草席` / `护树草帘` / `雨棚`)
  if (/草席|护树草帘|草帘|防霜|麻袋片|雨棚|遮雨布|straw|mat|shelter|tarp/i.test(target)) {
    return {
      blueprintId: bpId,
      sourceDescription: desc,
      entities: [
        {
          localKey: 'shelter_1',
          label: desc,
          kind: 'frost_mat',
          caps: ['portable', 'shelter', 'material', 'organic'],
          precision: 'P2',
          v: {
            mass: 1,
            area: 2,
            frost_shield: 1,
          },
          limits: {
            frost_shield: 3,
          },
        },
      ],
      relations: [{ kind: 'at', from: 'shelter_1', to: input.placeId }],
      processes: [],
      newAffordances: ['take', 'place', 'wrapProtect'],
      gaps: [
        { field: 'dimensionsCm', reason: '描述未给定展开尺寸与厚度，保留未知' },
      ],
      compilerMode: 'template',
    };
  }

  // 4c. Furniture / Support (`长板` / `木马` / `画架` / `桌`)
  if (/长板|木板|隔板|木马|画架|支架|长桌|桌子|工作台|书架|board|plank|easel|sawhorse|trestle|table/i.test(target)) {
    const isPairedSupport = /木马|画架|支架|easel|sawhorse|trestle/i.test(target);
    const isBoard = /长板|木板|隔板|board|plank/i.test(target);

    const caps: CapabilityName[] = isPairedSupport
      ? ['portable', 'surface']
      : isBoard
        ? ['portable', 'surface', 'rigid']
        : ['surface', 'anchor', 'rigid'];

    const v: Record<string, ScalarValue> = isPairedSupport
      ? { mass: 2, area: 2, limit: 6, seat: 'paired' }
      : isBoard
        ? { mass: 2, area: 4, limit: 10, seat: 'flat' }
        : { area: 6, limit: 25, seat: 'flat' };

    const loadLimit = typeof v.limit === 'number' ? v.limit : 10;

    return {
      blueprintId: bpId,
      sourceDescription: desc,
      entities: [
        {
          localKey: 'support_1',
          label: desc,
          kind: isPairedSupport ? 'easel' : isBoard ? 'board' : 'table',
          caps,
          precision: 'P2',
          v,
          limits: { load: loadLimit },
        },
      ],
      relations: [{ kind: 'at', from: 'support_1', to: input.placeId }],
      processes: [],
      newAffordances: caps.includes('portable')
        ? ['take', 'place', 'borrow', 'giveBack']
        : ['place', 'inspect'],
      gaps: [
        { field: 'profile.standingHeightCm', reason: '描述未指明支撑面离地高度与精确材质' },
      ],
      compilerMode: 'template',
    };
  }

  // 4d. Vessel (`茶壶` / `杯` / `水壶` / `桶`)
  if (/茶壶|水壶|壶|茶杯|杯|碗|水桶|瓶|teapot|kettle|cup|mug|bowl|bucket|vessel/i.test(target)) {
    const isSmall = /茶杯|杯|碗|cup|mug|bowl/i.test(target);
    const hasLid = /茶壶|水壶|壶|瓶|teapot|kettle/i.test(target);
    const caps: CapabilityName[] = hasLid
      ? ['portable', 'vessel', 'liquid', 'closable']
      : ['portable', 'vessel', 'liquid'];

    return {
      blueprintId: bpId,
      sourceDescription: desc,
      entities: [
        {
          localKey: 'vessel_1',
          label: desc,
          kind: isSmall ? 'cup' : 'teapot',
          caps,
          precision: 'P2',
          v: {
            mass: 1,
            area: 1,
            water: 0,
            solute: 0,
            warmth: Math.round(input.ambient.temperatureC),
            ...(hasLid ? { opened: false } : {}),
          },
          limits: {
            water: isSmall ? 3 : 10,
            solute: isSmall ? 6 : 20,
            warmth: 100,
          },
        },
      ],
      relations: [{ kind: 'at', from: 'vessel_1', to: input.placeId }],
      processes: [],
      newAffordances: hasLid
        ? ['take', 'place', 'open', 'close']
        : ['take', 'place'],
      gaps: [
        { field: 'volumeMl', reason: '描述未给定毫升刻度与器壁材质，采用常规日用单位容量上限' },
      ],
      compilerMode: 'template',
    };
  }

  // 4e. Pouch / Catcher / Box (`纸袋` / `篮` / `网兜` / `木盒`)
  if (/纸袋|布袋|袋|竹篮|篮|网兜|盒|匣|箱|bag|pouch|basket|net|box/i.test(target)) {
    const isBox = /盒|匣|箱|box/i.test(target);
    const caps: CapabilityName[] = isBox
      ? ['portable', 'closable', 'vessel']
      : ['portable', 'pouch', 'catcher'];

    return {
      blueprintId: bpId,
      sourceDescription: desc,
      entities: [
        {
          localKey: 'container_1',
          label: desc,
          kind: isBox ? 'box' : 'bag',
          caps,
          precision: 'P2',
          v: {
            mass: isBox ? 1 : 0,
            area: 1,
            ...(isBox ? { opened: false } : {}),
          },
          limits: {},
        },
      ],
      relations: [{ kind: 'at', from: 'container_1', to: input.placeId }],
      processes: [],
      newAffordances: isBox
        ? ['take', 'place', 'open', 'close', 'putInside']
        : ['take', 'place', 'putInside', 'collectSample'],
      gaps: [
        { field: 'dimensionsCm', reason: '描述未指明袋体尺寸与封口形制，保留未知' },
      ],
      compilerMode: 'template',
    };
  }

  return null;
}

/**
 * Deterministic physical-archetype template compiler (`compileWithTemplates`):
 * Maps neutral `CompileInput` descriptions into orthogonal capabilities, quantities,
 * declarative `ProcessSpec`s, routines, affordances, and explicit `gaps` without
 * protagonist bias or free conserved stock fabrication.
 */
export function compileWithTemplates(input: CompileInput): PotentialBlueprint {
  assertNeutralCompileInput(input);
  const desc = input.elementDescription.trim();
  const bpId = deriveBlueprintId(input);
  const subjectPhrase = extractSubjectPhrase(desc);

  const matched =
    compileMatchedArchetype(subjectPhrase, desc, input, bpId) ??
    (subjectPhrase !== desc ? compileMatchedArchetype(desc, desc, input, bpId) : null);
  if (matched) {
    return matched;
  }

  // Conservative physical fallback: records gaps instead of guessing hidden capabilities
  return {
    blueprintId: bpId,
    sourceDescription: desc,
    entities: [
      {
        localKey: 'item_1',
        label: desc,
        kind: 'physical_item',
        caps: ['portable', 'material'],
        precision: 'P2',
        v: copy({ mass: 1, area: 1 }),
        limits: {},
      },
    ],
    relations: [{ kind: 'at', from: 'item_1', to: input.placeId }],
    processes: [],
    newAffordances: ['inspect', 'take', 'place'],
    gaps: [
      { field: 'caps', reason: '描述未提供专门物性特征，仅赋予基础可携物理材质，不猜测附加机能' },
      { field: 'dimensionsCm', reason: '描述未提供几何尺寸与重量，保留未知' },
    ],
    compilerMode: 'template',
  };
}
