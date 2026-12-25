import type { QuantityKind, QuantitySpec } from '../types.ts';
import { copy, demand, Draft, equal, Tables } from '../kernel/index.ts';

export const QUANTITIES_TABLE_KEY = 'registry:quantities';

export const STANDARD_QUANTITIES: readonly QuantitySpec[] = [
  {
    name: 'water',
    unit: 'unit',
    kind: 'stock',
    conserved: true,
    min: 0,
    description: 'Conserved liquid water or moisture stock',
  },
  {
    name: 'solute',
    unit: 'unit',
    kind: 'stock',
    conserved: true,
    min: 0,
    carrier: 'water',
    description: 'Conserved dissolved solute carried proportionally by water',
  },
  {
    name: 'units',
    unit: 'count',
    kind: 'stock',
    conserved: true,
    min: 0,
    description: 'Discrete conserved item units',
  },
  {
    name: 'petals',
    unit: 'petal',
    kind: 'stock',
    conserved: true,
    min: 0,
    description: 'Conserved blossom petals gathered or floating on water',
  },
  {
    name: 'bud_vitality',
    unit: 'pct',
    kind: 'counter',
    conserved: false,
    min: 0,
    max: 100,
    defaultLimit: 100,
    description: 'Floral bud vitality counter (0..100)',
  },
  {
    name: 'viability',
    unit: 'pct',
    kind: 'counter',
    conserved: false,
    min: 0,
    max: 100,
    defaultLimit: 100,
    description: 'Venue or shop operational viability counter (0..100)',
  },
  {
    name: 'enthusiasm',
    unit: 'pct',
    kind: 'counter',
    conserved: false,
    min: 0,
    max: 100,
    defaultLimit: 100,
    description: 'Resident activity enthusiasm counter (0..100)',
  },
  {
    name: 'warmth',
    unit: 'degC',
    kind: 'intensity',
    conserved: false,
    min: -30,
    max: 100,
    description: 'Thermal intensity (-30..100 C)',
  },
  {
    name: 'frost_shield',
    unit: 'layer',
    kind: 'intensity',
    conserved: false,
    min: 0,
    max: 3,
    defaultLimit: 3,
    description: 'Protective frost insulation intensity (0..3)',
  },
  {
    name: 'time_slack',
    unit: 'pct',
    kind: 'counter',
    conserved: false,
    min: 0,
    max: 100,
    defaultLimit: 100,
    description: 'Personal available time slack before next deadline (0..100)',
  },
  {
    name: 'money',
    unit: 'coin',
    kind: 'counter',
    conserved: false,
    min: 0,
    max: 500,
    defaultLimit: 500,
    description: 'Personal daily pocket budget (0..500)',
  },
  {
    name: 'stamina',
    unit: 'pct',
    kind: 'counter',
    conserved: false,
    min: 0,
    max: 100,
    defaultLimit: 100,
    description: 'Physical stamina stock (0..100)',
  },
  {
    name: 'mental_energy',
    unit: 'pct',
    kind: 'counter',
    conserved: false,
    min: 0,
    max: 100,
    defaultLimit: 100,
    description: 'Mental energy & attention bandwidth stock (0..100)',
  },
];

const VALID_KINDS = new Set<QuantityKind>(['stock', 'intensity', 'counter', 'categorical']);

export function validateQuantitySpec(
  spec: QuantitySpec,
  existingLookup?: (name: string) => QuantitySpec | null
): QuantitySpec {
  demand(
    typeof spec.name === 'string' && spec.name.trim().length > 0 && !/[:\s]/.test(spec.name),
    `invalid-quantity-name:${String(spec.name)}`
  );
  demand(
    typeof spec.unit === 'string' && spec.unit.trim().length > 0,
    `invalid-quantity-unit:${spec.name}`
  );
  demand(VALID_KINDS.has(spec.kind), `invalid-quantity-kind:${spec.name}:${String(spec.kind)}`);
  demand(typeof spec.conserved === 'boolean', `invalid-quantity-conserved:${spec.name}`);
  demand(
    typeof spec.min === 'number' && Number.isFinite(spec.min),
    `invalid-quantity-min:${spec.name}`
  );

  if (spec.max !== undefined) {
    demand(
      typeof spec.max === 'number' && Number.isFinite(spec.max) && spec.max >= spec.min,
      `invalid-quantity-max:${spec.name}`
    );
  }
  if (spec.defaultLimit !== undefined) {
    demand(
      typeof spec.defaultLimit === 'number' &&
        Number.isFinite(spec.defaultLimit) &&
        spec.defaultLimit >= spec.min,
      `invalid-quantity-default-limit:${spec.name}`
    );
  }

  // Conservation discipline: only non-negative stocks may be marked conserved.
  if (spec.conserved) {
    demand(spec.kind === 'stock', `conserved-must-be-stock:${spec.name}`);
    demand(spec.min >= 0, `conserved-stock-negative-min:${spec.name}`);
  }

  if (spec.carrier !== undefined) {
    demand(
      typeof spec.carrier === 'string' && spec.carrier.trim().length > 0 && spec.carrier !== spec.name,
      `invalid-quantity-carrier:${spec.name}`
    );
    if (existingLookup) {
      const carrierSpec = existingLookup(spec.carrier);
      demand(
        carrierSpec !== null && carrierSpec.kind === 'stock' && carrierSpec.conserved,
        `missing-conserved-carrier:${spec.name}->${spec.carrier}`
      );
    }
  }

  return copy(spec);
}

