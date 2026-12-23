import type {
  BlueprintValidationResult,
  CharacterIdentityAnchor,
  ConsequenceTier,
  DeclarativeProcessKind,
  PotentialBlueprint,
  ProcessSpec,
  QuantitySpec,
  ScalarValue,
  SliceOfLifeOntology,
} from '../types.ts';
import { copy } from '../kernel/index.ts';
import { validateCustomOperatorAst } from '../registry/index.ts';
import {
  auditSliceOfLifeOntology,
  buildCharacterFeatureCode12,
  deriveHeightBucket,
  validateCharacterBandpass,
} from './character-bandpass.ts';

export interface BlueprintValidationContext {
  registeredQuantities: QuantitySpec[];
  consequenceCeiling: ConsequenceTier;
  causalWhitelist: string[];
  existingCharacters?: CharacterIdentityAnchor[];
  ontology?: SliceOfLifeOntology;
  requireCharacterIdentityAnchor?: boolean;
  allowCustomPhysicsAst?: boolean;
}

const TIER_RANK: Record<ConsequenceTier, number> = {
  L1: 1,
  L2: 2,
  L3: 3,
  L4: 4,
};

const VALID_PROCESS_KINDS = new Set<DeclarativeProcessKind>([
  'flow',
  'equilibrate',
  'metabolism',
  'bifurcate',
  'coupled_exchange',
  'spatial_diffusion',
  'wave_cycle',
  'custom_ast',
]);

// Non-conserved mechanical & categorical fields permitted on `entity.v` without QuantityRegistry entry
const MECHANICAL_OR_STATE_FIELDS = new Set<string>([
  'mass',
  'area',
  'limit',
  'seat',
  'opened',
  'privateCarry',
  'frostbitten',
  'blossoms',
  'leaves',
  'dispersed',
  'state',
  'plantedSeason',
  'travelTicks',
  'spanM',
  'enrouteTo',
  'crowdDensity',
  'crowd_p0',
  'outdoor',
  'water_body',
  'door_color',
  'surface_wet',
  'railingHeightCm',
  'rail_top_cm',
  'sampleKind',
  'sampleLabel',
  'shieldField',
  'lit',
  'footfall',
  'integrity',
  'damaged',
  'broken',
]);

const VALID_QUANTITY_KINDS = new Set<QuantitySpec['kind']>([
  'stock',
  'intensity',
  'counter',
  'categorical',
]);

const VALID_CONSERVATION_SOURCES = new Set<string>([
  'ambient_rain',
  'ambient_river',
  'ambient_reservoir',
  'ambient_atmosphere',
]);

const MECHANICAL_LIMIT_KEYS = new Set<string>(['load', 'area', 'items']);

const FORBIDDEN_CAUSAL_TOKENS = [
  'fate_graduation',
  'tag_destiny',
  'offline_estrangement',
  'protagonist_luck',
  'wish_fulfillment',
  'forced_coincidence',
  'magic_teleport',
];

function inferProcessDomainMechanisms(proc: ProcessSpec): string[] {
  if (proc.kind === 'coupled_exchange') {
    return ['coupled_exchange', 'thermal_equilibration', 'flow', 'mechanical'];
  }
  if (proc.kind === 'spatial_diffusion') {
    return ['spatial_diffusion', 'dispersion', 'water_current', 'flow'];
  }
  if (proc.kind === 'wave_cycle') {
    return ['wave_cycle', 'water_current', 'thermal_equilibration'];
  }
  if (proc.kind === 'custom_ast') {
    return ['mechanical', 'flow', 'dispersion', 'thermal_equilibration'];
  }
  const q = proc.quantity ?? proc.watchQuantity ?? '';
  if (q === 'bud_vitality' || q === 'petals') {
    return ['botanical', 'flora_metabolism', 'seasonal_bloom', 'petal_drift', 'frost_chill', 'threshold_bifurcation'];
  }
  if (q === 'warmth' || q === 'frost_shield') {
    return ['thermal', 'thermal_equilibration', 'cooling', 'warming', 'insulation'];
  }
  if (q === 'water' || q === 'solute') {
    return ['hydrological', 'flow', 'overflow', 'drainage', 'evaporation', 'drying', 'wetting'];
  }
  if (q === 'viability' || q === 'units') {
    return ['economic', 'footfall_viability', 'upkeep_drain', 'threshold_bifurcation'];
  }
  if (q === 'enthusiasm') {
    return ['routine', 'enthusiasm_drift', 'threshold_bifurcation'];
  }
  return ['mechanical', 'gravity', 'support', 'containment', 'threshold_bifurcation'];
}

