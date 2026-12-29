<div align="center">

# LCA-Entelecheia · 隐德来希

**「春天不知道谁是主角。」—— 确定性因果、分观察者认知隔离与潜质居民涌现的开放世界模拟内核。**

[![License: MIT](https://img.shields.io/badge/License-MIT-0f172a?style=flat-square)](LICENSE)
[![Kernel: Core v1 (TypeScript)](https://img.shields.io/badge/Kernel-TypeScript%20ESM%20%2B%20CJS-0284c7?style=flat-square)](package.json)
[![Contract: Host v2.0.0](https://img.shields.io/badge/Contract-v2.0.0-4338ca?style=flat-square)](contracts/v2/README.md)
[![Ecosystem: LCA](https://img.shields.io/badge/Host-Love%2C%20College%20%26%20Agent-d97706?style=flat-square)](https://github.com/3067997259-design/love-college-agent)
[![Studio: Atelier](https://img.shields.io/badge/Illustration-LCA%20Atelier-0f172a?style=flat-square)](https://github.com/3067997259-design/LCA-Atelier)

[独立启动世界观察台](#零配置启动独立世界观察台) · [核心设计哲学](#核心设计哲学) · [七层内核架构](#七层正式内核架构) · [作为库嵌入开发](#作为-typescript--nodejs-库嵌入使用) · [四道防作弊叙事检验题](#四道经典叙事防作弊检验题) · [32 篇架构与实验文档](#32-篇设计与验证文档索引) · [开源协议](#开源许可)

</div>

---

## 这是什么

*Entelecheia（隐德来希，ἐντελέχεια）* 源自亚里士多德哲学，意为「使潜在之物走向自身完满现实的内在动力」。

在多数 AI 角色扮演或世界模拟系统中，世界只是围着玩家转的临时舞台：玩家一到场事件才开始刷新，所有 NPC 共享同一份全知上下文，昨天淋湿的旧书今天自动复原，大语言模型顺着提示词惯性写出千篇一律的“楚门式精密钟摆小镇”与棒读台词。

**LCA-Entelecheia（隐德来希）** 由 **AfterRain** 独立设计并以 **MIT 协议**开源，是一套**零强制云端依赖**的确定性开放世界与认知隔离内核：

1. **反主角特权因果（Anti-Protagonist-Bias Causality）**：天气、潮位、门后的空间、物品干湿与城镇公共机会从不读取“谁是主角”或“读者期待哪两个人偶遇”；即使主角不在场，雨水照样打湿漏雨后屋的书箱，街坊照样赶早班、借还工具、改期或错过。
2. **严格的分观察者认知账本（Epistemic Isolation）**：世界事实（`Tables`）与角色所知（`o:*` 观测记录）彻底分离。引擎精确区分**亲眼所见（`seen`）**、**听人转述/来信（`heard`）**与**亲身行动（`self`）**——绝不把整份全知真相塞给说话模型再要求它“假装不知道”。
3. **Living V2 鲜活居民涌现与冰山内核**：居民从风土土壤（如滨海大学城、水巷梅雨镇、山麓松林冬雪学园）按潜质自然涌现，自带 **12 维骨相/体态/明度外观指纹**、**语感声纹与反套话禁词表**、**从陌生描述到熟识称呼的渐进演化（`R0 → R3`）**，以及唯有满足多重确定性条件才会破壳露出一角的**封存冰山心事**。
4. **离线确定性求解器与真模型双轨运行**：M1–M6 六类认知任务均内置纯规则离线求解器（`solveM2Offline` / `solveM5Offline`）。**不配任何 API Key 也能完整推进百日世界并打开网页观察台**；接入真实大模型时，所有开放意图仍须通过世界物理与视线引擎的形式化裁决才可落账。

---

## 七层正式内核架构

`src/` 下采用无循环依赖的七层架构，编译输出标准的 `dist/esm`、`dist/cjs` 与完整 `.d.ts` 类型声明：

```mermaid
flowchart TB
  Workbench["7. Workbench 独立网页世界观察台 (127.0.0.1:4317)"] --> Bridges
  HostApp["外部宿主应用 (如 Love, College & Agent)"] --> Bridges
  Bridges["6. Bridges 宿主桥与插画快照导出 (LcaHostBridge / VisualSnapshotV2)"] --> Models
  Bridges --> Living
  Models["5. Models 六类认知任务网关 & 离线确定性求解器 (M1-M6)"] --> Epistemic
  Living["4. Living V2 生态涌现、12维指纹、称呼演化 (R0-R3) & 封存冰山"] --> Simulation
  Living --> Epistemic
  Epistemic["3. Epistemic 分观察者认知裁减 (seen / heard / self 零越权切片)"] --> Simulation
  Simulation["2. Simulation 零阶保持活动、空间可达、支撑/干湿物理、气候与 P0-P4 精度升降"] --> Kernel
  Kernel["1. Kernel 追加式因果日志、Draft 原子事务、确定性重放与分支分叉"]
```

| 内核层 | 目录 | 核心能力 |
| --- | --- | --- |
| **1. Kernel** | `src/kernel/` | 键值与关系图账本 `Tables`、`Draft` 读写集追踪、单调序号因果日志、任意历史时刻快照重建与分支分叉 |
| **2. Registry & Simulation** | `src/registry/` · `src/simulation/` | 能力与物理量基底、连续活动（零阶保持）+ 离散开窗、容器承重与湿度代谢、四季天气与风土种子（`BiomeSeed`）、`P0 → P4` 按需精度调度 |
| **3. Epistemic** | `src/epistemic/` | 基于在场与视线（`location` + `visible`）自动签发 `o:*` 观测记录；为决策（`sliceForDecision`）和发言（`sliceForSpeech`）生成零剧透认知切片 |
| **4. Living & Compiler** | `src/living/` · `src/compiler/` | 潜质蓝图编译（`PotentialCompiler`）、居民与铺面涌现、12 维外观指纹、陌生标签到熟识称呼（`海堤潮位观测员 → 沈叔`）、确定性冰山触发 |
| **5. Cognitive Models** | `src/models/` | M1–M6 任务契约、反 AI 腔与角色声纹约束、两步法开放行动编译（自由意图 → 确定性动作落地或合法受阻）、无网离线求解器 |
| **6. Host & Visual Bridges** | `src/bridges/` | [宿主合同 v2.0.0](contracts/v2/README.md)（`LcaHostBridge`）、向 [LCA-Atelier 画室](https://github.com/3067997259-design/LCA-Atelier) 导出按观察者视线裁减且含 32 槽分级禁画保护的 `VisualSnapshotV2` |
| **7. Web Observatory** | `src/workbench/` | 零构建依赖的本地网页观察台：多地点地图、切换观察者对比「现场真相 vs 个人所知」、单步/连续推进、落笔与快照检查 |

---

## 零配置启动独立世界观察台

只需安装 **Node.js >= 22.18.0**（推荐 Node.js 24），无需启动 LCA 主程序或画室，也无需配置任何模型密钥：

```powershell
git clone https://github.com/3067997259-design/LCA-Entelecheia.git
Set-Location LCA-Entelecheia

npm install
npm run workbench
```

（Windows 下也可直接双击根目录 [`Start-Workbench.cmd`](Start-Workbench.cmd)。）

浏览器打开终端提示的 `http://127.0.0.1:4317`：
1. 点击地图上的 **「河湾西岸」** 或 **「海堤」**，再切换不同人物视角，直观对比**「客观现场」与「该角色此刻真正知道的事」**。
2. 点击 **「单步推进」**，沿底部时间轴检视每一次移动、偶遇、交谈与天气变化的因果读写集。
3. 左上角可随时切换 **「花筏场景」** 与 **「极简创世」**；观察台状态仅保存在当前本地进程内存中，安全无副作用。
4. 根目录还附带一份零服务的单页交互架构图：直接在浏览器打开 [`architecture.html`](architecture.html)，即可点选 16 项模块与 40 条信息通道查看权责边界。

---

## 作为 TypeScript / Node.js 库嵌入使用

构建双格式产物（`dist/esm` + `dist/cjs` + `.d.ts`）：

```powershell
npm run build
```

最小嵌入示例：

```ts
import {
  createMinimalLivingGenesis,
  EntelecheiaRuntime,
  sliceForSpeech,
} from 'lca-entelecheia'

// 1. 按风土种子（如滨海大学城 coast_town）确定性创世，零预设配角
const world = createMinimalLivingGenesis({
  seed: 'coastal-spring-01',
  biomeSeedId: 'coast_town',
  startSeason: 'spring',
})

// 2. 离线推进世界（不配大模型 API Key 也能完整驱动气候、人流、偶遇与居民涌现）
const runtime = new EntelecheiaRuntime({
  tables: world.tables,
  seed: world.seed,
  initialAt: world.now,
})
await runtime.advanceWithAgents(world.now + 240, { fastForwardQuietIntervals: true })

// 3. 提取某个角色面向特定听众的零越权认知切片（仅含其亲见 seen 或听闻 heard 的事实）
const speechContext = sliceForSpeech(
  runtime.world.tables,
  'taozi',
  ['w'],
  'dm',
  runtime.world.now,
)
console.log(speechContext.shareableWithAudience)
```

---

## 四道经典叙事防作弊检验题

隐德来希的所有架构取舍，都围绕四道专门用来揭穿“全知黑盒伪装”的最小检验题展开：

| 检验题 | 最小情境 | 用以拦截的常见系统缺陷 |
| --- | --- | --- |
| **1. 书店后门** | 书外读者猜测后门里有钢琴；晴汐先推门进去，桃子过了很久才听说 | 延迟迎合读者脑补、空间拓扑自相矛盾、未在场角色知识串人 |
| **2. 同版两册书** | 图书馆两本同版旧书，一次未走完的交接，后来只有其中一册压出折痕 | 实例身份混淆、尚未提交的动作提前生效、后来的折痕污染旧页历史 |
| **3. 风雨河岸** | 一场春雨、两位不同位置的观察者、一条经过或绕行的小船 | 自然天气围着主角转、行动没有持续物理后果、镜头机位反过来决定世界真相 |
| **4. 花筏知情边界** | 河湾确实流过花筏（`H01` 亲见 / `H03` 来迟未见 / `H05` 信还在草稿未送出） | 模型说得自然却把“仅听说”认领成“亲眼见过”、草稿当成已送达、机械拒答不会留白 |

仓库根目录还保留了无需安装依赖即可双击打开的早期离线对照实验页：
- [`prototype/index.html`](prototype/index.html) —— **「冬樱 / 花筏」书页因果与知情边界实验台**
- [`prototype/e1/index.html`](prototype/e1/index.html) —— **「晴汐的两本湿书」承重、晾晒与店主延误实验台**
- [`prototype/e2/reader/index.html`](prototype/e2/reader/index.html) —— **「一处空位影响了谁」无主角场地竞争成对对照页**

---

## 32 篇设计与验证文档索引

`docs/` 目录完整收录了从最初愿景、形式化物理推导、认知通道设计到 Living V2 人物世情改造的全部 **32 篇技术与叙事设计文档**：

| 专题方向 | 推荐阅读篇章 |
| --- | --- |
| **愿景、连续性与知情边界** | [01 一本从空白处生长的书](docs/01-vision.md) · [02 同一个世界，彼此不同的见闻](docs/02-continuity.md) · [03 没有人经过的春天](docs/03-time-and-nature.md) · [04 说出口的那一刻](docs/04-agency-and-language.md) · [07 文学与游戏叙事研究](docs/07-narrative-research.md) |
| **反主角偏置与 16 模块架构** | [08 春天不知道谁是主角](docs/08-authority.md) · [09 16 项职责与 40 条信息通道](docs/09-architecture.md) · [10 运行时序与重放](docs/10-runtime.md) · [11 六份模型任务书](docs/11-models.md) · [13 十六组成对检验](docs/13-verification.md) |
| **最小物理、后果烈度与行动记忆** | [14 行动、物性与持续关系](docs/14-action-and-physics.md) · [16 日常因果与跨页例外](docs/16-world-boundaries.md) · [17 五题最小物理推导](docs/17-minimal-physics.md) · [19 开放行动实验](docs/19-open-actions.md) · [21 潜质推动与后果烈度策略](docs/21-consequence-policy-and-tone.md) · [22 行动记忆](docs/22-action-memory.md) |
| **三方联调、Core v1 与鲜活人物** | [05 三方协作](docs/05-integration.md) · [06 花筏统一验收题](docs/06-hanaikada.md) · [12 宿主、画室与迁移](docs/12-host-and-atelier.md) · [28 引擎离线总验收](docs/28-engine-acceptance.md) · [30 收题前能力边界](docs/30-before-blind-results.md) · [31 Core v1 与世界观察台](docs/31-core-v1-and-workbench.md) · [32 鲜活人物、声纹与冰山计划](docs/32-living-people-and-iceberg-plan.md) |

---

## 开发测试与封存基线复验

```powershell
npm run typecheck          # TypeScript 严格类型检查
npm test                   # 七层内核、认知隔离、花筏联调、冰山消融与耦合边界全量测试
npm run probe              # 命令行健康探针
node tools/letters.cjs verify  # 复验 e23-2 历史离线封存基线 SHA-256 清单
```

浏览器界面冒烟是可选检查。启动观察台和运行 `npm test` 不需要 Playwright；`npm test` 已包含观察台的 Node HTTP 测试。

在独立检出的仓库根目录中，如需跑浏览器冒烟，可临时安装测试工具（不写入 `package.json` 或 lockfile）：

```bash
npm install --no-save --package-lock=false playwright
npx playwright install chromium
npm run test:observatory
```

如已有兼容的 Chromium 系浏览器，可以跳过浏览器下载，并在执行测试前将 `CHROME_PATH` 设为浏览器可执行文件的完整路径。

---

## 开源许可

本项目以 **[MIT License](LICENSE)** 开源，Copyright (c) 2026 **AfterRain**。
