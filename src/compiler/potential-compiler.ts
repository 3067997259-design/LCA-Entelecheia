import type {
  BlueprintValidationResult,
  CompileInput,
  ModelUsageReceipt,
  PotentialBlueprint,
  ProviderProtocol,
} from '../types.ts';
import { assertNeutralCompileInput, compileWithTemplates } from './templates.ts';
import { validateBlueprint } from './validator.ts';

export interface CompilerModelGateway {
  readonly mode: ProviderProtocol;
  callJson<T = Record<string, unknown>>(request: {
    task: 'COMPILE';
    systemPrompt: string;
    userPayload: unknown;
    confirmedByUser?: boolean;
    signal?: AbortSignal;
  }): Promise<{ data: T; receipt: ModelUsageReceipt }>;
}

export interface CompileOptions {
  preferLlm?: boolean;
  fallbackToTemplateOnInvalid?: boolean;
  confirmedByUser?: boolean;
  signal?: AbortSignal;
}

export interface CompileResult {
  blueprint: PotentialBlueprint;
  validation: BlueprintValidationResult;
  receipt?: ModelUsageReceipt;
}

const COMPILER_SYSTEM_PROMPT = [
  '你是隐德来希入场潜质编译器（PotentialCompiler）。',
  '只输出一个合法 JSON 对象（PotentialBlueprint），不得包含解释或代码块。',
  '只能使用 CompileInput 中已登记的 registeredQuantities、consequenceCeiling 与 causalWhitelist。',
  '严禁凭空创造守恒存量（conserved: true），严禁引入主角心愿或标签化宿命规则。',
  '描述中未给定的尺寸、历史与参数必须记入 gaps，不得臆测补全。',
].join('');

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
    const raw = compileWithTemplates(input);
    const validation = validateBlueprint(raw, input);
    return {
      blueprint: validation.sanitizedBlueprint ?? raw,
      validation,
    };
  }

  async compile(input: CompileInput, options: CompileOptions = {}): Promise<CompileResult> {
    assertNeutralCompileInput(input);

    const useLlm =
      this.gateway !== undefined &&
      this.gateway.mode !== 'offline' &&
      options.preferLlm !== false;

    if (useLlm && this.gateway) {
      const neutralPayload = {
        elementDescription: input.elementDescription,
        placeId: input.placeId,
        placeLabel: input.placeLabel ?? null,
        placeTraits: input.placeTraits ?? {},
        adjacentPlaces: input.adjacentPlaces,
        calendar: input.calendar,
        ambient: input.ambient,
        registeredQuantities: input.registeredQuantities,
        consequenceCeiling: input.consequenceCeiling,
        causalWhitelist: input.causalWhitelist,
      };

      const { data, receipt } = await this.gateway.callJson<PotentialBlueprint>({
        task: 'COMPILE',
        systemPrompt: COMPILER_SYSTEM_PROMPT,
        userPayload: neutralPayload,
        confirmedByUser: options.confirmedByUser,
        signal: options.signal,
      });

      const candidate: PotentialBlueprint = {
        ...data,
        sourceDescription: input.elementDescription,
        compilerMode: 'llm',
      };
      const validation = validateBlueprint(candidate, input);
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

      const fallback = this.compileSync(input);
      return {
        blueprint: fallback.blueprint,
        validation: fallback.validation,
        receipt: {
          ...receipt,
          fallbackUsed: true,
        },
      };
    }

    return this.compileSync(input);
  }
}
