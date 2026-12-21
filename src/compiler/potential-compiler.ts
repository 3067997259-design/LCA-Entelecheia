import type {
  BlueprintValidationResult,
  CompileInput,
  ModelUsageReceipt,
  PotentialBlueprint,
  ProviderProtocol,
} from '../types.ts';
import { assertNeutralCompileInput, compileWithTemplates } from './templates.ts';
import { validateBlueprint } from './validator.ts';
import {
  DEFAULT_SLICE_OF_LIFE_ONTOLOGY,
  isPersonElementDescription,
  sampleOrthogonalLifeAnchor,
} from './character-bandpass.ts';

export interface CompilerModelGateway {
  readonly mode: ProviderProtocol;
  callJson<T = Record<string, unknown>>(request: {
    task: 'COMPILE';
    systemPrompt: string;
    userPayload: unknown;
    confirmedByUser?: boolean;
    signal?: AbortSignal;
    maxOutputTokens?: number;
    purpose?: string;
  }): Promise<{ data: T; receipt: ModelUsageReceipt }>;
}

export interface CompileOptions {
  preferLlm?: boolean;
  fallbackToTemplateOnInvalid?: boolean;
  confirmedByUser?: boolean;
  signal?: AbortSignal;
  maxOutputTokens?: number;
}

export interface CompileResult {
  blueprint: PotentialBlueprint;
  validation: BlueprintValidationResult;
  receipt?: ModelUsageReceipt;
}

