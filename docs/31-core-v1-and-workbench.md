# 31　隐德来希正式引擎 Core v1 与河湾小镇工作台

[总览](../README.md) · [花筏验收](06-hanaikada.md) · [16 项职责](09-architecture.md) · [后果烈度策略](21-consequence-policy-and-tone.md) · [过程与人物](23-world-processes.md) · [宿主合同 2.0.0](../contracts/v2/README.md)

**2026-12-21 · Core v1（`src/` + `contracts/v2/` + 双格式包构建）落地记录**

在原封不动保留 `prototype/`、`evidence/`、`sealed/` 与 `contracts/v1/` 离线封存基线的前提下，`src/` 交付了基于 **Node.js v24 + `node:sqlite`**（零外部运行时依赖，并通过 `package.json` + `tools/build-dist.mjs` 输出严格类型检查的 `dist/esm` 与 `dist/cjs` 双产物）的七层正式引擎，把第 01–27 篇规划的世界动力学、五层认知、潜质编译、真实模型网关、宿主/画室桥接与本地实测台合流为同一套运行时。

---

## 1　七层代码地图与职责

| 层级 | 目录与核心模块 | 核心能力与联调修补要点 |
| --- | --- | --- |
| **L0 · 微内核** | `src/kernel/{store,mechanics,persistence}.ts` | MVCC 读写集账本 `Tables/Draft`、先落盘后生效（写盘失败零脏内存回滚）、稀疏监听 `watches/due`；单调 `creationSeq` + 观察者局部短代号；修复历史撤回穿越篡改（Bug #1）与随身纸袋持有人可见性（Bug #2）；接通 SQLite `checkpoints + journal (WAL) + epoch + worldSeed` 分层持久化，支持历史时点分叉 `fork(branch, { at })` 与单支撑退场安全落地 `retireSupport`。 |
| **L1 · 物性与烈度** | `src/registry/{capabilities,quantities,substrate,consequence-policy,processes}.ts` | 开放能力与量纲注册表；空白书四维薄基底（不追溯历史的 `seasonAnchors` 节气日历、温湿风场、地点拓扑、背景人流 `P0`、因果白名单与单向凝固）；完全声明式 `ProcessSpec`（`shieldField`、`oncePerThreshold`、`latchField`、`blockedByField`、`conservationSource`、`traceEmitters`）驱动 `flow / equilibrate / metabolism / bifurcate` 与零源头守恒拦截；单书 `L1–L4` 烈度闸门与多步 `omen` 征兆期。 |
| **L2 · 模拟调度** | `src/simulation/{world,actions,expansion}.ts` | 两阶段非阻塞推进（`stepUntilDecision` + `adjudicateWindow` + `async advance`）；单次离线空档幂等结算 `settleOfflineCatchup` 与百日安静区间 O(1) 步数跳算；跨地 `enroute` 在途耗时、借还（含 `fromId` 与拒借分支）、占用锁 `occupation`、同行邀请三段式 `attendance`；两阶段铅笔世界草稿（`createWorldDraft` / `eraseWorldDraft` / `commitWorldDraft`）与运行期动态落笔 `grantBlueprint`。 |
| **L3 · 五层认知** | `src/epistemic/{ledger,inbox,appellation,views}.ts` | 原生区分客观事实、`seen` 亲见、`heard` 听说、`self/inferred` 信念与分用途历史自动回卷切片 `V`；非对称注意力滤镜（含“不在状态权”）；按观察者历史称呼账本 `appellation`（含 `todayMarginalia` 边注）；结构化 `citedRefs`、群发通道 `group`、按书/分支/席位隔离草稿与历史草稿查询；单人日程实例 `ScheduleInstanceRecord` 与跨墙知情态 `CrossWallState`；`sliceForSpeech` 零私密词泄漏。 |
| **L4 · 潜质编译** | `src/compiler/{potential-compiler,templates,validator}.ts` | 零主角心愿输入，把「落笔元素描述 + 节气环境 + 落点与邻接拓扑 + 量纲与烈度上限」编译为 `PotentialBlueprint`；新增中心语剥离消歧与四类非樱花开放世界原型（可走小径 `trail` 积水与脚印留痕、地标灯塔 `lighthouse` 雨夜点亮、活体动物 `stray_cat` 驯化分叉、固定长椅 `bench`），经 `validateBlueprint` 核验守恒与白名单后入场。 |
| **L5 · 模型与护栏** | `src/models/{providers,tasks,offline-brain,guards}.ts` | 多协议网关（OpenAI Chat/Responses、Gemini、Anthropic、宿主 `delegate` 委托与离线回退），支持 `disallowNativeNetwork`、`disableBuiltinBudget`、`AbortSignal`、`maxOutputTokens` 及 `actorId/bucket/purpose` 透传；宿主委托失败与取消直接透传异常不伪造离线台词；`M1–M6` 任务沙箱与反说教/母题冷却护栏。 |
| **L6 · 宿主与画室桥** | `src/bridges/{lca-host,v1-compat,atelier-snapshot}.ts` + `contracts/v2/` | 通用六类宿主操作 `contracts/v2`（墙钟映射、番茄钟专注、熄灯冻结、乐观并发、`v1` 41 条官方向量全兼容）；通用 `visual-snapshot/1` 剥离私密字段与全局序列号漂移；提供直通 Atelier `check.py` 的 `toAtelierW1Draft` 投影与严格 7 字段 `lca.scene/1`（含空镜 `characters: []` 与非法 `ext_id` 拒发）的 `compileToRc1Scene`，以及校验 `placeId` 与 `basisEntityStateRevision` 的 `VisualProposalRegistry`。 |
| **L7 · 河湾小镇工作台** | `src/workbench/{presets,server,ui.html,cli}.ts` + `Start-Workbench.cmd` | 预置「河湾小镇」双页红绿色弱友好工作台；会话底层直连真实 `World`、`PotentialCompiler` 与 `ModelGateway` 推进模拟、落笔编译与真模型回复，无临时重复实现。 |

