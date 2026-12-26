// Unified public API for LCA-Entelecheia Core v1 (L0-L7)
export * from './types.ts';
export * from './kernel/index.ts';
export * from './registry/index.ts';
export * from './simulation/index.ts';
export {
  recordObservation,
  recordSelfAction,
  recordInferredBelief,
  recordSceneEventObservations,
  forwardHearsay,
  deduplicateObservationsByRoot,
  countIndependentRootSources,
  supersedeObservation,
  queryObservationsAt,
  extractCitedRefKey,
  normalizeCitedRefs,
  saveDraftMessage,
  listDraftMessages,
  submitMessage,
  advanceMessageDelivery,
  withdrawMessage,
  listReadableInbox,
  proposePromise,
  acknowledgePromise,
  agreePromise,
  reschedulePromise,
  fulfillPromise,
  cancelPromise,
  checkDuePromises,
  listPromisesForActor,
  recordScheduleInstance,
  updateScheduleInstance,
  listScheduleInstancesForActor,
  setCrossWallState,
  getCrossWallState,
  setAppellation,
  resolveAppellationAt,
  listAppellationsForObserver,
  atTables,
  resolveTablesAtTick,
  sliceForDecision,
  sliceForSpeech,
  sliceForNeutralLayout,
  sliceForPublicWindow,
  sliceForShot,
} from './epistemic/index.ts';
export type {
  TablesAtTick,
  DecisionViewSlice,
  SpeechViewSlice,
  NeutralLayoutViewSlice,
  PublicWindowViewSlice,
  ShotViewSlice,
  VisibleEntitySummary,
} from './epistemic/index.ts';
export * from './compiler/index.ts';
export * from './living/index.ts';
export * from './models/index.ts';
export * from './bridges/index.ts';
export {
  RIVER_BEND_BRUSH_PRESETS,
  BIOME_BRUSH_PRESETS,
  HANAIKADA_DAY13_1300,
  WorkbenchApiError,
  createRiverBendSession,
  createBiomeWorkbenchSession,
  createMinimalWorkbenchSession,
  createRiverBendHanaikadaWorld,
  advanceWorkbenchWithOptionalLiveModel,
  buildWorkbenchStateView,
  startWorkbenchServer,
  runWorkbenchProbe,
} from './workbench/index.ts';
export type {
  HanaikadaWorldOptions,
  HanaikadaWorldHandle,
  WorkbenchCartridge,
  WorkbenchSession,
  WorkbenchHooks,
  WorkbenchStateView,
} from './workbench/index.ts';

import type {
  ActionProposal,
  CompileInput,
  EntityId,
  PendingWindow,
  ScalarValue,
  ScheduledTask,
  Season,
  Tick,
} from './types.ts';
import { Draft, location } from './kernel/index.ts';
import {
  DEFAULT_CAUSAL_WHITELIST,
  getAmbientField,
  getCalendarAt,
  getConsequencePolicy,
  getPhysicsOperatorPolicy,
  setWeather,
} from './registry/index.ts';
import {
  ECOLOGY_HEARTBEAT_KEY,
  stepAutonomousEcology,
  World,
  type WorldOptions,
} from './simulation/index.ts';
import { sliceForDecision } from './epistemic/index.ts';
import {
  collectExistingCharacterAnchors,
  DEFAULT_SLICE_OF_LIFE_ONTOLOGY,
  PotentialCompiler,
  type CompileOptions,
  type CompileResult,
} from './compiler/index.ts';
import { ModelGateway, runM2Decision } from './models/index.ts';

export interface EntelecheiaRuntimeOptions extends WorldOptions {
  gateway?: ModelGateway;
  startSeason?: Season;
}

/**
 * High-level runtime facade connecting L0-L2 `World`, L3 `Epistemic` view slicers,
 * L4 `PotentialCompiler`, and L5 `ModelGateway` (`M1-M6`) without hardcoding any story scenario.
 */
export class EntelecheiaRuntime {
  readonly world: World;
  readonly compiler: PotentialCompiler;
  readonly gateway: ModelGateway;
  readonly startSeason: Season;

  constructor(options: EntelecheiaRuntimeOptions = {}) {
    this.world = new World(options);
    this.gateway = options.gateway ?? new ModelGateway({ mode: 'offline' });
    this.compiler = new PotentialCompiler({ gateway: this.gateway });
    this.startSeason = options.startSeason ?? 'spring';
    if (options.startSeason) {
      this.world.mutate('runtime-init-season', (draft) => {
        setWeather(draft, { season: this.startSeason });
      });
    }
  }

  buildCompileInput(placeId: EntityId, elementDescription: string): CompileInput {
    const tables = this.world.tables;
    const now = this.world.now;
    const probe = new Draft(tables, now, `probe:compile:${now}`);
    const place = probe.entity(placeId);
    const adjIds = new Set<EntityId>();
    for (const r of probe.links('adjacent', placeId, null)) adjIds.add(r.to);
    for (const r of probe.links('adjacent', null, placeId)) adjIds.add(r.from);

    const adjacentPlaces = [...adjIds]
      .filter((id) => id !== placeId)
      .map((id) => {
        const adjEnt = probe.entity(id);
        return {
          id,
          label: adjEnt?.label ?? id,
          traits: (adjEnt?.v ?? {}) as Record<string, ScalarValue>,
        };
      });

    return {
      elementDescription,
      placeId,
      placeLabel: place?.label ?? placeId,
      placeTraits: (place?.v ?? {}) as Record<string, ScalarValue>,
      adjacentPlaces,
      calendar: getCalendarAt(tables, now, this.startSeason),
      ambient: getAmbientField(tables, now),
      registeredQuantities: this.world.quantityRegistry.list(),
      consequenceCeiling: getConsequencePolicy(tables).ceiling,
      causalWhitelist: [...DEFAULT_CAUSAL_WHITELIST],
      existingCharacters: collectExistingCharacterAnchors(tables),
      ontology: DEFAULT_SLICE_OF_LIFE_ONTOLOGY,
      allowCustomPhysicsAst: getPhysicsOperatorPolicy(tables).allowCustomPhysicsAst,
    };
  }

