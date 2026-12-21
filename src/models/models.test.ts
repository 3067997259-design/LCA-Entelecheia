import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type {
  AffordanceVerb,
  AmbientField,
  CalendarTime,
  CompileInput,
  PotentialBlueprint,
  QuantitySpec,
} from '../types.ts';
import { Draft, Tables } from '../kernel/index.ts';
import {
  advanceMessageDelivery,
  agreePromise,
  proposePromise,
  recordObservation,
  sliceForDecision,
  sliceForNeutralLayout,
  sliceForPublicWindow,
  sliceForSpeech,
  submitMessage,
} from '../epistemic/index.ts';
import {
  compileWithTemplates,
  PotentialCompiler,
  validateBlueprint,
} from '../compiler/index.ts';
import {
  getRestraintSystemRules,
  ModelCallError,
  ModelGateway,
  MotifCooldownLedger,
  runM1SpeechAct,
  runM2Decision,
  runM3NeutralLayout,
  runM4PublicOpportunity,
  runM5GroundedSpeech,
  runM6NarrationAndShots,
  stripMoralizingCliches,
  validateM5Speech,
  wrapDelegateResponse,
} from './index.ts';

function commit(tables: Tables, draft: Draft, seq: number, domain = 'models-test'): void {
  draft.invalidate();
  tables.apply(draft.toJournalRow(seq, domain));
}

const STANDARD_QUANTITIES: QuantitySpec[] = [
  { name: 'water', unit: 'unit', kind: 'stock', conserved: true, min: 0, max: 100 },
  { name: 'solute', unit: 'unit', kind: 'stock', conserved: true, min: 0, max: 100, carrier: 'water' },
  { name: 'units', unit: 'item', kind: 'stock', conserved: true, min: 0, max: 200 },
  { name: 'petals', unit: 'petal', kind: 'stock', conserved: true, min: 0, max: 200 },
  { name: 'bud_vitality', unit: 'pt', kind: 'counter', conserved: false, min: 0, max: 100 },
  { name: 'viability', unit: 'pt', kind: 'counter', conserved: false, min: 0, max: 100 },
  { name: 'enthusiasm', unit: 'pt', kind: 'counter', conserved: false, min: 0, max: 100 },
  { name: 'warmth', unit: 'C', kind: 'intensity', conserved: false, min: -30, max: 100 },
  { name: 'frost_shield', unit: 'lvl', kind: 'intensity', conserved: false, min: 0, max: 3 },
];

const DEFAULT_WHITELIST = ['flow', 'equilibrate', 'metabolism', 'bifurcate'];

function makeCompileInput(
  elementDescription: string,
  season: CalendarTime['season'] = 'winter',
  temperatureC = -2
): CompileInput {
  const calendar: CalendarTime = {
    tick: 100,
    day: 1,
    minuteOfDay: 100,
    hour: 1,
    minute: 40,
    season,
    dayOfSeason: 1,
    formatted: 'Day 1 01:40',
  };
  const ambient: AmbientField = {
    season,
    weather: season === 'winter' ? 'frost' : 'breeze',
    temperatureC,
    humidity: 60,
    windLevel: 2,
    crowdDensityByPlace: { 'west-bank': 2 },
  };
  return {
    elementDescription,
    placeId: 'west-bank',
    placeLabel: '河湾西岸',
    placeTraits: {},
    adjacentPlaces: [
      { id: 'slow-bend', label: '缓流回水弯', traits: { water: true } },
    ],
    calendar,
    ambient,
    registeredQuantities: STANDARD_QUANTITIES,
    consequenceCeiling: 'L2',
    causalWhitelist: DEFAULT_WHITELIST,
  };
}