---

## 2　构建、测试与验证命令

所有命令在仓库根目录执行（需 Node.js `v24+`）：

```powershell
# 1. 严格 TypeScript 检查并构建 dist/esm (ESM + .d.ts) 与 dist/cjs (CJS)
npm run build

# 2. 运行全部 7 组测试（L0–L7 单测、五大 E2E 生命周期与 P0/P1/P2 回归测试，本地零 API 消耗）
npm test

# 3. 验证 ESM 与 CJS 产物加载
node -e "import('./dist/esm/index.js').then(m => console.log('ESM exports:', Object.keys(m).length))"
node -e "console.log('CJS exports:', Object.keys(require('./dist/cjs/index.js')).length)"

# 4. 运行工作台进程内自检探针
node src/workbench/cli.ts --probe

# 5. 核验历史封存 e23-2 与旧合同 v1 零退化
node tools/letters.cjs verify
node tools/j0.cjs

# 6. 启动本地「河湾小镇」交互工作台（默认 http://127.0.0.1:4317）
.\Start-Workbench.cmd
```

---

## 3　在工作台接入真实 LLM 实测

1. 双击根目录 `Start-Workbench.cmd`（或执行 `node src/workbench/cli.ts --port 4317`），浏览器打开 `http://127.0.0.1:4317`。
2. 默认处于**离线启发式零成本演练模式（`$0.00`）**：可直接切换节气、落笔添入任意元素（如「冬日野樱树」「春日野樱树」「海堤北侧的海岸小径」「旧书店门口的流浪猫」「河边钓客」「街角新书店」），推进时间并排观察客观世界账本、晴汐认知切片、桃子认知切片与 Atelier 双视角快照，或发送私信核验 `亲见 ● SEEN` 与 `听说 ◆ HEARD` 边界。
3. 需要挂接真实模型时，切至第二页 **「后果烈度 L1–L4 与模型网关预算」**：
   - 选择协议（OpenAI `chat-completion` / `responses`、Google `gemini`、Anthropic `messages`），填入接口地址、模型名与临时 API Key（仅存于本页浏览器会话内存与单次请求头，服务端不落盘、报错自动脱敏）；
   - 设定单次会话请求次数与总 Token 硬上限，勾选显式授权确认框后即可经 `ModelGateway` 驱动真实模型执行潜质编译与角色回合。