export const COMPILER_SYSTEM_PROMPT = [
  '你是隐德来希入场潜质编译器（PotentialCompiler）。',
  '只输出一个合法 JSON 对象（PotentialBlueprint），不得包含解释或 Markdown 代码块。',
  '输出结构 Schema：',
  '{',
  '  "blueprintId": "string",',
  '  "sourceDescription": "string",',
  '  "entities": [{ "localKey": "string", "label": "string", "kind": "string", "caps": ["place"|"trail"|"connector"|"anchor"|"landmark"|"surface"|"rigid"|"portable"|"shelter"|"flora"|"organic"|"material"|"dispersible"|"protectable"|"creature"|"person"|"routine"|"station"|"market"|"vessel"|"liquid"|"closable"|"pouch"|"catcher"], "precision": "P0"|"P1"|"P2"|"P3", "v": { "key": number|string|boolean|null }, "limits": { "key": number }, "tags": ["string"], "attention": { "interests": ["string"], "bandwidth": number } }],',
  '  "relations": [{ "kind": "at"|"on"|"inside"|"held"|"owner"|"adjacent"|"bonded"|"acquainted", "from": "localKey|entityId", "to": "localKey|entityId" }],',
  '  "customQuantities": [{ "name": "string", "unit": "string", "kind": "stock"|"intensity"|"count"|"categorical", "conserved": boolean, "min": number, "max": number }],',
  '  "routes": [{ "from": "localKey|entityId", "to": "localKey|entityId", "travelTicks": number, "mode": "walk"|"boat", "bidirectional": true }],',
  '  "traceEmitters": [{ "traceKind": "string", "label": "string", "topic": "string", "aspect": "string", "requiresWetWeather": boolean, "minWater": number, "ttlTicks": number }],',
  '  "processes": [{ "id": "string", "kind": "flow"|"equilibrate"|"metabolism"|"bifurcate", "subjectId": "localKey", "quantity": "string", "deltaPerCycle": number, "targetValue": number, "ratePerStep": number, "intervalTicks": number, "seasonFilter": ["spring"|"summer"|"autumn"|"winter"], "gate": { "field": "string", "min": number, "max": number, "equals": scalar, "seasonIn": ["spring"] }, "shieldField": "string", "ambientCondition": { "minTempC": number, "maxTempC": number, "weatherIn": ["clear"|"breeze"|"rain"|"frost"], "unshelteredOnly": boolean }, "conservationSource": "ambient_rain"|"ambient_river", "transitionOnZero": { "fromState": "string", "toState": "string", "stateField": "string" }, "blockedByField": { "field": "string", "equals": scalar, "fallbackPatchV": {} }, "oncePerThreshold": true, "latchField": "string", "watchQuantity": "string", "operator": "<="|">="|"=="|"<"|">", "threshold": number, "consequenceTier": "L1"|"L2"|"L3"|"L4", "transition": { "patchV": {}, "setLifecycle": "active"|"dormant"|"retired", "fossilize": boolean, "addTags": ["string"], "emitTopic": "string" }, "fallbackL2Transition": {}, "spawn": { "targetEntity": "entityId", "targetPlaceTraits": { "water": true }, "spawnKind": "string", "spawnLabel": "string", "spawnCaps": ["string"], "spawnV": {}, "spawnLimits": {}, "costQuantity": "string", "costAmount": number, "minSourceAmount": number, "mergeIntoExistingKind": boolean } }],',
  '  "routines": [{ "id": "string", "actorId": "localKey", "startMinuteOfDay": number, "endMinuteOfDay": number, "targetPlaceId": "entityId", "preferredOps": ["observe"|"move"|"wait"|"chat"], "intervalTicks": number }],',
  '  "newAffordances": ["string"],',
  '  "gaps": [{ "field": "string", "reason": "string" }],',
  '  "compilerMode": "llm"',
  '}。',
  '硬规则：',
  '1. 可直接使用 registeredQuantities，也可在 customQuantities 中声明新的守恒量或状态量（必须明确 conserved、unit、min/max）。',
  '2. 严禁凭空创造守恒存量（conserved: true）；若下雨积水等需声明 conservationSource: "ambient_rain"。',
  '3. 固定地标、长椅、桥梁、小径绝不可赋予 portable；可通行路径须输出 place/trail 与 routes；活体动物须赋予 creature + routine 而非死物。',
  '4. 严禁引入主角心愿、标签化宿命规则或超限 consequenceTier；描述未给定的尺寸与历史记入 gaps。',
  '5. 世界本体论硬规则（现代无超自然沿海大学城日常番）：严禁真魔法、超自然异能、异世界贵族或赛博义体；严禁无日常由头的奇幻礼服穿越，但完全放行有现实由头的鲜活装扮（如动漫社大学生穿自己缝的布料三角帽/披风在海堤漫展外拍且要赶早八）。',
  '6. 若生成 P2+ 人物（caps 含 person），必须在实体上填写完整 identityAnchor（含 livelihoodId/livelihoodLabel/appearanceReason/ageCohort/ageYears/genderPresentation/personaFingerprint/visual 四维骨相五官+生物力学体态+三层衣着明度块），禁止使用“清秀/好看/精致”空洞形容词替代几何特征，严禁滑向“安静温柔+披肩发+白衬衫/开衫+百褶裙”大众模板，并优先落入输入提供的 sampledLifeAnchor 稀缺象限。',
].join('\n');

/**
 * Runtime Potential Compiler (`L4`):
 * Transforms strictly neutral `CompileInput` into a validated `PotentialBlueprint`
 * via either an optional `CompilerModelGateway` (`ModelGateway`) or the deterministic
 * physical-archetype template compiler (`compileWithTemplates`).
 */
export class PotentialCompiler {
  private readonly gateway?: CompilerModelGateway;

  constructor(options?: { gateway?: CompilerModelGateway }) {
    this.gateway = options?.gateway;
  }