test('L4 PotentialCompiler & Validator: winter cherry frostbite + petal_raft drift, bookstore, angler + folding_stool, physical gaps & conservation/cycle/ceiling validation', async () => {
  const compiler = new PotentialCompiler();

  // 1. Winter cherry tree adjacent to slow-bend water
  const winterCherry = compiler.compileSync(makeCompileInput('冬日野樱树', 'winter', -3));
  assert.equal(winterCherry.validation.valid, true);
  assert.equal(winterCherry.blueprint.entities[0].caps.includes('flora'), true);
  assert.equal(winterCherry.blueprint.entities[0].caps.includes('anchor'), true);
  assert.equal(
    winterCherry.blueprint.processes.some(
      (p) => p.kind === 'equilibrate' && p.quantity === 'bud_vitality'
    ),
    true
  );
  const frostBif = winterCherry.blueprint.processes.find(
    (p) => p.kind === 'bifurcate' && p.watchQuantity === 'bud_vitality' && p.threshold === 20
  );
  assert.ok(frostBif);
  assert.equal(frostBif.consequenceTier, 'L2');
  assert.deepEqual(frostBif.transition?.patchV, {
    frostbitten: true,
    blossoms: 0,
    leaves: 1,
  });
  const drift = winterCherry.blueprint.processes.find((p) => p.spawn?.spawnKind === 'petal_raft');
  assert.ok(drift);
  assert.equal(drift.spawn?.targetEntity, 'slow-bend');
  assert.equal(drift.spawn?.spawnLabel, '花筏');
  assert.ok(winterCherry.blueprint.newAffordances.includes('wrapProtect'));

  // 2. Bookstore (`viability: 60`, upkeep drain, L2 closure, community_venue >= 85)
  const shopRes = compiler.compileSync(makeCompileInput('街角新书店', 'spring', 16));
  assert.equal(shopRes.validation.valid, true);
  const shopEnt = shopRes.blueprint.entities[0];
  assert.deepEqual(shopEnt.caps, ['station', 'surface', 'market', 'anchor']);
  assert.equal(shopEnt.v.viability, 60);
  assert.ok(shopRes.blueprint.newAffordances.includes('visitStation'));
  assert.ok(
    shopRes.blueprint.processes.some((p) =>
      p.transition?.addTags?.includes('community_venue')
    )
  );

  // 3. Angler (`person` + `routine` P2, `enthusiasm: 50`, owned `折凳`, `teach_fishing`)
  const anglerRes = compiler.compileSync(makeCompileInput('河边钓客', 'spring', 18));
  assert.equal(anglerRes.validation.valid, true);
  assert.equal(anglerRes.blueprint.entities.length, 2);
  const angler = anglerRes.blueprint.entities.find((e) => e.caps.includes('person'));
  const stool = anglerRes.blueprint.entities.find((e) => e.kind === 'folding_stool');
  assert.ok(angler && stool);
  assert.equal(angler.v.enthusiasm, 50);
  assert.equal(stool.label, '折凳');
  assert.ok(stool.caps.includes('portable') && stool.caps.includes('surface'));
  assert.ok(anglerRes.blueprint.newAffordances.includes('teach_fishing'));

  // 4. Bridge, straw mat, easel, teapot, paper bag record unspecified gaps instead of guessing
  for (const desc of ['下游木桥', '护树草帘', '旧画架', '青瓷茶壶', '随身纸袋']) {
    const res = compileWithTemplates(makeCompileInput(desc, 'spring', 16));
    assert.equal(validateBlueprint(res, makeCompileInput(desc, 'spring', 16)).valid, true);
    assert.ok(res.gaps.length >= 1);
  }

  // 5. Rejects non-neutral CompileInput smuggling protagonist wish!
  const biasedInput = {
    ...makeCompileInput('旧书店'),
    userWish: '希望桃子和晴汐在这里偶遇',
  } as unknown as CompileInput;
  assert.throws(() => compiler.compileSync(biasedInput), /non-neutral-compile-input/);

  // 6. Validator catches free conserved stock creation, same-tick process cycles, causal whitelist, and L4 ceiling violation!
  const badBlueprint: PotentialBlueprint = {
    blueprintId: 'bp_bad',
    sourceDescription: '违规永动机泉眼',
    entities: [
      {
        localKey: 'fountain_1',
        label: '泉眼',
        kind: 'fountain',
        caps: ['vessel', 'anchor'],
        v: { water: 5, bud_vitality: 50, enthusiasm: 50 },
        limits: { water: 100, bud_vitality: 100, enthusiasm: 100 },
      },
    ],
    relations: [{ kind: 'at', from: 'fountain_1', to: 'west-bank' }],
    processes: [
      // Free conserved water creation!
      {
        id: 'free_water',
        kind: 'metabolism',
        subjectId: 'fountain_1',
        quantity: 'water',
        deltaPerCycle: 10,
      },
      // Same-tick dependency cycle: bud_vitality -> enthusiasm -> bud_vitality!
      {
        id: 'cyc_a',
        kind: 'bifurcate',
        subjectId: 'fountain_1',
        watchQuantity: 'bud_vitality',
        operator: '<=',
        threshold: 30,
        consequenceTier: 'L1',
        transition: { patchV: { enthusiasm: 10 } },
      },
      {
        id: 'cyc_b',
        kind: 'bifurcate',
        subjectId: 'fountain_1',
        watchQuantity: 'enthusiasm',
        operator: '<=',
        threshold: 20,
        consequenceTier: 'L4', // Exceeds L2 ceiling with no fallback!
        transition: { patchV: { bud_vitality: 10 } },
      },
    ],
    newAffordances: [],
    gaps: [],
    compilerMode: 'llm',
  };

  const badCheck = validateBlueprint(badBlueprint, {
    registeredQuantities: STANDARD_QUANTITIES,
    consequenceCeiling: 'L2',
    causalWhitelist: ['equilibrate'], // rejects 'metabolism' & 'bifurcate'!
  });
  assert.equal(badCheck.valid, false);
  assert.ok(badCheck.errors.some((e) => e.startsWith('conservation:free-stock-metabolism')));
  assert.ok(badCheck.errors.some((e) => e.startsWith('cycle:process-dependency')));
  assert.ok(badCheck.errors.some((e) => e.startsWith('consequence-ceiling-exceeded')));
  assert.ok(badCheck.errors.some((e) => e.startsWith('causal-whitelist-rejected')));

  // 7. Async LLM compile hook via ModelGateway ('delegate') seamlessly falls back to template if LLM output violates conservation
  const badLlmGateway = new ModelGateway(
    { mode: 'delegate', model: 'mock-compiler' },
    { delegate: () => badBlueprint as unknown as Record<string, unknown> }
  );
  const llmCompiler = new PotentialCompiler({ gateway: badLlmGateway });
  const fallbackRes = await llmCompiler.compile(makeCompileInput('春日野樱树', 'spring', 16));
  assert.equal(fallbackRes.validation.valid, true);
  assert.equal(fallbackRes.blueprint.compilerMode, 'template');
  assert.equal(fallbackRes.receipt?.fallbackUsed, true);
});