function validateScalarAgainstSpec(
  label: string,
  val: ScalarValue,
  spec: QuantitySpec,
  errors: string[]
): void {
  if (val === null) return;
  if (spec.kind === 'categorical') return;
  if (typeof val !== 'number' || !Number.isFinite(val)) {
    errors.push(`quantity-type:${label}:${spec.name}`);
    return;
  }
  if (val < spec.min) {
    errors.push(`quantity-below-min:${label}:${spec.name}:${val}<${spec.min}`);
  }
  if (spec.max !== undefined && val > spec.max) {
    errors.push(`quantity-above-max:${label}:${spec.name}:${val}>${spec.max}`);
  }
}

function detectSameTickProcessCycles(processes: ProcessSpec[]): string[] {
  const cycleErrors: string[] = [];
  // Directed dependency graph over state variables `subject::field`
  const adj = new Map<string, Set<string>>();
  const addEdge = (fromNode: string, toNode: string): void => {
    let set = adj.get(fromNode);
    if (!set) {
      set = new Set<string>();
      adj.set(fromNode, set);
    }
    set.add(toNode);
  };

  // Track un-gated same-tick flows between subjects for flow cycle checks
  for (const proc of processes) {
    const subj = proc.subjectId ?? `cap:${proc.subjectCap ?? '*'}`;
    const reads: string[] = [];
    const writes: string[] = [];

    if (proc.gate?.field) {
      reads.push(`${subj}::${proc.gate.field}`);
    }

    if (proc.kind === 'flow') {
      if (proc.quantity) {
        const target = proc.viaRelation ? `rel:${proc.viaRelation}` : `other:${proc.id}`;
        addEdge(`flow:${subj}:${proc.quantity}`, `flow:${target}:${proc.quantity}`);
        // Also check explicit reverse flow if subjectId & targetEntity exist
        reads.push(`${subj}::${proc.quantity}`);
      }
    } else if (proc.kind === 'equilibrate') {
      if (proc.quantity) {
        writes.push(`${subj}::${proc.quantity}`);
      }
    } else if (proc.kind === 'metabolism') {
      if (proc.quantity && (proc.deltaPerCycle ?? 0) !== 0) {
        writes.push(`${subj}::${proc.quantity}`);
      }
      if (proc.spawn) {
        reads.push(`${subj}::${proc.spawn.costQuantity}`);
        writes.push(`${subj}::${proc.spawn.costQuantity}`);
        const spawnTarget = proc.spawn.targetEntity ?? proc.spawn.spawnKind;
        for (const k of Object.keys(proc.spawn.spawnV)) {
          writes.push(`${spawnTarget}::${k}`);
        }
      }
    } else if (proc.kind === 'bifurcate') {
      if (proc.watchQuantity) {
        reads.push(`${subj}::${proc.watchQuantity}`);
      }
      for (const k of Object.keys(proc.transition?.patchV ?? {})) {
        writes.push(`${subj}::${k}`);
      }
      for (const k of Object.keys(proc.fallbackL2Transition?.patchV ?? {})) {
        writes.push(`${subj}::${k}`);
      }
    }

    for (const r of reads) {
      for (const w of writes) {
        if (r !== w) {
          addEdge(r, w);
        }
      }
    }
  }

  const state = new Map<string, 'visiting' | 'done'>();
  const path: string[] = [];

  const dfs = (node: string): void => {
    state.set(node, 'visiting');
    path.push(node);
    for (const next of adj.get(node) ?? []) {
      const st = state.get(next);
      if (st === 'visiting') {
        const idx = path.indexOf(next);
        const loop = [...path.slice(idx), next].join('->');
        cycleErrors.push(`cycle:process-dependency:${loop}`);
      } else if (!st) {
        dfs(next);
      }
    }
    path.pop();
    state.set(node, 'done');
  };

  for (const node of [...adj.keys()].sort()) {
    if (!state.has(node)) {
      dfs(node);
    }
  }

  return cycleErrors;
}

