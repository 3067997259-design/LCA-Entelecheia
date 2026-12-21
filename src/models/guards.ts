import type {
  ConsequenceTier,
  M5SpeechOutput,
  M6ShotCandidate,
  ObservationRecord,
  Tick,
} from '../types.ts';
import type { SpeechViewSlice } from '../epistemic/index.ts';
import { copy } from '../kernel/index.ts';

export const RLHF_MORALIZING_CLICHES: readonly string[] = [
  '总而言之',
  '这大概就是青春吧',
  '让人不禁感叹',
  '我们要珍惜当下',
  '总得来说',
  '综上所述',
  '这就是生活的意义吧',
  '岁月静好莫过于此',
  '不经意间温暖了时光',
  '让我们带着这份美好继续前行',
];

export interface M5GuardResult {
  valid: boolean;
  violations: string[];
  matchedCliches: string[];
  sanitizedOutput: M5SpeechOutput;
}

/**
 * Strips RLHF moralizing / essay wrap-up clichés from candidate dialogue or narration lines.
 */
export function stripMoralizingCliches(text: string): {
  cleanedText: string;
  matchedCliches: string[];
} {
  const matchedCliches: string[] = [];
  let cleaned = text;

  for (const cliche of RLHF_MORALIZING_CLICHES) {
    if (text.includes(cliche)) {
      matchedCliches.push(cliche);
    }
    if (cleaned.includes(cliche)) {
      const escaped = cliche.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      cleaned = cleaned.replace(
        new RegExp(`[，,。！？；\\s]*[^，,。！？；\\n]*${escaped}[^，,。！？；\\n]*[。！？]?`, 'g'),
        ''
      );
      if (cleaned.includes(cliche)) {
        cleaned = cleaned.split(cliche).join('');
      }
    }
  }

  cleaned = cleaned
    .replace(/^[，,、；\s]+/, '')
    .replace(/[，,、；]+([。！？!?])/g, '$1')
    .replace(/[，,、；\s]+$/, '')
    .trim();
  return { cleanedText: cleaned, matchedCliches };
}

/**
 * Negation-aware & question-aware detector for first-person eyewitness claims (`mode: 'seen'`).
 * Matches affirmative claims like `"我亲眼看到..."` / `"我刚在岸边亲眼看见..."` while
 * allowing truthful disclaimers like `"我赶到时没亲眼撞见盛景"` or questions `"你亲眼看到了吗？"`.
 */
export function hasAffirmativeFirstPersonEyewitnessClaim(text: string): boolean {
  const clauses = text
    .split(/[。！？!?\n；;]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  for (const clause of clauses) {
    // Skip direct second-person questions
    if (/你.{0,8}亲眼/.test(clause) && !/我.{0,8}亲眼/.test(clause)) {
      continue;
    }

    const regex = /我([^，,。！？]{0,12}?)亲眼(看到|看见|见到|目睹|撞见|瞧见|所见|看)/g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(clause)) !== null) {
      const between = match[1] ?? '';
      const prefixStart = Math.max(0, match.index - 4);
      const before = clause.slice(prefixStart, match.index) + between;
      if (/(没|没有|未|并未|并没有|并没|不是|不算|也没|却没|未能)/.test(before)) {
        continue;
      }
      return true;
    }
  }
  return false;
}

function buildShareableLookup(
  shareable: ObservationRecord[]
): Map<string, ObservationRecord[]> {
  const map = new Map<string, ObservationRecord[]>();
  const add = (key: string, obs: ObservationRecord): void => {
    const existing = map.get(key);
    if (existing) existing.push(obs);
    else map.set(key, [obs]);
  };

  for (const obs of shareable) {
    add(obs.ref, obs);
    add(obs.id, obs);
    add(`o:${obs.id}`, obs);
  }
  return map;
}

/**
 * Validates `M5SpeechOutput` against `SpeechViewSlice`:
 * 1. Every citation `ref` must exist in `speechSlice.shareableWithAudience`.
 * 2. Rejects claiming `mode: 'seen'` (in citations or `"我亲眼看到..."` text) when underlying
 *    evidence is only `mode === 'heard'` (or `'inferred'`).
 * 3. Rejects leaking `withheldPrivate` subjects, labels, or private DM contents.
 * 4. Rejects/strips RLHF moralizing wrap-up clichés.
 */
