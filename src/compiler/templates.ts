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

  // 1. Flowering / Deciduous Tree (`樱` / `花树` / `梅` / `桃树` / `cherry` / `tree`)
  if (/樱|花树|梅|桃树|杏树|海棠|柳树|树|cherry|plum|peach|blossom|tree/i.test(desc)) {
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

    // Spring bloom metabolism on non-conserved `bud_vitality`
    processes.push({
      id: `${bpId}_spring_bloom`,
      kind: 'metabolism',
      subjectId: 'tree_1',
      quantity: 'bud_vitality',
      deltaPerCycle: 10,
      intervalTicks: 120,
      seasonFilter: ['spring'],
      clampToLimits: true,
    });

    processes.push({
      id: `${bpId}_bloom_ready`,
      kind: 'bifurcate',
      subjectId: 'tree_1',
      watchQuantity: 'bud_vitality',
      operator: '>=',
      threshold: 75,
      consequenceTier: 'L1',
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
          spawnKind: 'petal_raft',
          spawnLabel: '花筏',
          spawnCaps: ['surface', 'organic', 'material'],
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
          caps: ['flora', 'anchor'],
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

  // 2. Shop / Bookstore / Venue (`书店` / `小店` / `茶铺` / `画材` / `bookstore` / `shop`)
  if (/书店|旧书铺|小店|茶铺|茶室|画材|杂货|花店|咖啡|商铺|bookstore|shop|teahouse|cafe|store/i.test(desc)) {
    const kind = /书店|书铺|bookstore/i.test(desc)
      ? 'bookstore'
      : /茶|teahouse/i.test(desc)
        ? 'teahouse'
        : /画材/i.test(desc)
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

  // 3. Angler / Passerby / Resident (`钓` / `渔` / `画师` / `旅人` / `angler` / `fisherman`)
  if (/钓|渔|画师|旅人|游人|行人|老伯|摊主|angler|fisherman|painter|traveler|passerby/i.test(desc)) {
    const isAngler = /钓|渔|angler|fisherman/i.test(desc);
    const kind = isAngler
      ? 'angler'
      : /画师|painter/i.test(desc)
        ? 'sketch_painter'
        : 'passerby';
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

    return {
      blueprintId: bpId,
      sourceDescription: desc,
      entities: [
        {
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
          tags: isAngler ? ['skill:fishing'] : ['skill:sketching', 'skill:fishing'],
          attention: {
            interests: isAngler
              ? ['water_surface', 'fish', 'weather']
              : ['color', 'flora', 'water_surface'],
            bandwidth: 2,
          },
        },
        {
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
        },
      ],
      relations: [
        { kind: 'at', from: 'resident_1', to: input.placeId },
        { kind: 'at', from: 'folding_stool_1', to: input.placeId },
        { kind: 'owner', from: 'folding_stool_1', to: 'resident_1' },
      ],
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
      newAffordances: ['chat', 'borrow', 'giveBack', 'teach_fishing', 'teach'],
      gaps: [
        { field: 'profile.standingHeightCm', reason: '描述未指定人物身高与惯用手，保留未知' },
        { field: 'homePlaceId', reason: '描述未指定该居民常住点，仅登记当前日常出没点' },
      ],
      compilerMode: 'template',
    };
  }

  // 4a. Bridge / Connector (`木桥` / `桥` / `栈道` / `bridge`)
  if (/木桥|石桥|便桥|桥|栈道|连廊|渡口|bridge|footbridge|connector/i.test(desc)) {
    const relations: Array<{ kind: RelationKind; from: string; to: string }> = [
      { kind: 'at', from: 'bridge_1', to: input.placeId },
    ];
    if (input.adjacentPlaces.length > 0) {
      relations.push({
        kind: 'adjacent',
        from: 'bridge_1',
        to: input.adjacentPlaces[0].id,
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
          caps: ['connector', 'surface', 'anchor', 'rigid'],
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
  if (/草席|护树草帘|草帘|防霜|麻袋片|雨棚|遮雨布|straw|mat|shelter|tarp/i.test(desc)) {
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
  if (/长板|木板|隔板|木马|画架|支架|长桌|桌子|工作台|书架|board|plank|easel|sawhorse|trestle|table/i.test(desc)) {
    const isPairedSupport = /木马|画架|支架|easel|sawhorse|trestle/i.test(desc);
    const isBoard = /长板|木板|隔板|board|plank/i.test(desc);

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
  if (/茶壶|水壶|壶|茶杯|杯|碗|水桶|瓶|teapot|kettle|cup|mug|bowl|bucket|vessel/i.test(desc)) {
    const isSmall = /茶杯|杯|碗|cup|mug|bowl/i.test(desc);
    const hasLid = /茶壶|水壶|壶|瓶|teapot|kettle/i.test(desc);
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
  if (/纸袋|布袋|袋|竹篮|篮|网兜|盒|匣|箱|bag|pouch|basket|net|box/i.test(desc)) {
    const isBox = /盒|匣|箱|box/i.test(desc);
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