  compileSync(input: CompileInput): CompileResult {
    assertNeutralCompileInput(input);
    const enrichedInput: CompileInput = {
      ...input,
      ontology: input.ontology ?? DEFAULT_SLICE_OF_LIFE_ONTOLOGY,
      ...(isPersonElementDescription(input.elementDescription) && !input.sampledLifeAnchor
        ? {
            sampledLifeAnchor: sampleOrthogonalLifeAnchor(input.existingCharacters ?? [], {
              seed: `${input.placeId}:${input.calendar.tick}`,
              placeId: input.placeId,
              placeTraits: input.placeTraits,
              season: input.calendar.season,
              description: input.elementDescription,
            }),
          }
        : {}),
    };
    const raw = compileWithTemplates(enrichedInput);
    const validation = validateBlueprint(raw, enrichedInput);
    return {
      blueprint: validation.sanitizedBlueprint ?? raw,
      validation,
    };
  }

  async compile(input: CompileInput, options: CompileOptions = {}): Promise<CompileResult> {
    assertNeutralCompileInput(input);

    const enrichedInput: CompileInput = {
      ...input,
      ontology: input.ontology ?? DEFAULT_SLICE_OF_LIFE_ONTOLOGY,
      ...(isPersonElementDescription(input.elementDescription) && !input.sampledLifeAnchor
        ? {
            sampledLifeAnchor: sampleOrthogonalLifeAnchor(input.existingCharacters ?? [], {
              seed: `${input.placeId}:${input.calendar.tick}`,
              placeId: input.placeId,
              placeTraits: input.placeTraits,
              season: input.calendar.season,
              description: input.elementDescription,
            }),
          }
        : {}),
    };

    const useLlm =
      this.gateway !== undefined &&
      this.gateway.mode !== 'offline' &&
      options.preferLlm !== false;

    if (useLlm && this.gateway) {
      const neutralPayload = {
        elementDescription: enrichedInput.elementDescription,
        placeId: enrichedInput.placeId,
        placeLabel: enrichedInput.placeLabel ?? null,
        placeTraits: enrichedInput.placeTraits ?? {},
        adjacentPlaces: enrichedInput.adjacentPlaces,
        calendar: enrichedInput.calendar,
        ambient: enrichedInput.ambient,
        registeredQuantities: enrichedInput.registeredQuantities,
        consequenceCeiling: enrichedInput.consequenceCeiling,
        causalWhitelist: enrichedInput.causalWhitelist,
        ontology: enrichedInput.ontology,
        ...(enrichedInput.sampledLifeAnchor
          ? { sampledLifeAnchor: enrichedInput.sampledLifeAnchor }
          : {}),
        ...(enrichedInput.existingCharacters && enrichedInput.existingCharacters.length > 0
          ? {
              existingCharacterFeatureCodes: enrichedInput.existingCharacters.map(
                (c) => c.featureCode12
              ),
            }
          : {}),
        ...(enrichedInput.allowCustomPhysicsAst
          ? { allowCustomPhysicsAst: true }
          : {}),
      };

      const { data, receipt } = await this.gateway.callJson<PotentialBlueprint>({
        task: 'COMPILE',
        systemPrompt: COMPILER_SYSTEM_PROMPT,
        userPayload: neutralPayload,
        confirmedByUser: options.confirmedByUser,
        signal: options.signal,
        maxOutputTokens: options.maxOutputTokens,
        purpose: 'compile',
      });

      const candidate: PotentialBlueprint = {
        ...data,
        sourceDescription: enrichedInput.elementDescription,
        compilerMode: 'llm',
      };
      const validation = validateBlueprint(candidate, enrichedInput);
      if (validation.valid && validation.sanitizedBlueprint) {
        return {
          blueprint: validation.sanitizedBlueprint,
          validation,
          receipt,
        };
      }

      if (options.fallbackToTemplateOnInvalid === false) {
        return {
          blueprint: candidate,
          validation,
          receipt,
        };
      }

      const fallback = this.compileSync(enrichedInput);
      return {
        blueprint: fallback.blueprint,
        validation: fallback.validation,
        receipt: {
          ...receipt,
          fallbackUsed: true,
        },
      };
    }

    return this.compileSync(enrichedInput);
  }
}