export function validateM5Speech(
  output: M5SpeechOutput,
  speechSlice: SpeechViewSlice,
  options?: { allowStripCliches?: boolean }
): M5GuardResult {
  const violations: string[] = [];

  if (!output || typeof output.text !== 'string' || !Array.isArray(output.citations)) {
    return {
      valid: false,
      violations: ['invalid-m5-shape'],
      matchedCliches: [],
      sanitizedOutput: { text: '', citations: [] },
    };
  }

  const shareableMap = buildShareableLookup(speechSlice.shareableWithAudience);
  const withheldRefSet = new Set<string>();
  for (const w of speechSlice.withheldPrivate) {
    withheldRefSet.add(w.ref);
    withheldRefSet.add(w.id);
    withheldRefSet.add(`o:${w.id}`);
  }

  let hasValidSeenCitationOrBasis = false;
  for (const obs of speechSlice.shareableWithAudience) {
    if (obs.mode === 'seen') {
      hasValidSeenCitationOrBasis = true;
    }
  }

  for (const cit of output.citations) {
    if (!cit || typeof cit.ref !== 'string') {
      violations.push('malformed-citation');
      continue;
    }
    if (withheldRefSet.has(cit.ref) && !shareableMap.has(cit.ref)) {
      violations.push(`leaked-withheld-citation:${cit.ref}`);
      continue;
    }
    const matchedObsList = shareableMap.get(cit.ref);
    if (!matchedObsList || matchedObsList.length === 0) {
      violations.push(`unauthorized-citation:${cit.ref}`);
      continue;
    }

    if (cit.mode === 'seen') {
      const supportsSeen = matchedObsList.some((o) => o.mode === 'seen');
      if (!supportsSeen) {
        violations.push(`fabricated-eyewitness-citation:${cit.ref}`);
      }
    }
    if (cit.mode === 'self') {
      const supportsSelf = matchedObsList.some(
        (o) => o.mode === 'self' || o.mode === 'seen'
      );
      if (!supportsSelf) {
        violations.push(`fabricated-self-citation:${cit.ref}`);
      }
    }
  }

  // Check text for affirmative "我亲眼看到..." claims when speaker only has `heard`/`inferred`!
  if (hasAffirmativeFirstPersonEyewitnessClaim(output.text)) {
    const citedSeen = output.citations.some((c) => {
      const list = shareableMap.get(c.ref);
      return Boolean(list && list.some((o) => o.mode === 'seen'));
    });
    if (!hasValidSeenCitationOrBasis || (output.citations.length > 0 && !citedSeen)) {
      violations.push('fabricated-eyewitness-text');
    }
  }

  // Check text for leaked `withheldPrivate` subjects, entity labels, or private DM bodies
  const shareableTokens = new Set<string>();
  for (const s of speechSlice.shareableWithAudience) {
    shareableTokens.add(s.subject);
    const lbl = speechSlice.entityLabels[s.subject];
    if (lbl) shareableTokens.add(lbl);
  }

  const forbiddenTokens = new Set<string>(speechSlice.privateSubjectLabels);
  for (const priv of speechSlice.withheldPrivate) {
    if (!shareableTokens.has(priv.subject)) {
      forbiddenTokens.add(priv.subject);
      const lbl = speechSlice.entityLabels[priv.subject];
      if (lbl && !shareableTokens.has(lbl)) {
        forbiddenTokens.add(lbl);
      }
    }
    if (typeof priv.detail?.body === 'string' && priv.detail.body.trim().length >= 4) {
      forbiddenTokens.add(priv.detail.body.trim());
    }
    if (typeof priv.detail?.secretText === 'string' && priv.detail.secretText.trim().length >= 2) {
      forbiddenTokens.add(priv.detail.secretText.trim());
    }
  }

  for (const token of forbiddenTokens) {
    if (token.length >= 2 && output.text.includes(token)) {
      violations.push(`leaked-withheld-private:${token}`);
    }
  }

  const { cleanedText: clicheCleaned, matchedCliches } = stripMoralizingCliches(output.text);
  if (matchedCliches.length > 0 && !options?.allowStripCliches) {
    for (const c of matchedCliches) {
      violations.push(`rlhf-cliche:${c}`);
    }
  }

  let cleanedText = clicheCleaned;
  const personaBanned = speechSlice.speakerPersona?.bannedPhrases ?? [];
  for (const phrase of personaBanned) {
    if (!phrase || phrase.length < 2) continue;
    if (output.text.includes(phrase)) {
      if (!matchedCliches.includes(phrase)) {
        matchedCliches.push(phrase);
      }
      if (!options?.allowStripCliches) {
        violations.push(`persona-banned-phrase:${phrase}`);
      } else {
        cleanedText = cleanedText.split(phrase).join('').trim();
      }
    }
  }

  const sanitizedOutput: M5SpeechOutput = {
    ...copy(output),
    text: cleanedText,
  };

  return {
    valid: violations.length === 0,
    violations,
    matchedCliches,
    sanitizedOutput,
  };
}