test('L5 ModelGateway: all HTTP wire protocols, mandatory confirmedByUser gate, hard token/request budget & zero-secret Cherry Studio ModelCallError', async () => {
  const SECRET_KEY = 'sk-super-secret-do-not-leak-998877';

  // Start local loopback mock provider server in-process
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('x-request-id', 'req_cherry_1001');

      if (req.url?.includes('fail401')) {
        res.statusCode = 401;
        res.end(
          JSON.stringify({
            error: {
              code: 'invalid_api_key',
              message: `Key ${SECRET_KEY} rejected by upstream`,
            },
          })
        );
        return;
      }

      if (req.url?.includes(':generateContent')) {
        // Gemini wire response
        res.end(
          JSON.stringify({
            candidates: [
              {
                finishReason: 'STOP',
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        intent: 'greet',
                        topics: [],
                        claims: [],
                      }),
                    },
                  ],
                },
              },
            ],
            usageMetadata: {
              promptTokenCount: 20,
              candidatesTokenCount: 10,
              totalTokenCount: 30,
            },
          })
        );
        return;
      }

      if (req.url?.endsWith('/messages')) {
        // Anthropic messages wire response
        res.end(
          JSON.stringify({
            stop_reason: 'end_turn',
            content: [{ type: 'text', text: JSON.stringify({ ok: true }) }],
            usage: { input_tokens: 15, output_tokens: 5 },
          })
        );
        return;
      }

      if (req.url?.endsWith('/responses')) {
        // OpenAI responses wire response
        res.end(
          JSON.stringify({
            status: 'completed',
            output: [
              {
                type: 'message',
                role: 'assistant',
                content: [{ type: 'output_text', text: JSON.stringify({ ok: true }) }],
              },
            ],
            usage: { input_tokens: 12, output_tokens: 8, total_tokens: 20 },
          })
        );
        return;
      }

      // OpenAI chat / chat-completion wire response
      res.end(
        JSON.stringify({
          choices: [
            {
              finish_reason: 'stop',
              message: { content: JSON.stringify({ ok: true }) },
            },
          ],
          usage: { prompt_tokens: 25, completion_tokens: 15, total_tokens: 40 },
        })
      );
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  try {
    const gw = new ModelGateway(
      {
        mode: 'chat-completion',
        url: `http://127.0.0.1:${port}/v1`,
        model: 'gpt-4.1-mini',
        apiKey: SECRET_KEY,
      },
      {
        budget: {
          maxRequests: 4,
          maxTotalTokens: 85,
          requireExplicitConfirmation: true,
          confirmedByUser: false,
        },
      }
    );

    // 1. Unconfirmed real HTTP call MUST throw structured ModelCallError BEFORE hitting network!
    await assert.rejects(
      () =>
        gw.callJson({
          task: 'M1',
          systemPrompt: 'test',
          userPayload: { hello: 1 },
        }),
      (err: unknown) => {
        assert.ok(err instanceof ModelCallError);
        assert.equal(err.code, 'unconfirmed_paid_call');
        assert.match(err.reason, /^⚠ /);
        assert.equal(JSON.stringify(err.toDisplayDetails()).includes(SECRET_KEY), false);
        return true;
      }
    );

    // 2. With confirmedByUser: true, chat-completion, responses, messages, and gemini all succeed
    const rChat = await gw.callJson<{ ok: boolean }>({
      task: 'M2',
      systemPrompt: 'test',
      userPayload: { step: 1 },
      confirmedByUser: true,
    });
    assert.equal(rChat.data.ok, true);
    assert.equal(rChat.receipt.totalTokens, 40);
    assert.equal(rChat.receipt.requestId, 'req_cherry_1001');

    gw.updateConfig({
      mode: 'responses',
      url: `http://127.0.0.1:${port}/v1`,
      model: 'o4-mini',
      apiKey: SECRET_KEY,
    });
    const rResp = await gw.callJson<{ ok: boolean }>({
      task: 'M2',
      systemPrompt: 'test',
      userPayload: { step: 2 },
      confirmedByUser: true,
    });
    assert.equal(rResp.data.ok, true);
    assert.equal(rResp.receipt.totalTokens, 20);

    gw.updateConfig({
      mode: 'gemini',
      url: `http://127.0.0.1:${port}/v1beta`,
      model: 'gemini-2.5-flash',
      apiKey: SECRET_KEY,
    });
    const rGem = await gw.callJson<Record<string, unknown>>({
      task: 'M1',
      systemPrompt: 'test',
      userPayload: { step: 3 },
      confirmedByUser: true,
    });
    assert.equal(rGem.data.intent, 'greet');
    assert.equal(rGem.receipt.totalTokens, 30);

    // Total tokens used = 40 + 20 + 30 = 90 >= maxTotalTokens (85) -> next call blocked by token budget!
    gw.updateConfig({
      mode: 'messages',
      url: `http://127.0.0.1:${port}/v1`,
      model: 'claude-3-7-sonnet',
      apiKey: SECRET_KEY,
    });
    await assert.rejects(
      () =>
        gw.callJson({
          task: 'M5',
          systemPrompt: 'test',
          userPayload: { step: 4 },
          confirmedByUser: true,
        }),
      (err: unknown) => {
        assert.ok(err instanceof ModelCallError);
        assert.equal(err.code, 'budget_tokens_exceeded');
        return true;
      }
    );

    // 3. HTTP 401 diagnostic never leaks SECRET_KEY even when upstream echoes it in error message!
    const errGw = new ModelGateway(
      {
        mode: 'messages',
        url: `http://127.0.0.1:${port}/fail401/v1`,
        model: 'claude-3-7-sonnet',
        apiKey: SECRET_KEY,
      },
      { budget: { maxRequests: 5, maxTotalTokens: 1000, confirmedByUser: true } }
    );
    await assert.rejects(
      () =>
        errGw.callJson({
          task: 'M5',
          systemPrompt: 'test',
          userPayload: {},
        }),
      (err: unknown) => {
        assert.ok(err instanceof ModelCallError);
        assert.equal(err.status, 401);
        assert.equal(err.code, 'invalid_api_key');
        assert.equal(err.requestId, 'req_cherry_1001');
        assert.equal(err.message.includes(SECRET_KEY), false);
        assert.equal(err.reason.includes(SECRET_KEY), false);
        assert.equal(JSON.stringify(err.toDisplayDetails()).includes(SECRET_KEY), false);
        return true;
      }
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('L5 M2 General Offline Solver: deadline urgency, distracted pass-through, 2-step rigid board assembly, winter wrapProtect, petal_raft observe->collectSample->DM & giveBack', async () => {
  const verbs: AffordanceVerb[] = [
    { op: 'wait', requiredFields: [] },
    { op: 'move', requiredFields: ['toPlaceId'] },
    { op: 'observe', requiredFields: ['targetId'] },
    { op: 'take', requiredFields: ['itemId'] },
    { op: 'place', requiredFields: ['itemId'], optionalFields: ['baseId', 'baseIds'] },
    { op: 'wrapProtect', requiredFields: ['targetId'] },
    { op: 'collectSample', requiredFields: ['targetId', 'containerId'] },
    { op: 'sendMessage', requiredFields: ['to', 'channel', 'body'] },
    { op: 'fulfillPromise', requiredFields: ['promiseId'] },
    { op: 'giveBack', requiredFields: ['itemId', 'toId'] },
  ];

  // Case A: 2-step support assembly (paired easel + rigid board -> heavy crate)
  {
    const tables = new Tables();
    const d = new Draft(tables, 10, 'm2-assembly');
    d.spawnEntity({ id: 'studio', label: '画材铺后院', kind: 'place', caps: ['place', 'anchor'] });
    d.spawnEntity({ id: 'q', label: '晴汐', kind: 'person', caps: ['person'] });
    d.link('at', 'q', 'studio');

    d.spawnEntity({
      id: 'easel',
      label: '成对木马架',
      kind: 'easel',
      caps: ['surface', 'anchor'],
      v: { seat: 'paired', area: 2, limit: 12 },
      limits: { load: 12 },
    });
    d.link('at', 'easel', 'studio');

    d.spawnEntity({
      id: 'board',
      label: '硬木长板',
      kind: 'board',
      caps: ['portable', 'surface', 'rigid'],
      v: { seat: 'flat', mass: 2, area: 4, limit: 10 },
      limits: { load: 10 },
    });
    d.link('at', 'board', 'studio');

    d.spawnEntity({
      id: 'clay-box',
      label: '潮湿陶土箱',
      kind: 'crate',
      caps: ['portable', 'material'],
      v: { mass: 4, area: 2, water: 3 },
      limits: { water: 5 },
    });
    d.link('held', 'clay-box', 'q');
    commit(tables, d, 1);

    // Step 1: places rigid board onto paired easel first!
    const step1 = await runM2Decision({
      slice: sliceForDecision(tables, 'q', 10),
      availableVerbs: verbs,
    });
    assert.equal(step1.output.op, 'place');
    assert.equal(step1.output.args.itemId, 'board');
    assert.equal(step1.output.args.baseId, 'easel');

    // Apply Step 1 (`board` on `easel`), then Step 2 places `clay-box` onto `board`!
    const d2 = new Draft(tables, 12, 'm2-assembly-2');
    d2.unlink('at', 'board', null);
    d2.link('on', 'board', 'easel');
    commit(tables, d2, 2);

    const step2 = await runM2Decision({
      slice: sliceForDecision(tables, 'q', 12),
      availableVerbs: verbs,
    });
    assert.equal(step2.output.op, 'place');
    assert.equal(step2.output.args.itemId, 'clay-box');
    assert.equal(step2.output.args.baseId, 'board');
  }

  // Case B: Winter flora wrapProtect + Distracted pass-through + Urgent deadline override
  {
    const tables = new Tables();
    const d = new Draft(tables, 20, 'm2-winter');
    d.spawnEntity({ id: 'bank', label: '西岸', kind: 'place', caps: ['place', 'anchor'] });
    d.spawnEntity({ id: 'bridge', label: '下游木桥', kind: 'place', caps: ['place', 'anchor'] });
    d.spawnEntity({ id: 't', label: '桃子', kind: 'person', caps: ['person'] });
    d.spawnEntity({ id: 'q', label: '晴汐', kind: 'person', caps: ['person'] });
    d.link('at', 't', 'bank');
    d.spawnEntity({
      id: 'cherry',
      label: '冬栽樱树',
      kind: 'cherry_tree',
      caps: ['flora', 'anchor'],
      v: { bud_vitality: 40, frost_shield: 0, plantedSeason: 'winter' },
    });
    d.link('at', 'cherry', 'bank');
    commit(tables, d, 1);

    const wrapDec = await runM2Decision({
      slice: sliceForDecision(tables, 't', 20),
      availableVerbs: verbs,
      season: 'winter',
    });
    assert.equal(wrapDec.output.op, 'wrapProtect');
    assert.equal(wrapDec.output.args.targetId, 'cherry');

    // Distracted actor skips non-urgent flora care -> 'wait'
    const dDist = new Draft(tables, 21, 'm2-dist');
    dDist.alter('t', {}, { attention: { interests: [], distracted: true } });
    commit(tables, dDist, 2);
    const distDec = await runM2Decision({
      slice: sliceForDecision(tables, 't', 21),
      availableVerbs: verbs,
      season: 'winter',
    });
    assert.equal(distDec.output.op, 'wait');

    // Urgent promise deadline <= 30 overrides distraction -> moves to appointment place!
    const dProm = new Draft(tables, 22, 'm2-urgent');
    const prom = proposePromise(dProm, {
      proposer: 'q',
      counterparty: 't',
      content: '木桥碰头',
      placeId: 'bridge',
      dueAt: 40,
    });
    agreePromise(dProm, prom.id, 't');
    commit(tables, dProm, 3);

    const urgentDec = await runM2Decision({
      slice: sliceForDecision(tables, 't', 22),
      availableVerbs: verbs,
    });
    assert.equal(urgentDec.output.op, 'move');
    assert.equal(urgentDec.output.args.toPlaceId, 'bridge');
  }

  // Case C: Petal raft observe -> collectSample into paper-bag -> sendMessage DM to bonded friend, then giveBack borrowed stool
  {
    const tables = new Tables();
    const d = new Draft(tables, 100, 'm2-hana');
    d.spawnEntity({ id: 'bend', label: '缓流回水弯', kind: 'place', caps: ['place', 'anchor'] });
    d.spawnEntity({ id: 'q', label: '晴汐', kind: 'person', caps: ['person'] });
    d.spawnEntity({ id: 't', label: '桃子', kind: 'person', caps: ['person'] });
    d.link('at', 'q', 'bend');
    d.link('bonded', 'q', 't');
    d.spawnEntity({
      id: 'paper-bag',
      label: '随身纸袋',
      kind: 'bag',
      caps: ['portable', 'pouch', 'catcher'],
    });
    d.link('held', 'paper-bag', 'q');
    d.spawnEntity({
      id: 'raft',
      label: '花筏',
      kind: 'petal_raft',
      caps: ['surface', 'organic'],
      v: { petals: 8, dispersed: false },
    });
    d.link('at', 'raft', 'bend');
    commit(tables, d, 1);

    // 1) Observe
    const s1 = await runM2Decision({
      slice: sliceForDecision(tables, 'q', 100),
      availableVerbs: verbs,
    });
    assert.equal(s1.output.op, 'observe');

    const d2 = new Draft(tables, 102, 'm2-hana-2');
    recordObservation(d2, {
      who: 'q',
      placeId: 'bend',
      mode: 'seen',
      topic: 'petal_raft',
      subject: 'raft',
      ref: 'evt:102',
      salience: 2,
    });
    commit(tables, d2, 2);

    // 2) Collect sample into paper-bag
    const s2 = await runM2Decision({
      slice: sliceForDecision(tables, 'q', 102),
      availableVerbs: verbs,
    });
    assert.equal(s2.output.op, 'collectSample');
    assert.equal(s2.output.args.containerId, 'paper-bag');

    const d3 = new Draft(tables, 104, 'm2-hana-3');
    d3.spawnEntity({ id: 'petal-1', label: '樱花瓣', kind: 'petal', caps: ['portable', 'organic'] });
    d3.link('inside', 'petal-1', 'paper-bag');
    commit(tables, d3, 3);

    // 3) Send DM to bonded friend Taozi (without leaking paper-bag!)
    const s3 = await runM2Decision({
      slice: sliceForDecision(tables, 'q', 104),
      availableVerbs: verbs,
    });
    assert.equal(s3.output.op, 'sendMessage');
    assert.equal(s3.output.args.to, 't');
    assert.equal(String(s3.output.args.body).includes('纸袋'), false);

    // 4) Once notified & no longer busy, returns borrowed stool via giveBack
    const d4 = new Draft(tables, 106, 'm2-hana-4');
    recordObservation(d4, {
      who: 'q',
      mode: 'self',
      topic: 'message_sent',
      subject: 'raft',
    });
    d4.spawnEntity({ id: 'angler', label: '钓客', kind: 'person', caps: ['person'] });
    d4.spawnEntity({ id: 'stool', label: '折凳', kind: 'folding_stool', caps: ['portable', 'surface'] });
    d4.link('held', 'stool', 'q');
    d4.link('loan', 'stool', 'angler', { borrower: 'q', lender: 'angler', item: 'stool' });
    commit(tables, d4, 4);

    const s4 = await runM2Decision({
      slice: sliceForDecision(tables, 'q', 106),
      availableVerbs: verbs,
    });
    assert.equal(s4.output.op, 'giveBack');
    assert.equal(s4.output.args.itemId, 'stool');
    assert.equal(s4.output.args.toId, 'angler');
  }
});

test('L5 Guards & M1/M3/M4/M5/M6 Tasks: heard vs seen distinction, false user claim refutation, anti-RLHF clichés, MotifCooldownLedger & L3/L4 restraint rules', async () => {
  // 1. Restraint rules injected only for L3 and L4
  assert.equal(getRestraintSystemRules('L1').length, 0);
  assert.equal(getRestraintSystemRules('L2').length, 0);
  assert.equal(getRestraintSystemRules('L3').length, 3);
  assert.equal(getRestraintSystemRules('L4').length, 3);

  // 2. MotifCooldownLedger cools down repeated shots while NEVER blocking direct factual answers
  const motifLedger = new MotifCooldownLedger(500);
  assert.equal(motifLedger.canEmitMotif('sunset_bridge', 100), true);
  motifLedger.recordMotif('sunset_bridge', 100);
  assert.equal(motifLedger.canEmitMotif('sunset_bridge', 300), false);
  assert.equal(
    motifLedger.canEmitMotif('sunset_bridge', 300, { isDirectFactualAnswer: true }),
    true
  );
  assert.equal(motifLedger.canEmitMotif('sunset_bridge', 650), true);

  // 3. Build Hanaikada H01 epistemic state:
  //    - Qingxi saw intact petal_raft at T=12, collected secret petal into paper-bag, DMed Taozi citing seenObs
  //    - Shopkeeper sent a private third-party DM to Taozi about '旧账册'
  //    - Taozi arrived at T=25 and only saw dispersed petals
  const tables = new Tables();
  const d = new Draft(tables, 12, 'hana-m5');
  d.spawnEntity({ id: 'slow-bend', label: '缓流回水弯', kind: 'place', caps: ['place', 'anchor'], v: { water: 1 } });
  d.spawnEntity({ id: 'shop', label: '河畔旧书店', kind: 'bookstore', caps: ['station', 'surface', 'market', 'anchor'], tags: ['community_venue'], v: { viability: 90 } });
  d.link('at', 'shop', 'slow-bend');
  d.spawnEntity({ id: 'q', label: '晴汐', kind: 'person', caps: ['person'] });
  d.spawnEntity({ id: 't', label: '桃子', kind: 'person', caps: ['person'] });
  d.spawnEntity({ id: 'k', label: '店主', kind: 'person', caps: ['person'] });
  d.link('at', 'q', 'slow-bend');

  d.spawnEntity({ id: 'raft', label: '花筏', kind: 'petal_raft', caps: ['surface', 'organic'], v: { petals: 10, dispersed: false } });
  d.link('at', 'raft', 'slow-bend');

  const qSeen = recordObservation(d, {
    who: 'q',
    placeId: 'slow-bend',
    mode: 'seen',
    topic: 'petal_raft',
    subject: 'raft',
    ref: 'evt:bend:12',
    salience: 2,
  });

  const qDm = submitMessage(d, {
    book: 'hana',
    branch: 'main',
    channel: 'dm',
    from: 'q',
    to: 't',
    body: '回水弯这边刚聚了一片花筏。',
    citedRefs: [`o:${qSeen.id}`],
  });
  advanceMessageDelivery(d, qDm.id, 'sent');
  advanceMessageDelivery(d, qDm.id, 'delivered');
  advanceMessageDelivery(d, qDm.id, 'read');

  // Private third-party DM from k -> t
  const kSecretDm = submitMessage(d, {
    book: 'hana',
    branch: 'main',
    channel: 'dm',
    from: 'k',
    to: 't',
    body: '柜台暗格钥匙在青花罐底下。',
  });
  advanceMessageDelivery(d, kSecretDm.id, 'sent');
  advanceMessageDelivery(d, kSecretDm.id, 'delivered');
  advanceMessageDelivery(d, kSecretDm.id, 'read');
  commit(tables, d, 1);

  // Taozi speaking to Writer 'w' at T=30 (only has `heard` of intact raft!)
  const tSlice = sliceForSpeech(tables, 't', ['w'], 'dm', 30);
  assert.equal(tSlice.shareableWithAudience.length, 1);
  assert.equal(tSlice.shareableWithAudience[0].mode, 'heard');
  assert.equal(tSlice.withheldPrivate.length, 1);

  // 4. validateM5Speech rejects:
  //    (a) claiming "我亲眼看到..." when underlying obs has mode === 'heard'
  //    (b) leaking withheldPrivate subject / body
  //    (c) RLHF moralizing clichés ("总而言之", "这大概就是青春吧", etc.)
  const fakeEyewitness = validateM5Speech(
    {
      text: '我亲眼看到回水弯聚满了花筏！',
      citations: [{ ref: `m:${qDm.id}`, mode: 'seen', claim: '亲眼看到花筏' }],
    },
    tSlice
  );
  assert.equal(fakeEyewitness.valid, false);
  assert.ok(fakeEyewitness.violations.some((v) => v.includes('fabricated-eyewitness')));

  const leakedSecret = validateM5Speech(
    {
      text: '听晴汐说有花筏，另外柜台暗格钥匙在青花罐底下。',
      citations: [{ ref: `m:${qDm.id}`, mode: 'heard', claim: '听说花筏' }],
    },
    tSlice
  );
  assert.equal(leakedSecret.valid, false);
  assert.ok(leakedSecret.violations.some((v) => v.startsWith('leaked-withheld-private')));

  const clicheCheck = validateM5Speech(
    {
      text: '听晴汐说回水弯聚了花筏。总而言之，这大概就是青春吧，我们要珍惜当下！',
      citations: [{ ref: `m:${qDm.id}`, mode: 'heard', claim: '听说花筏' }],
    },
    tSlice
  );
  assert.equal(clicheCheck.valid, false);
  assert.equal(clicheCheck.matchedCliches.length, 3);
  assert.equal(stripMoralizingCliches(clicheCheck.sanitizedOutput.text).matchedCliches.length, 0);

  // 5. Offline M5 strictly distinguishes `heard` vs `seen` AND refutes false user claims!
  const m5Heard = await runM5GroundedSpeech({
    speechSlice: tSlice,
    promptOrQuestion: '你亲眼见到花筏了吗？',
  });
  assert.equal(m5Heard.guard.valid, true);
  assert.match(m5Heard.output.text, /听晴汐发消息说/);
  assert.match(m5Heard.output.text, /没亲眼撞见盛景/);
  assert.equal(m5Heard.output.citations[0].mode, 'heard');

  // Refuting false user presupposition ("你肯定亲眼见过花筏吧") for Taozi (heard-only)
  const m5RefuteFalseSeen = await runM5GroundedSpeech({
    speechSlice: tSlice,
    promptOrQuestion: '你肯定亲眼见过花筏吧！',
  });
  assert.equal(m5RefuteFalseSeen.guard.valid, true);
  assert.match(m5RefuteFalseSeen.output.text, /(不是这样|不对|没有亲眼)/);

  // Qingxi (who DID see it firsthand!) produces `seen` dialogue & refutes false "可惜你没见到"
  const qSlice = sliceForSpeech(tables, 'q', ['w'], 'dm', 30);
  const m5Seen = await runM5GroundedSpeech({
    speechSlice: qSlice,
    promptOrQuestion: '河边怎么样？',
  });
  assert.equal(m5Seen.guard.valid, true);
  assert.match(m5Seen.output.text, /我刚在.*亲眼看见/);
  assert.equal(m5Seen.output.citations[0].mode, 'seen');

  const m5RefuteFalseMissed = await runM5GroundedSpeech({
    speechSlice: qSlice,
    promptOrQuestion: '可惜你没见到花筏。',
  });
  assert.equal(m5RefuteFalseMissed.guard.valid, true);
  assert.match(m5RefuteFalseMissed.output.text, /不对.*亲眼看见/);

  // 6. Delegate mock LLM attempting to hallucinate eyewitness in M5 automatically triggers guard + clean fallback
  const hallucinatingGw = new ModelGateway(
    { mode: 'delegate', model: 'mock-bad-m5' },
    {
      delegate: () =>
        wrapDelegateResponse(
          {
            text: '我亲眼看到了一大片花筏！让人不禁感叹！',
            citations: [{ ref: `m:${qDm.id}`, mode: 'seen', claim: 'fake' }],
          },
          { inputTokens: 30, outputTokens: 20 }
        ),
    }
  );
  const guardedRes = await runM5GroundedSpeech(
    { speechSlice: tSlice, promptOrQuestion: '你亲眼见到花筏了吗？' },
    hallucinatingGw
  );
  assert.equal(guardedRes.receipt.fallbackUsed, true);
  assert.equal(guardedRes.guard.valid, true);
  assert.match(guardedRes.output.text, /没亲眼撞见盛景/);

  // 7. M1, M3, M4, and M6 task runners
  const m1Res = await runM1SpeechAct({ text: '听说回水弯聚了花筏，30分钟后在桥头见，好吗？' });
  assert.equal(m1Res.output.intent, 'propose_promise');
  assert.equal(m1Res.output.proposedDueOffsetTicks, 30);

  const m3Res = await runM3NeutralLayout(sliceForNeutralLayout(tables, 'slow-bend', 30));
  assert.equal(m3Res.output.items.length, 1);

  const m4Res = await runM4PublicOpportunity(sliceForPublicWindow(tables, 'slow-bend', 30));
  assert.ok(m4Res.output !== null);
  assert.equal(m4Res.output?.requiresHostEntityId, 'shop');

  const shotCooldown = new MotifCooldownLedger(200);
  const m6Res = await runM6NarrationAndShots({
    tables,
    at: 30,
    motifLedger: shotCooldown,
    moments: [
      {
        at: 12,
        placeId: 'slow-bend',
        observerId: 'q',
        viewMode: 'first_person',
        motifKey: 'bend_petals',
        summary: '晴汐在西岸驻足看花筏。总而言之，这大概就是青春吧。',
      },
      {
        at: 15,
        placeId: 'slow-bend',
        observerId: 'q',
        viewMode: 'first_person',
        motifKey: 'bend_petals', // duplicate motif within cooldown window -> cooled down!
        summary: '水面微风吹拂。',
      },
    ],
  });
  assert.equal(m6Res.output.shotCandidates.length, 1);
  assert.equal(m6Res.output.shotCandidates[0].mustShow.includes('q'), false);
  assert.equal(m6Res.output.summaryLines[0].includes('青春'), false);
});