export class QuantityRegistry {
  private specs = new Map<string, QuantitySpec>();
  private standardNames = new Set<string>();

  constructor(preloadStandard = true) {
    if (preloadStandard) {
      for (const q of STANDARD_QUANTITIES) {
        this.specs.set(q.name, copy(q));
        this.standardNames.add(q.name);
      }
    }
  }

  registerQuantity(spec: QuantitySpec, options: { allowOverwrite?: boolean } = {}): QuantitySpec {
    const validated = validateQuantitySpec(spec, (name) => this.get(name));
    const existing = this.specs.get(validated.name);
    if (existing && !options.allowOverwrite) {
      demand(equal(existing, validated), `conflicting-quantity-spec:${validated.name}`);
      return copy(existing);
    }
    this.specs.set(validated.name, validated);
    return copy(validated);
  }

  get(name: string): QuantitySpec | null {
    const found = this.specs.get(name);
    return found ? copy(found) : null;
  }

  has(name: string): boolean {
    return this.specs.has(name);
  }

  list(): QuantitySpec[] {
    return [...this.specs.values()].map((s) => copy(s));
  }

  listCustom(): QuantitySpec[] {
    return [...this.specs.values()]
      .filter((s) => {
        if (!this.standardNames.has(s.name)) return true;
        const std = STANDARD_QUANTITIES.find((x) => x.name === s.name);
        return !equal(std, s);
      })
      .map((s) => copy(s));
  }

  clamp(name: string, value: number, entityLimit?: number): number {
    const spec = this.specs.get(name);
    const min = spec ? spec.min : -Infinity;
    const specMax = spec?.max ?? Infinity;
    const max = typeof entityLimit === 'number' ? Math.min(specMax, entityLimit) : specMax;
    return Math.max(min, Math.min(max, value));
  }

  serializeCustom(): QuantitySpec[] {
    return this.listCustom();
  }

  saveToDraft(draft: Draft): void {
    draft.write(QUANTITIES_TABLE_KEY, this.serializeCustom());
  }

  saveToTables(tables: Tables, seq = tables.rev(QUANTITIES_TABLE_KEY) + 1): void {
    const before = tables.getRecord(QUANTITIES_TABLE_KEY);
    tables.write(QUANTITIES_TABLE_KEY, before, this.serializeCustom(), seq);
  }

  restoreFromTables(tablesOrDraft: Tables | Draft): this {
    const custom =
      tablesOrDraft instanceof Draft
        ? tablesOrDraft.read<QuantitySpec[]>(QUANTITIES_TABLE_KEY)
        : tablesOrDraft.getRecord<QuantitySpec[]>(QUANTITIES_TABLE_KEY);
    this.restoreSpecs(custom);
    return this;
  }

  restoreSpecs(customSpecs: QuantitySpec[] | null | undefined): void {
    if (!Array.isArray(customSpecs)) return;
    // Register carrier stocks before dependent coupled stocks
    const independent = customSpecs.filter((s) => !s.carrier);
    const dependent = customSpecs.filter((s) => Boolean(s.carrier));
    for (const s of [...independent, ...dependent]) {
      this.registerQuantity(s, { allowOverwrite: true });
    }
  }

  static fromTables(tablesOrDraft?: Tables | Draft | null): QuantityRegistry {
    const reg = new QuantityRegistry(true);
    if (!tablesOrDraft) return reg;
    const custom =
      tablesOrDraft instanceof Draft
        ? tablesOrDraft.read<QuantitySpec[]>(QUANTITIES_TABLE_KEY)
        : tablesOrDraft.getRecord<QuantitySpec[]>(QUANTITIES_TABLE_KEY);
    reg.restoreSpecs(custom);
    return reg;
  }
}

export function registerQuantityInDraft(draft: Draft, spec: QuantitySpec): QuantitySpec {
  const reg = QuantityRegistry.fromTables(draft);
  const registered = reg.registerQuantity(spec);
  reg.saveToDraft(draft);
  return registered;
}
