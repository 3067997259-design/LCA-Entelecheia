# 31　隐德来希正式引擎 Core v1 与河湾小镇工作台

[总览](../README.md) · [花筏验收](06-hanaikada.md) · [16 项职责](09-architecture.md) · [后果烈度策略](21-consequence-policy-and-tone.md) · [过程与人物](23-world-processes.md) · [宿主合同 2.0.0](../contracts/v2/README.md)

**2026-12-21 · Core v1（`src/` + `contracts/v2/`）落地记录**

在原封不动保留 `prototype/`、`evidence/`、`sealed/` 与 `contracts/v1/` 离线封存基线的前提下，`src/` 交付了基于 **Node.js v24 原生可擦除 TypeScript + `node:sqlite`**（零外部 npm 依赖、零构建等待）的七层正式引擎，把第 01–27 篇规划的世界动力学、五层认知、潜质编译、真实模型网关、宿主/画室桥接与本地实测台合流为同一套运行时。

---

## 1　七层代码地图与职责

| 层级 | 目录与核心模块 | 解决的旧原型断层与核心能力 |
| --- | --- | --- |
| **L0 · 微内核** | `src/kernel/{store,mechanics,persistence}.ts` | MVCC 读写集账本 `Tables/Draft`、稀疏监听 `watches/due`；废除手工全局 `ticket` 改为单调 `creationSeq` + 观察者局部短代号；修复历史撤回穿越篡改（Bug #1）与随身纸袋持有人可见性（Bug #2）；接通 SQLite `checkpoints + journal (WAL) + epoch` 分层持久化，历史回查仅加载最近 Checkpoint 并局部重放增量。 |
| **L1 · 物性与烈度** | `src/registry/{capabilities,quantities,substrate,consequence-policy,processes}.ts` | 解除能力排他锁（允许室内有主带台面 `station`、可经营 `market` 的 `person`、可受宿主交互的 `routine` 居民）；开放量纲注册表；空白书四维薄基底（节气日历温湿风场、地点连通拓扑与邻接、背景人流 `P0`、因果白名单与单向凝固）；`flow / equilibrate / metabolism / bifurcate` 四类通用过程与退场化石化；单书 `L1–L4` 后果烈度开关、默认 `L2` 结缘温暖保护锁与 `L3/L4` 多步 `omen` 征兆期闸门。 |
| **L2 · 模拟调度** | `src/simulation/{world,actions,expansion}.ts` | 两阶段非阻塞推进（`stepUntilDecision` 吐出隔离 `PendingWindow[]` + `adjudicateWindow` 同刻争用确定性仲裁落盘 + `async advance`）；跨地 `enroute` 在途耗时；多支点承载、采样入袋、裹草护树、冲散/绕行、借还与约定履行等通用动作；运行期动态落笔 `grantBlueprint`、多实体展开 `X`、`P0→P2` 析出与百日安静区间跳算。 |
| **L3 · 五层认知** | `src/epistemic/{ledger,inbox,views}.ts` | 原生区分客观事实、`seen` 亲见、`heard` 听说、`self/inferred` 信念与分用途裁剪视图 `V`；按角色兴趣与走神状态执行**非对称注意力滤镜**（含“不在状态权”）；多跳传闻绑定 `rootSourceId` 去重；旧信念非破坏性证伪 `supersededBy` 与远期琐事时间精度衰减；合流 `E1.3` 多联系人私信收件箱、草稿通道隔离（`H05`）与约定状态机。 |
| **L4 · 潜质编译** | `src/compiler/{potential-compiler,templates,validator}.ts` | 淘汰 `before/source` 受控中文死正则；在零主角心愿输入下，把「落笔元素描述 + 当前节气环境 + 落点与邻接水系/道路 + 量纲与烈度上限」编译为 `PotentialBlueprint`（支持真实 LLM 编译与确定性物理原型回退），经 `validateBlueprint` 核验量纲守恒、无同刻环、因果白名单与烈度上限后入场。 |
| **L5 · 模型与护栏** | `src/models/{providers,tasks,offline-brain,guards}.ts` | 升级 `E1` 多协议网关（OpenAI Chat/Responses、Gemini、Anthropic、宿主委托回调与离线零成本回退），附请求/Token 预算硬帽与付费调用人工确认闸门；全量实装 `M1–M6` 任务沙箱；内置通用多步目标与可供性离线求解器（不再写死抢救湿书）；`M5/M6` 后置核验 `heard/seen` 证据边界、反驳错误预设、拦截句尾作文式升华并执行 `MotifCooldownLedger` 母题冷却。 |
| **L6 · 宿主与画室桥** | `src/bridges/{lca-host,v1-compat,atelier-snapshot}.ts` + `contracts/v2/` | 通用六类宿主操作 `contracts/v2`（含墙钟毫秒映射、番茄钟专注免打扰与熄灯冻结、乐观 `preReads` 并发、SQLite 世代恢复及 `v1` 41 条官方向量全兼容）；通用多视角 `visual-snapshot/1` 导出器（覆盖 `R1–R7` / `E01–E12`、物理身高/参照面/墙面朝向、防反向泄密筛查、`compileToRc1Scene` 能力不足本地显式拒发 `E12`，以及默认关闭的视觉细节提案状态机 `E10/E11`）。 |
| **L7 · 河湾小镇工作台** | `src/workbench/{presets,server,ui.html,cli}.ts` + `Start-Workbench.cmd` | 预置「河湾小镇」（河湾西岸、缓流回水弯、下游木桥、街角画材铺、临河茶室、桃子、晴汐、店主与渡船节律）的红绿色弱友好双页本地交互台与 CLI。 |

---

## 2　快速运行与验证命令

所有命令在仓库根目录执行（需 Node.js `v24+`，零 `npm install`）：

```powershell
# 1. 运行新引擎全量单测与五大跨尺度生命周期端到端测试（本地零 API 消耗）
node --test src/kernel/kernel.test.ts src/simulation/simulation.test.ts src/epistemic/epistemic.test.ts src/models/models.test.ts src/bridges/bridges.test.ts src/e2e/entelecheia-e2e.test.ts

# 2. 运行工作台进程内自检探针
node src/workbench/cli.ts --probe

# 3. 核验历史封存 e23-2 与旧合同 v1 零退化
node tools/letters.cjs verify
node tools/j0.cjs

# 4. 启动本地「河湾小镇」交互工作台（默认 http://127.0.0.1:4317）
.\Start-Workbench.cmd
```

---

## 3　在工作台接入真实 LLM 实测

1. 双击根目录 `Start-Workbench.cmd`（或执行 `node src/workbench/cli.ts --port 4317`），浏览器打开 `http://127.0.0.1:4317`。
2. 默认处于**离线启发式零成本演练模式（`$0.00`）**：可直接切换节气、在河湾西岸落笔添入「冬日野樱树」「春日野樱树」「河边钓客」或「街角新书店」，推进时间并排观察客观世界账本、晴汐认知切片、桃子认知切片与 Atelier 双视角快照，或向桃子/晴汐发送私信核验 `亲见 ● SEEN` 与 `听说 ◆ HEARD` 边界。
3. 需要挂接真实模型时，切至第二页 **「后果烈度 L1–L4 与模型网关预算」**：
   - 选择协议（OpenAI `chat-completion` / `responses`、Google `gemini`、Anthropic `messages`），填入接口地址、模型名与临时 API Key（仅存于当前浏览器会话内存与单次请求头，服务端不落盘、报错自动脱敏）；
   - 设定单次会话请求次数与总 Token 硬上限，勾选显式授权确认框后即可驱动真实模型执行潜质编译与角色回合。
