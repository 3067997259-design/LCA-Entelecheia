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
export * from './models/index.ts';
export * from './bridges/index.ts';
export {
  RIVER_BEND_BRUSH_PRESETS,
  HANAIKADA_DAY13_1300,
  WorkbenchApiError,
  createRiverBendSession,
  createRiverBendHanaikadaWorld,
  buildWorkbenchStateView,
  startWorkbenchServer,
  runWorkbenchProbe,
} from './workbench/index.ts';
export type {
  HanaikadaWorldOptions,
  HanaikadaWorldHandle,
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
  Season,
  Tick,
} from './types.ts';
import { Draft, location } from './kernel/index.ts';
import {
  DEFAULT_CAUSAL_WHITELIST,
  getAmbientField,
  getCalendarAt,
  getConsequencePolicy,
  setWeather,
} from './registry/index.ts';
import { World, type WorldOptions } from './simulation/index.ts';
import { sliceForDecision } from './epistemic/index.ts';
import { PotentialCompiler, type CompileOptions, type CompileResult } from './compiler/index.ts';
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
          this.gateway,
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
    return this.world.advance(
      targetAt,
      this.createM2Driver({ confirmedByUser: options.confirmedByUser }),
      {
        fastForwardQuietIntervals: options.fastForwardQuietIntervals,
        isOfflineCatchup: options.isOfflineCatchup,
      }
    );
  }

  actorLocation(actorId: EntityId): EntityId | null {
    const probe = new Draft(this.world.tables, this.world.now, 'probe:loc');
    return location(probe, actorId);
  }
}