/**
 * Deterministic Blueprint Validator (`validateBlueprint`):
 * Verifies registered quantities & bounds, conserved stock conservation (zero free creation),
 * acyclic same-tick process dependencies, causal whitelist membership, and `ConsequenceTier`
 * ceiling compliance before `grant` commit.
 */
export function validateBlueprint(
  blueprint: PotentialBlueprint,
  context: BlueprintValidationContext
): BlueprintValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!blueprint || typeof blueprint !== 'object') {
    return { valid: false, errors: ['invalid-blueprint-object'], warnings };
  }

  if (!Array.isArray(blueprint.entities) || blueprint.entities.length === 0) {
    errors.push('empty-blueprint-entities');
  }

  const quantityMap = new Map<string, QuantitySpec>();
  for (const q of context.registeredQuantities ?? []) {
    quantityMap.set(q.name, q);
  }

  const whitelistSet = new Set<string>(context.causalWhitelist ?? []);
  const whitelistHasProcessKinds = (
    ['flow', 'equilibrate', 'metabolism', 'bifurcate'] as const
  ).every((k) => whitelistSet.has(k));
  const ceilingRank = TIER_RANK[context.consequenceCeiling] ?? TIER_RANK.L2;

  const sanitized = copy(blueprint);

  // Layer 0: Modern Slice-of-Life Ontology gate (reject supernatural / ungrounded costume crossover)
  const ontologyAudit = auditSliceOfLifeOntology(sanitized.sourceDescription ?? '', sanitized);
  if (!ontologyAudit.valid) {
    errors.push(...ontologyAudit.violations);
  }

  // P2-2: Validate and register blueprint-declared `customQuantities`
  if (sanitized.customQuantities !== undefined) {
    if (!Array.isArray(sanitized.customQuantities)) {
      errors.push('invalid-custom-quantities');
    } else {
      for (const cq of sanitized.customQuantities) {
        if (
          !cq ||
          typeof cq !== 'object' ||
          typeof cq.name !== 'string' ||
          cq.name.trim().length === 0 ||
          typeof cq.unit !== 'string' ||
          !VALID_QUANTITY_KINDS.has(cq.kind) ||
          typeof cq.conserved !== 'boolean' ||
          typeof cq.min !== 'number' ||
          !Number.isFinite(cq.min) ||
          (cq.max !== undefined &&
            (typeof cq.max !== 'number' || !Number.isFinite(cq.max) || cq.max < cq.min))
        ) {
          errors.push(`invalid-custom-quantity:${String(cq?.name ?? 'unknown')}`);
          continue;
        }
        if (FORBIDDEN_CAUSAL_TOKENS.some((bad) => cq.name.includes(bad))) {
          errors.push(`forbidden-causal-quantity:${cq.name}`);
          continue;
        }
        if (cq.conserved && cq.kind !== 'stock') {
          errors.push(`conservation:conserved-must-be-stock:${cq.name}`);
          continue;
        }
        if (cq.conserved && cq.min < 0) {
          errors.push(`conservation:conserved-stock-negative-min:${cq.name}`);
          continue;
        }
        const existing = quantityMap.get(cq.name);
        if (existing && existing.conserved && !cq.conserved) {
          errors.push(`conservation:cannot-weaken-conserved-quantity:${cq.name}`);
          continue;
        }
        quantityMap.set(cq.name, cq);
      }
    }
  }

  const localKeys = new Set<string>();
  const castSoFar: CharacterIdentityAnchor[] = [...(context.existingCharacters ?? [])];

  for (const ent of sanitized.entities ?? []) {
    if (!ent.localKey || typeof ent.localKey !== 'string') {
      errors.push('invalid-entity-localKey');
      continue;
    }
    if (localKeys.has(ent.localKey)) {
      errors.push(`duplicate-localKey:${ent.localKey}`);
    }
    localKeys.add(ent.localKey);

    if (!Array.isArray(ent.caps) || ent.caps.length === 0) {
      errors.push(`empty-entity-caps:${ent.localKey}`);
    }

    for (const tag of ent.tags ?? []) {
      if (FORBIDDEN_CAUSAL_TOKENS.some((bad) => tag.includes(bad))) {
        errors.push(`forbidden-causal-tag:${ent.localKey}:${tag}`);
      }
      if (tag.startsWith('causal:') && whitelistSet.size > 0) {
        const mech = tag.slice('causal:'.length);
        if (!whitelistSet.has(mech)) {
          errors.push(`causal-whitelist-rejected:${mech}`);
        }
      }
    }

    for (const [limKey, limVal] of Object.entries(ent.limits ?? {})) {
      if (typeof limVal !== 'number' || !Number.isFinite(limVal) || limVal < 0) {
        errors.push(`invalid-limit-value:${ent.localKey}:${limKey}`);
      }
      if (!MECHANICAL_LIMIT_KEYS.has(limKey) && !quantityMap.has(limKey)) {
        errors.push(`unregistered-limit-quantity:${ent.localKey}:${limKey}`);
      }
    }

    for (const [vKey, vVal] of Object.entries(ent.v ?? {})) {
      const spec = quantityMap.get(vKey);
      if (spec) {
        validateScalarAgainstSpec(ent.localKey, vVal, spec, errors);
        const entLim = ent.limits?.[vKey];
        if (typeof vVal === 'number' && typeof entLim === 'number' && vVal > entLim) {
          errors.push(`quantity-exceeds-entity-limit:${ent.localKey}:${vKey}`);
        }
      } else if (!MECHANICAL_OR_STATE_FIELDS.has(vKey)) {
        if (typeof vVal === 'number') {
          errors.push(`unregistered-quantity:${ent.localKey}:${vKey}`);
        }
      }
    }

    // Layer 2 & 3: Anti-character-homogeneity bandpass validation for P2+ persons
    const isPersonEnt = Array.isArray(ent.caps) && ent.caps.includes('person');
    if (isPersonEnt && ent.precision !== 'P0') {
      if (ent.identityAnchor) {
        const anchor = ent.identityAnchor;
        if (anchor.visual?.somaticAndPose && !anchor.visual.somaticAndPose.heightBucket) {
          anchor.visual.somaticAndPose.heightBucket = deriveHeightBucket(
            anchor.visual.somaticAndPose.standingHeightCm
          );
        }
        if (
          anchor.personaFingerprint &&
          anchor.visual?.facialBoneAndFeatures &&
          anchor.visual?.somaticAndPose &&
          anchor.visual?.layeredAttireAndValueBlock
        ) {
          anchor.featureCode12 = buildCharacterFeatureCode12(anchor);
        }
        const bpCheck = validateCharacterBandpass(anchor, castSoFar, {
          description: sanitized.sourceDescription ?? ent.label,
        });
        if (!bpCheck.valid) {
          for (const err of bpCheck.errors) {
            errors.push(`character-bandpass:${ent.localKey}:${err}`);
          }
        } else {
          castSoFar.push(anchor);
        }
      } else if (context.requireCharacterIdentityAnchor || sanitized.compilerMode === 'llm') {
        errors.push(`missing-character-identity-anchor:${ent.localKey}`);
      }
    }
  }

  // Validate support placement relations: `on` MUST target an entity with `surface` capability
  const entityCapsByLocalKey = new Map<string, string[]>();
  for (const ent of sanitized.entities ?? []) {
    if (ent.localKey && Array.isArray(ent.caps)) {
      entityCapsByLocalKey.set(ent.localKey, ent.caps);
    }
  }
  for (const rel of sanitized.relations ?? []) {
    if (rel && rel.kind === 'on' && typeof rel.to === 'string') {
      const targetCaps = entityCapsByLocalKey.get(rel.to);
      if (targetCaps && !targetCaps.includes('surface')) {
        errors.push(`invalid-on-relation-non-surface:${String(rel.from)}->${rel.to}`);
      }
    }
  }

  // Validate processes: quantities, conservation, causal whitelist, and consequence ceiling
  for (let i = 0; i < (sanitized.processes ?? []).length; i++) {
    const proc = sanitized.processes[i];

    if (!VALID_PROCESS_KINDS.has(proc.kind)) {
      errors.push(`invalid-process-kind:${proc.id}:${String(proc.kind)}`);
      continue;
    }

    const combinedText = `${proc.id} ${proc.transition?.emitTopic ?? ''}`;
    for (const bad of FORBIDDEN_CAUSAL_TOKENS) {
      if (combinedText.includes(bad)) {
        errors.push(`forbidden-causal-mechanism:${proc.id}:${bad}`);
      }
    }

    if (whitelistSet.size > 0) {
      if (whitelistHasProcessKinds) {
        const tier1Extended =
          proc.kind === 'coupled_exchange' ||
          proc.kind === 'spatial_diffusion' ||
          proc.kind === 'wave_cycle';
        const allowedCustom = proc.kind === 'custom_ast' && context.allowCustomPhysicsAst === true;
        if (!whitelistSet.has(proc.kind) && !tier1Extended && !allowedCustom) {
          errors.push(`causal-whitelist-rejected:${proc.id}:${proc.kind}`);
        }
      } else {
        const candidates = inferProcessDomainMechanisms(proc);
        if (!candidates.some((d) => whitelistSet.has(d))) {
          errors.push(`causal-whitelist-rejected:${proc.id}:${candidates[0]}`);
        }
      }
    }

    if (proc.kind === 'spatial_diffusion') {
      const rate = proc.diffusionRate ?? 0.2;
      if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0 || rate > 0.5) {
        errors.push(`invalid-diffusion-rate:${proc.id}:${String(rate)}`);
      }
    }

    if (proc.kind === 'wave_cycle') {
      const period = proc.periodTicks ?? 720;
      if (typeof period !== 'number' || !Number.isFinite(period) || period < 2) {
        errors.push(`invalid-wave-period:${proc.id}:${String(period)}`);
      }
      if (proc.quantity && quantityMap.get(proc.quantity)?.conserved) {
        errors.push(`conservation:wave-cycle-conserved:${proc.id}:${proc.quantity}`);
      }
    }

    if (proc.kind === 'coupled_exchange') {
      const qSpec = proc.quantity ? quantityMap.get(proc.quantity) : undefined;
      if (qSpec?.conserved && proc.couplingMode && proc.couplingMode !== 'conserved_transfer') {
        errors.push(`conservation:coupled-exchange-mode:${proc.id}:${proc.quantity}`);
      }
    }

    if (proc.kind === 'custom_ast') {
      if (context.allowCustomPhysicsAst !== true) {
        errors.push(`custom-physics-ast-disabled:${proc.id}`);
      } else {
        const astAudit = validateCustomOperatorAst(proc.customAst, quantityMap);
        if (!astAudit.valid) {
          for (const err of astAudit.errors) {
            errors.push(`${proc.id}:${err}`);
          }
        }
      }
    }

    if (proc.subjectId && !localKeys.has(proc.subjectId)) {
      warnings.push(`external-process-subject:${proc.id}:${proc.subjectId}`);
    }

    if (proc.quantity !== undefined) {
      const qSpec = quantityMap.get(proc.quantity);
      if (!qSpec) {
        errors.push(`unregistered-process-quantity:${proc.id}:${proc.quantity}`);
      } else if (qSpec.conserved) {
        // Conserved stock conservation checks!
        if (proc.kind === 'metabolism' && (proc.deltaPerCycle ?? 0) > 0) {
          errors.push(`conservation:free-stock-metabolism:${proc.id}:${proc.quantity}`);
        }
        if (proc.kind === 'equilibrate') {
          const hasValidSource =
            typeof proc.conservationSource === 'string' &&
            VALID_CONSERVATION_SOURCES.has(proc.conservationSource);
          if (!hasValidSource && (proc.targetValue === undefined || proc.targetValue > 0)) {
            errors.push(`conservation:free-stock-equilibrate:${proc.id}:${proc.quantity}`);
          }
        }
      }
    }

    if (proc.spawn) {
      const costSpec = quantityMap.get(proc.spawn.costQuantity);
      if (!costSpec) {
        errors.push(
          `unregistered-spawn-cost-quantity:${proc.id}:${proc.spawn.costQuantity}`
        );
      }
      if (
        typeof proc.spawn.costAmount !== 'number' ||
        proc.spawn.costAmount < 0 ||
        typeof proc.spawn.minSourceAmount !== 'number' ||
        proc.spawn.minSourceAmount < proc.spawn.costAmount
      ) {
        errors.push(`invalid-spawn-cost-bounds:${proc.id}`);
      }

      for (const [sqKey, sqVal] of Object.entries(proc.spawn.spawnV ?? {})) {
        const sqSpec = quantityMap.get(sqKey);
        if (sqSpec) {
          validateScalarAgainstSpec(`${proc.id}:spawn`, sqVal, sqSpec, errors);
          if (sqSpec.conserved && typeof sqVal === 'number' && sqVal > 0) {
            if (
              proc.spawn.costQuantity !== sqKey ||
              proc.spawn.costAmount < sqVal ||
              proc.spawn.minSourceAmount < proc.spawn.costAmount
            ) {
              errors.push(`conservation:unfunded-spawn:${proc.id}:${sqKey}`);
            }
          }
        } else if (!MECHANICAL_OR_STATE_FIELDS.has(sqKey) && typeof sqVal === 'number') {
          errors.push(`unregistered-spawn-quantity:${proc.id}:${sqKey}`);
        }
      }
    }

    if (proc.kind === 'bifurcate') {
      if (!proc.watchQuantity || !quantityMap.has(proc.watchQuantity)) {
        errors.push(
          `unregistered-watch-quantity:${proc.id}:${String(proc.watchQuantity)}`
        );
      }

      for (const patch of [
        proc.transition?.patchV,
        proc.fallbackL2Transition?.patchV,
      ]) {
        for (const [pk, pv] of Object.entries(patch ?? {})) {
          const pSpec = quantityMap.get(pk);
          if (pSpec) {
            validateScalarAgainstSpec(`${proc.id}:patchV`, pv, pSpec, errors);
            if (pSpec.conserved && typeof pv === 'number' && pv > 0) {
              errors.push(`conservation:bifurcate-free-stock:${proc.id}:${pk}`);
            }
          } else if (!MECHANICAL_OR_STATE_FIELDS.has(pk) && typeof pv === 'number') {
            errors.push(`unregistered-patch-quantity:${proc.id}:${pk}`);
          }
        }
      }

      const tier = proc.consequenceTier ?? 'L1';
      const tierRank = TIER_RANK[tier] ?? 99;
      if (tierRank > ceilingRank) {
        if (proc.fallbackL2Transition && TIER_RANK.L2 <= ceilingRank) {
          warnings.push(
            `consequence-tier-clamped:${proc.id}:${tier}->L2`
          );
          sanitized.processes[i] = {
            ...proc,
            consequenceTier: 'L2',
            transition: copy(proc.fallbackL2Transition),
          };
        } else {
          errors.push(
            `consequence-ceiling-exceeded:${proc.id}:${tier}>${context.consequenceCeiling}`
          );
        }
      }
    }
  }

  // Validate optional routes & traceEmitters (`P2-2`)
  if (sanitized.routes !== undefined) {
    if (!Array.isArray(sanitized.routes)) {
      errors.push('invalid-blueprint-routes');
    } else {
      for (const route of sanitized.routes) {
        if (
          !route ||
          typeof route.from !== 'string' ||
          route.from.length === 0 ||
          typeof route.to !== 'string' ||
          route.to.length === 0 ||
          route.from === route.to ||
          typeof route.travelTicks !== 'number' ||
          !Number.isFinite(route.travelTicks) ||
          route.travelTicks < 1
        ) {
          errors.push(`invalid-route:${String(route?.from ?? '')}->${String(route?.to ?? '')}`);
        }
      }
    }
  }

  if (sanitized.traceEmitters !== undefined) {
    if (!Array.isArray(sanitized.traceEmitters)) {
      errors.push('invalid-blueprint-trace-emitters');
    } else {
      for (const te of sanitized.traceEmitters) {
        if (
          !te ||
          typeof te.traceKind !== 'string' ||
          te.traceKind.trim().length === 0 ||
          typeof te.label !== 'string' ||
          te.label.trim().length === 0
        ) {
          errors.push(`invalid-trace-emitter:${String(te?.traceKind ?? 'unknown')}`);
        }
      }
    }
  }

  // Acyclic same-tick dependency check
  const cycleErrors = detectSameTickProcessCycles(sanitized.processes ?? []);
  errors.push(...cycleErrors);

  const valid = errors.length === 0;
  return {
    valid,
    errors,
    warnings,
    ...(valid ? { sanitizedBlueprint: sanitized } : {}),
  };
}