/**
 * Motif Cooldown Ledger (Doc 21 §3.4):
 * Tracks motif keys across ticks to suppress repetitive atmospheric/camera beats,
 * while NEVER blocking direct factual answers when queried.
 */
export class MotifCooldownLedger {
  readonly defaultCooldownTicks: number;
  private lastEmittedAt = new Map<string, Tick>();
  private emitCounts = new Map<string, number>();

  constructor(defaultCooldownTicks = 1440) {
    this.defaultCooldownTicks = Math.max(1, defaultCooldownTicks);
  }

  recordMotif(motifKey: string, at: Tick): void {
    const prevAt = this.lastEmittedAt.get(motifKey);
    if (prevAt === undefined || at >= prevAt) {
      this.lastEmittedAt.set(motifKey, at);
    }
    this.emitCounts.set(motifKey, (this.emitCounts.get(motifKey) ?? 0) + 1);
  }

  isCoolingDown(motifKey: string, at: Tick, cooldownTicks?: number): boolean {
    const prevAt = this.lastEmittedAt.get(motifKey);
    if (prevAt === undefined) return false;
    const windowTicks = cooldownTicks ?? this.defaultCooldownTicks;
    return at - prevAt < windowTicks;
  }

  canEmitMotif(
    motifKey: string,
    at: Tick,
    options?: { isDirectFactualAnswer?: boolean; cooldownTicks?: number }
  ): boolean {
    if (options?.isDirectFactualAnswer === true) {
      return true;
    }
    return !this.isCoolingDown(motifKey, at, options?.cooldownTicks);
  }

  filterShotCandidates(
    candidates: M6ShotCandidate[],
    at: Tick,
    options?: { cooldownTicks?: number; recordAccepted?: boolean }
  ): { accepted: M6ShotCandidate[]; cooledDown: M6ShotCandidate[] } {
    const accepted: M6ShotCandidate[] = [];
    const cooledDown: M6ShotCandidate[] = [];
    const recordAccepted = options?.recordAccepted !== false;

    for (const cand of candidates) {
      if (this.isCoolingDown(cand.motifKey, at, options?.cooldownTicks)) {
        cooledDown.push(copy(cand));
      } else {
        accepted.push(copy(cand));
        if (recordAccepted) {
          this.recordMotif(cand.motifKey, at);
        }
      }
    }

    return { accepted, cooledDown };
  }

  getCount(motifKey: string): number {
    return this.emitCounts.get(motifKey) ?? 0;
  }
}

/**
 * Doc 21 §4.3 Restraint System Rules:
 * Injected whenever the book's `ConsequenceTier` ceiling is explicitly raised to `'L3'` or `'L4'`.
 * Returns an empty array for `'L1'` and `'L2'`.
 */
export function getRestraintSystemRules(ceiling: ConsequenceTier): string[] {
  if (ceiling !== 'L3' && ceiling !== 'L4') {
    return [];
  }
  return [
    '1. 禁止单步瞬发：高烈度转态必须经历有依据、能被察觉的征兆与有效回应窗口，沉默不算同意；上限开启后生活同样可以保持平静，严禁把高烈度当成创作KPI。',
    '2. 动机内生，严禁飞来横祸：沉重走向须源于人物长期目标、实际处境与具体两难，不得为制造戏剧冲突强扭人物性格；存在更克制且符合既成条件的代价时优先采用。',
    '3. 表达去煽情化：越是沉重的转折，台词与叙述越要压住哭腔与抒情点题总结，只呈现克制的具体动作细节与留白。',
  ];
}
