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
| **L7 · 世界观察台** | [服务](../src/workbench/server.ts) · [场景](../src/workbench/presets.ts) · [地图](../src/workbench/atlas.js) · [交互](../src/workbench/observatory.js) · [高级页](../src/workbench/ui.html) | 同一服务中独立维护河湾小镇和极简创世。主屏消费本机世界的地点、人物、见闻与事件。模拟私信只走本地规则。 |

---

## 2　构建、测试与验证命令

所有命令在仓库根目录执行（需 Node.js `v24+`）：

```powershell
# 1. 严格 TypeScript 检查并构建 dist/esm (ESM + .d.ts) 与 dist/cjs (CJS)
npm run build

# 2. 运行 package.json 列出的本地测试，含内核、宿主桥与观察台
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

## 3　世界观察台与高级页

2026-12-26 更新。启动脚本在 Windows 上先等待服务绑定本机地址，再打开系统浏览器。`npm run workbench` 只打印地址，也可用 `node src/workbench/cli.ts --port 4318` 自选空闲端口。用 Ctrl+C 停止。

| 想做的事 | 操作与可核对的结果 |
| --- | --- |
| 看一个地方 | 左侧地图约占三分之二。点地名、索引或右栏邻接地点，检查居民与风物。可放大、拖动和复位。插画表示地理关系，仅带交互的地点、人物及侧栏记录代表当前投影，屋舍、船只等装饰不能推成新的世界事实。 |
| 看一位居民 | 点人章或右侧名字，保留原地图镜头。右栏把居民视角与全景分开。可切回全景，窄屏下观察栏移到地图下方并可收起。 |
| 看时间与事件 | 点时间轴条目查该条的记录。查阅不倒拨时钟，不会重演交易。每步可选 5、15、30 或 60 分钟，默认 15 分钟。连续推进默认停，每 5 秒一步，上一笔结束后再计时。切出窗口、隐藏页面、打开工具或手动暂停时停止排下一步，已提交的一步会完成。三槽处于真实模式或外发暂停时，连续推进不可用。 |
| 切世界 | 左上角切换预置。进程内各自保留进展，切换不重置。显式重置要确认。不同标签页访问同一进程，状态过期先刷新。关闭服务会丢失两份内存世界，浏览器未提交草稿也不作为持久存档。 |
| 添加与通信 | 「工具」里尝试落笔和模拟来信。「只记草稿」不会让对方知道，「模拟投递并已读」才登记听说。启发式回信不能证明大模型能力。极简创世只有一位居民时不伪造发信人。 |
| 看场景 | 「快照」按当前地点与视角导出 `visual-snapshot/1`，第一人称须本人在场。只在浏览器查看或保存，不能证明 `visual-snapshot/2` 已经冲印或采用。 |
| 调整环境 | 可改季节、天气和后果上限。进入 L4 需本次明确确认，低等级的确认不能复用。 |

### 外部调用边界

- 观察台路径 `/` 与高级页 `/advanced` 仍使用同一 World 和工作台会话。落笔与私信在本机演练。旧版临时密钥私信路径已关闭。请求真实回复时在写入投递、事件和认知之前拒绝。这里的离线演练与 LCA 内的 DSH、模型槽和存档互相独立。
- 高级页 `/advanced#settings` 保留连接库、路由、模型列表与暂停开关。固定端口默认使用当前目录下 `.local/entelecheia-workbench/vault`，设置可能跨重启保留。Windows 连接凭据由本机用户保护。手动拉取模型列表会访问服务，不能用离线演练标记替代这一步的知情选择。
- 模型网关按已知用量限制后续请求。并发和单次返回仍可能超过阈值，缺少 usage、请求发出后取消等会导致低估。暂停不能撤回已发请求，也不代表上游免单。还需统一预留、结算和未知结果核对再谈严格预算。
- 本机配置与两份演练世界的生命周期不同。切换、重置世界均不代表删除连接资料。独立观察台不导入用户书本、私人日志、画室日用库或历史批准。

### 可复验范围

`npm test` 包含[隔离工作台回归](../src/workbench/observatory.test.ts)。另可运行 `npm run test:observatory`。该脚本只在测试时借用现有 Playwright 和 Chromium，可从相邻的 LCA checkout 解析 Playwright。浏览器未在常规位置时可设 `CHROME_PATH`。测试绑定随机回环端口、独立临时连接库，拦截非测试地址并检查地图、切换、连续推进、往来与小屏。追加 `-- --screenshots` 可在 `runs/observatory/` 留下截图。未覆盖真实连接、长期运行、跨进程持久化世界或实际画室服务。
