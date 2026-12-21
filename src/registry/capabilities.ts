import type { CapabilityName, EntityState, ScalarValue } from '../types.ts';
import { isValidEntityId } from '../kernel/index.ts';

export interface CapabilitySpec {
  name: CapabilityName;
  description: string;
  defaultV?: Record<string, ScalarValue>;
  defaultLimits?: Record<string, number>;
  incompatibleWith?: CapabilityName[];
}

export interface CapabilityValidationResult {
  valid: boolean;
  errors: string[];
  normalizedCaps: CapabilityName[];
}

const STANDARD_CAPABILITY_SPECS: readonly CapabilitySpec[] = [
  { name: 'place', description: 'Spatial location node that can contain actors and objects' },
  { name: 'person', description: 'Embodied actor capable of perception, dialogue, and action' },
  { name: 'portable', description: 'Object that can be picked up, carried, placed, or stored' },
  {
    name: 'surface',
    description: 'Load-bearing support plane (orthogonal with station, anchor, portable)',
    defaultV: { seat: 'flat' },
  },
  { name: 'anchor', description: 'Grounded fixture providing structural root stability' },
  { name: 'rigid', description: 'Rigid body capable of spanning paired supports' },
  { name: 'closable', description: 'Openable/closable enclosure', defaultV: { opened: false } },
  { name: 'pouch', description: 'Personal flexible bag or paper pouch readable by holder/owner' },
  { name: 'catcher', description: 'Sample-catching net, sleeve, or pouch' },
  { name: 'liquid', description: 'Fluid medium body' },
  { name: 'flora', description: 'Living plant or tree subject to seasonal metabolism' },
  { name: 'station', description: 'Service, craft, or gathering point (orthogonal with surface)' },
  { name: 'market', description: 'Exchange or shop capability (orthogonal with person & routine)' },
  {
    name: 'routine',
    description: 'Autonomous daily rhythm participant; remains open to external interaction while active',
  },
  { name: 'vessel', description: 'Container capable of holding liquids or loose stock' },
  { name: 'shelter', description: 'Protective cover shielding from precipitation or wind' },
  { name: 'connector', description: 'Bridge, ferry, path structure, or spatial link' },
  { name: 'material', description: 'Craft, wrap, or repair material' },
  { name: 'organic', description: 'Organic specimen subject to moisture drying and seasonal decay' },
];

/**
 * Orthogonal capability registry with zero legacy mutual exclusions:
 * - `['surface', 'station', 'anchor']` (indoor owned table / counter) is valid.
 * - `['person', 'routine', 'market']` (autonomous shopkeeper) is valid.
 * - `['portable', 'surface']` (folding stool) is valid.
 */
export class CapabilityRegistry {
  private specs = new Map<CapabilityName, CapabilitySpec>();

  constructor(preloadStandard = true) {
    if (preloadStandard) {
      for (const spec of STANDARD_CAPABILITY_SPECS) {
        this.specs.set(spec.name, {
          ...spec,
          incompatibleWith: [...(spec.incompatibleWith ?? [])],
        });
      }
    }
  }

  register(spec: CapabilitySpec): CapabilitySpec {
    if (typeof spec.name !== 'string' || spec.name.trim().length === 0 || /[:\s]/.test(spec.name)) {
      throw new Error(`invalid-capability-name:${String(spec.name)}`);
    }
    if (typeof spec.description !== 'string' || spec.description.trim().length === 0) {
      throw new Error(`invalid-capability-description:${spec.name}`);
    }
    const normalized: CapabilitySpec = {
      name: spec.name,
      description: spec.description,
      ...(spec.defaultV ? { defaultV: { ...spec.defaultV } } : {}),
      ...(spec.defaultLimits ? { defaultLimits: { ...spec.defaultLimits } } : {}),
      incompatibleWith: [...new Set(spec.incompatibleWith ?? [])],
    };
    this.specs.set(normalized.name, normalized);
    return normalized;
  }

  get(name: CapabilityName): CapabilitySpec | null {
    return this.specs.get(name) ?? null;
  }

  has(name: CapabilityName): boolean {
    return this.specs.has(name);
  }

  list(): CapabilitySpec[] {
    return [...this.specs.values()];
  }

  validate(
    entityOrCaps: Pick<EntityState, 'caps'> | CapabilityName[],
    options: { allowDynamicCaps?: boolean } = {}
  ): CapabilityValidationResult {
    const rawCaps = Array.isArray(entityOrCaps) ? entityOrCaps : entityOrCaps.caps;
    const errors: string[] = [];
    const normalizedCaps: CapabilityName[] = [];
    const seen = new Set<CapabilityName>();
    const allowDynamic = options.allowDynamicCaps ?? true;

    if (!Array.isArray(rawCaps)) {
      return { valid: false, errors: ['caps-not-array'], normalizedCaps: [] };
    }

    for (const c of rawCaps) {
      if (!isValidEntityId(c)) {
        errors.push(`invalid-capability:${String(c)}`);
        continue;
      }
      if (!allowDynamic && !this.specs.has(c)) {
        errors.push(`unregistered-capability:${c}`);
        continue;
      }
      if (!seen.has(c)) {
        seen.add(c);
        normalizedCaps.push(c);
      }
    }

    for (const c of normalizedCaps) {
      const spec = this.specs.get(c);
      if (!spec?.incompatibleWith) continue;
      for (const excluded of spec.incompatibleWith) {
        if (seen.has(excluded)) {
          errors.push(`incompatible-capabilities:${c}+${excluded}`);
        }
      }
    }

    return {
      valid: errors.length === 0,
      errors,
      normalizedCaps,
    };
  }
}

const defaultCapabilityRegistry = new CapabilityRegistry(true);

export function getDefaultCapabilityRegistry(): CapabilityRegistry {
  return defaultCapabilityRegistry;
}

export function registerCapability(
  spec: CapabilitySpec,
  registry: CapabilityRegistry = defaultCapabilityRegistry
): CapabilitySpec {
  return registry.register(spec);
}

export function getCapabilitySpec(
  name: CapabilityName,
  registry: CapabilityRegistry = defaultCapabilityRegistry
): CapabilitySpec | null {
  return registry.get(name);
}

export function validateEntityCapabilities(
  entityOrCaps: Pick<EntityState, 'caps'> | CapabilityName[],
  options: { registry?: CapabilityRegistry; allowDynamicCaps?: boolean } = {}
): CapabilityValidationResult {
  const reg = options.registry ?? defaultCapabilityRegistry;
  return reg.validate(entityOrCaps, { allowDynamicCaps: options.allowDynamicCaps });
}

/**
 * Autonomous `routine` residents (`桃子`, `晴汐`, shopkeepers, anglers, etc.) remain open
 * to external interaction whenever `entity.lifecycle === 'active'`.
 * Dormant or fossilized (`retired`) entities do not accept external actions.
 */
export function canAcceptExternalAction(entity: EntityState | null | undefined): boolean {
  if (!entity) return false;
  if (entity.lifecycle !== 'active') return false;
  if (entity.meta && entity.meta.lockExternalAction === true) return false;
  return true;
}