  async drawAndGrant(
    placeId: EntityId,
    elementDescription: string,
    options: CompileOptions = {}
  ): Promise<{
    compiled: CompileResult;
    granted: ReturnType<World['grantBlueprint']>;
  }> {
    const input = this.buildCompileInput(placeId, elementDescription);
    const compiled = await this.compiler.compile(input, options);
    const granted = this.world.grantBlueprint(compiled.blueprint, placeId);
    return { compiled, granted };
  }

  createM2Driver(options: { confirmedByUser?: boolean } = {}) {
    return this.m2Driver(this.gateway, options);
  }

  private m2Driver(gateway: ModelGateway, options: { confirmedByUser?: boolean }) {
    return async (windows: PendingWindow[]): Promise<ActionProposal[]> => {
      const proposals: ActionProposal[] = [];
      const ceiling = getConsequencePolicy(this.world.tables).ceiling;
      const cal = getCalendarAt(this.world.tables, this.world.now, this.startSeason);

      for (const win of windows) {
        if (!win.actorId) continue;
        const slice = sliceForDecision(this.world.tables, win.actorId, win.at, {
          worldSeed: this.world.seed,
          windowDeadlineTicks: win.deadlineTicks ?? null,
        });
        const { output } = await runM2Decision(
          {
            slice,
            availableVerbs: win.availableVerbs,
            season: cal.season,
          },
          gateway,
          {
            ceiling,
            confirmedByUser: options.confirmedByUser,
          }
        );
        proposals.push({
          windowId: win.windowId,
          actorId: win.actorId,
          op: output.op,
          args: output.args,
          reason: output.reason,
          conditionalPlan: output.conditionalPlan,
        });
      }
      return proposals;
    };
  }

  async advanceWithAgents(
    targetAt: Tick,
    options: {
      fastForwardQuietIntervals?: boolean;
      isOfflineCatchup?: boolean;
      confirmedByUser?: boolean;
    } = {}
  ) {
    // Use the same default as World.stepUntilDecision. A catch-up may still have
    // decision windows, but neither those windows nor frontier expansion may call out.
    const offline = options.isOfflineCatchup ?? Boolean(options.fastForwardQuietIntervals);
    const driver = this.m2Driver(offline ? new ModelGateway({ mode: 'offline' }) : this.gateway, {
      confirmedByUser: options.confirmedByUser,
    });
    const hasEcology =
      this.world.tables.getRecord(ECOLOGY_HEARTBEAT_KEY) !== null ||
      this.world.tables.getRecord('meta:ecologyHeartbeatPendingAt') !== null;

    if (!hasEcology) {
      return this.world.advance(targetAt, driver, {
        fastForwardQuietIntervals: options.fastForwardQuietIntervals,
        isOfflineCatchup: options.isOfflineCatchup,
      });
    }

    const settledEvents: Awaited<ReturnType<World['advance']>>['settledEvents'] = [];
    const interludeDeltas: Awaited<ReturnType<World['advance']>>['interludeDeltas'] = [];
    const adjudications: Awaited<ReturnType<World['advance']>>['adjudications'] = [];

    let guard = 0;
    while (guard < 4096) {
      guard += 1;
      const hb = this.world.tables.getRecord<ScheduledTask>(ECOLOGY_HEARTBEAT_KEY);
      const chunkTarget =
        hb && typeof hb.due === 'number' && hb.due > this.world.now && hb.due <= targetAt
          ? hb.due
          : targetAt;

      const stepRes = await this.world.advance(chunkTarget, driver, {
        fastForwardQuietIntervals: options.fastForwardQuietIntervals,
        isOfflineCatchup: options.isOfflineCatchup,
      });
      settledEvents.push(...stepRes.settledEvents);
      interludeDeltas.push(...stepRes.interludeDeltas);
      adjudications.push(...stepRes.adjudications);

      const pendingHb = this.world.tables.getRecord<Tick>('meta:ecologyHeartbeatPendingAt');
      const hasPendingFrontier = this.world.tables
        .listGroup<{ id: EntityId; tags?: string[]; v: Record<string, unknown> }>('entities:all')
        .some(
          (e) =>
            e.tags?.includes('frontier_anchor') &&
            e.v.expanded !== true &&
            this.world.tables.getRecord(`ecology:pendingFrontier:${e.id}`) !== null
        );

      if (pendingHb !== null || hasPendingFrontier) {
        await stepAutonomousEcology(this.world, this.compiler, {
          allowLlmCompile: !offline && this.gateway.mode !== 'offline',
          confirmedByUser: options.confirmedByUser,
        });
      }

      if (this.world.now >= targetAt && chunkTarget >= targetAt) {
        break;
      }
    }

    return {
      cursor: this.world.now,
      settledEvents,
      interludeDeltas,
      adjudications,
    };
  }

  actorLocation(actorId: EntityId): EntityId | null {
    const probe = new Draft(this.world.tables, this.world.now, 'probe:loc');
    return location(probe, actorId);
  }
}
