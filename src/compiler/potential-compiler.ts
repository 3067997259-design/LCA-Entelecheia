import type {
  BlueprintValidationResult,
  CompileInput,
  ModelUsageReceipt,
  PotentialBlueprint,
  ProviderProtocol,
} from '../types.ts';
import { assertNeutralCompileInput, compileWithTemplates } from './templates.ts';
import { publicTraits } from '../kernel/privacy.ts';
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
  '  "entities": [{ "localKey": "string", "label": "string", "kind": "string", "caps": ["place"|"trail"|"connector"|"anchor"|"landmark"|"surface"|"rigid"|"portable"|"shelter"|"flora"|"organic"|"material"|"dispersible"|"protectable"|"creature"|"person"|"routine"|"station"|"market"|"vessel"|"liquid"|"closable"|"pouch"|"catcher"], "precision": "P0"|"P1"|"P2"|"P3", "v": { "key": number|string|boolean|null }, "limits": { "key": number }, "tags": ["string"], "attention": { "interests": ["string"], "bandwidth": number }, "identityAnchor"?: CharacterIdentityAnchor }],',
  '  "relations": [{ "kind": "at"|"on"|"inside"|"held"|"owner"|"adjacent"|"bonded"|"acquainted", "from": "localKey|entityId", "to": "localKey|entityId" }],',
  '  "customQuantities": [{ "name": "string", "unit": "string", "kind": "stock"|"intensity"|"counter"|"categorical", "conserved": boolean, "min": number, "max": number }],',
  '  "routes": [{ "from": "localKey|entityId", "to": "localKey|entityId", "travelTicks": number, "mode": "walk"|"boat", "bidirectional": true }],',
  '  "traceEmitters": [{ "traceKind": "string", "label": "string", "topic": "string", "aspect": "string", "requiresWetWeather": boolean, "minWater": number, "ttlTicks": number }],',
  '  "processes": [{ "id": "string", "kind": "flow"|"equilibrate"|"metabolism"|"bifurcate"|"coupled_exchange"|"spatial_diffusion"|"wave_cycle"|"custom_ast", "subjectId": "localKey", "quantity": "string", "deltaPerCycle": number, "targetValue": number, "ratePerStep": number, "intervalTicks": number, "seasonFilter": ["spring"|"summer"|"autumn"|"winter"], "gate": { "field": "string", "min": number, "max": number, "equals": scalar, "seasonIn": ["spring"] }, "shieldField": "string", "ambientCondition": { "minTempC": number, "maxTempC": number, "weatherIn": ["clear"|"breeze"|"rain"|"frost"], "unshelteredOnly": boolean }, "conservationSource": "ambient_rain"|"ambient_river", "transitionOnZero": { "fromState": "string", "toState": "string", "stateField": "string" }, "blockedByField": { "field": "string", "equals": scalar, "fallbackPatchV": {} }, "oncePerThreshold": true, "latchField": "string", "watchQuantity": "string", "operator": "<="|">="|"=="|"<"|">", "threshold": number, "consequenceTier": "L1"|"L2"|"L3"|"L4", "transition": { "patchV": {}, "setLifecycle": "active"|"dormant"|"retired", "fossilize": boolean, "addTags": ["string"], "emitTopic": "string" }, "fallbackL2Transition": {}, "spawn": { "targetEntity": "entityId", "targetPlaceTraits": { "water": true }, "spawnKind": "string", "spawnLabel": "string", "spawnCaps": ["string"], "spawnV": {}, "spawnLimits": {}, "costQuantity": "string", "costAmount": number, "minSourceAmount": number, "mergeIntoExistingKind": boolean }, "secondaryQuantity"?: "string", "exchangeRatio"?: number, "couplingMode"?: "conserved_transfer"|"opposing_delta"|"proportional_sync", "diffusionRate"?: number, "periodTicks"?: number, "amplitude"?: number, "baseline"?: number, "phaseTicks"?: number, "customAst"?: CustomOperatorAstSpec }],',
  '  "routines": [{ "id": "string", "actorId": "localKey", "startMinuteOfDay": number, "endMinuteOfDay": number, "targetPlaceId": "entityId", "preferredOps": ["observe"|"move"|"wait"|"chat"], "intervalTicks": number }],',
  '  "newAffordances": ["string"],',
  '  "gaps": [{ "field": "string", "reason": "string" }],',
  '  "compilerMode": "llm"',
  '}。',
  '扩展物理算子 Schema：',
  '- 常开安全档：coupled_exchange（双实体耦合；守恒量须用 couplingMode:"conserved_transfer"，exchangeRatio 在 0.01..2）、spatial_diffusion（邻接衰减扩散，diffusionRate 在 0.01..0.5）、wave_cycle（周期调制，仅限非守恒量，periodTicks>=2）。',
  '- 自定义沙盒算子 custom_ast：仅当输入 payload 显式包含 allowCustomPhysicsAst: true 时允许输出；未开启时严禁输出 kind:"custom_ast"。其 customAst 结构必须严格匹配：',
  '  { "astVersion": 1, "maxSteps": 64, "bindings": [{ "name": "ident", "expr": Expr }], "effects": [{ "kind": "set_delta", "quantity": "非守恒已注册量", "delta": Expr } | { "kind": "transfer_conserved", "quantity": "守恒已注册量", "viaRelation": "at", "amount": Expr }] }',
  '  其中 Expr 节点严格限定为 10 种 op：',
  '  {"op":"const","value":number} | {"op":"get_v","field":"string","target"?: "subject"|"neighbor"} | {"op":"get_limit","field":"string","target"?: "subject"|"neighbor"} | {"op":"get_ambient","field":"temperatureC"|"humidity"|"windLevel"|"tick"} | {"op":"var","name":"bindingName"} | {"op":"binary","fn":"+"|"-"|"*"|"/"|"min"|"max","left":Expr,"right":Expr} | {"op":"unary","fn":"abs"|"neg"|"sin"|"cos","arg":Expr} | {"op":"clamp","value":Expr,"min":Expr,"max":Expr} | {"op":"compare","cmp":"<"|"<="|"=="|">="|">","left":Expr,"right":Expr} | {"op":"if","cond":Expr,"then":Expr,"else":Expr}。',
  'P2+ 人物 identityAnchor 精确结构与枚举白名单：',
  '  { "livelihoodId": "string", "livelihoodLabel": "string", "appearanceReason": "string(>=4字)", "ageCohort": "college_18_23"|"young_adult_24_35"|"midlife_36_55", "ageYears": 18..65, "genderPresentation": "female"|"male"|"neutral", "personaFingerprint": { "socialTemperature": "blunt_warm"|"pragmatic_terse"|"absorbed_delayed"|"formal_bounded", "actionTempo": "brisk_staccato"|"methodical_strict"|"absentminded_loose"|"steady_unhurried", "speechCadence": "string", "bannedPhrases": ["string"] }, "visual": { "facialBoneAndFeatures": { "jawContour": "square_round_jaw"|"short_round_face"|"gaunt_cheekbones"|"narrow_long_face"|"broad_angular_jaw", "jawDescription": "具体骨相", "browEyeSlope": "droopy_tired_under_eye"|"flat_thick_monolid"|"upturned_narrow_eyes"|"thick_glasses_round_eyes"|"creased_squint_outdoor", "browEyeDescription": "具体眉眼", "skinAndLocalMark": "具体晒痕/雀斑/旧疤等", "hairStyleCategory": "clipped_short_crop"|"pencil_loose_bun"|"coarse_curly_high_pony"|"crew_or_buzzed"|"braided_practical"|"windswept_bob"|"soft_loose_long", "hairFunctionalReason": "功能反推发型" }, "somaticAndPose": { "standingHeightCm": 150..192, "heightBucket": "petite_150_158"|"medium_159_169"|"tall_170_188", "buildArchetype": "compact_sturdy"|"broad_shouldered_working"|"lanky_tall"|"soft_round_shouldered"|"wiry_lean", "buildDescription": "具体体格", "staticWeightBias": "静态重心偏置", "handHabit": "手部小动作", "recommendedPoseArchetype": "A1"|"A2"|"A3"|"A4"|"B1"|"B2"|"B3"|"C1"|"C2"|"C3"|"D1" }, "layeredAttireAndValueBlock": { "silhouetteGeometry": "top_wide_bottom_narrow"|"fitted_top_wide_overalls"|"waist_tied_flannel_layered"|"long_apron_over_workshirt"|"cropped_vest_wide_trousers"|"structured_coat_straight_trousers"|"grounded_cosplay_craft", "outerLayer": "string", "midOrBaseLayer": "string", "footwearAndLower": "string", "weatheredMarks": ["至少1项真实生活磨损痕迹"], "luminancePattern": "dark_body_bright_collar"|"high_value_linen_dark_belt"|"split_light_top_charcoal_bottom"|"charcoal_workwear_ochre_trim"|"mid_denim_chalk_apron", "luminanceDescription": "明度深浅对比说明", "groundedCostumeNote": string|null }, "antiClicheForbid": ["string"], "modernSliceOfLifeTag": "modern_coastal_university_town" } }。',
  '硬规则：',
  '1. 可直接使用 registeredQuantities，也可在 customQuantities 中声明新的量（kind 必须为 "stock"|"intensity"|"counter"|"categorical"；仅 kind:"stock" 且 min>=0 允许 conserved:true，计数与强度量必须设 conserved:false）。凡出现在 entities[].v 或 limits 中的数值字段（除内置机械字段 mass/area/limit/travelTicks/spanM/crowdDensity/crowd_p0/railingHeightCm/rail_top_cm/footfall/integrity 外），均须属于 registeredQuantities 或已在 customQuantities 中声明。',
  '2. 严禁凭空创造守恒存量（conserved: true）；若下雨积水等需声明 conservationSource: "ambient_rain"；custom_ast 的 set_delta 仅可用于非守恒量。',
  '3. 固定地标、长椅、桥梁、小径绝不可赋予 portable；可通行路径须输出 place/trail 与 routes；活体动物须赋予 creature + routine 而非死物；人物穿戴或随身携带物件须用 held 关系或写入 identityAnchor 衣着层，严禁用 on 关系挂在无 surface 能力的 person 上；同一实体上禁止配置相互读写的同 tick 循环过程。',
  '4. 严禁引入主角心愿、标签化宿命规则或超限 consequenceTier；描述未给定的尺寸与历史记入 gaps。',
  '5. 世界本体论硬规则（现代无超自然沿海大学城日常番）：严禁真魔法、超自然异能、异世界贵族或赛博义体；严禁无日常由头的奇幻礼服穿越，但完全放行有现实由头的鲜活装扮（如动漫社大学生穿自己缝的布料三角帽/披风在海堤漫展外拍且要赶早八）。',
  '6. 若生成 P2+ 人物（caps 含 person），必须在实体上填写完整 identityAnchor，严格使用上述枚举白名单；若输入 payload 提供了 sampledLifeAnchor，优先沿用并贴合其正交 12 槽离散枚举，禁止使用“清秀/好看/精致”空洞形容词替代几何特征，严禁滑向“安静温柔+披肩发+白衬衫/开衫+百褶裙”大众模板。',
  '7. 输出保持紧凑精炼：仅生成与描述直接相关的核心实体（通常 1–3 个）与关键过程（通常 1–3 条），勿堆砌无关附属装饰实体。',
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
        placeTraits: publicTraits(enrichedInput.placeTraits),
        adjacentPlaces: enrichedInput.adjacentPlaces
          .filter((place) => !(place.traits?.privateTo || place.traits?.private === true || place.traits?.secret === true))
          .map((place) => ({ ...place, traits: publicTraits(place.traits) })),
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
        maxOutputTokens: options.maxOutputTokens ?? 8192,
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
