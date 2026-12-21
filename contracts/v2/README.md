# Entelecheia · 宿主六类操作合同 2.0.0

本目录定义 `Entelecheia Host Contract v2.0.0` 的请求结构（`request.schema.json`）、回执结构（`result.schema.json`）与状态约束。两份 Schema 采用 JSON Schema Draft 2020-12，编码为 UTF-8 无 BOM，全部离散时点与修订号限安全非负整数（`0` 至 `9007199254740991`）。

## 1. 相对 1.0.0 的演进边界

`2.0.0` 完整保留 `1.0.0` 的六类标准操作（`advance`、`input`、`context`、`attempt`、`delivery`、`page`）、宿主独立授权（`HostGrantV2`）、同书同分支操作号幂等与零泄密纪律，并解锁四项通用世界引擎能力：

1. **多角色通用世界书**：主体与受众放开至任意合法实体标识（`EntityId`），解除 `t / q / k` 三人硬编码限制；`attempt` 由单一 `borrow` 扩展为通用受限动作动词（`borrow`、`reach`、`take`、`offer`、`receive`、`place`、`put_inside`、`move`、`divide`、`inspect` 及引擎注册动词）。
2. **UTC+8 墙钟映射、番茄钟安静陪伴与熄灯冻结**：`advance` 支持墙钟毫秒时间戳（`wallClockMs`）、番茄钟阶段（`pomodoroPhase: "focus" | "break" | "idle"`）与熄灯开关（`lightsOut: true` / `paused: true`）。专注阶段允许预算内安静推进并压制普通打断；熄灯阶段冻结游标，零伪造后台事件。
3. **乐观并发读集校验（`preReads`）**：`attempt` 支持传入 `preReads: Array<[key, expectedRevision]>`，在提交前逐键核对账本修订号；任一前置状态失配即返回 `rejected("precondition")`，不消耗行动窗口。
4. **多格式书页与多视角快照导出**：`page` 新增 `format: "slice" | "visual-snapshot/1" | "lca.scene/1"`，在同一历史时点按观察者权限导出文字认知切片、通用多视角视觉快照或 `Atelier RC1` 场景载荷；超出 `lca.scene/1` 表达上限的镜头诚实停在本地并列出缺失能力（`missingCapabilities`）。

## 2. 授权绑定与幂等纪律

- **宿主独立核权**：每次调用由受信主进程构造 `HostGrantV2`，绑定 `scope`（`world`、`branch`、`epoch`、`rulesVersion`、`policyVersion`）、`actor`、`channel`、`audience`、`purpose`、`materials` 与 `display`。引擎拒绝从请求体反向派生权限。
- **幂等账本**：写操作（`advance`、`input`、`attempt`、`delivery`）按 `(world, branch, request.id)` 唯一登记。重投时先复核新调用的 `HostGrantV2`（跨崩溃恢复后须携带新 `epoch`），再比对除 `epoch` 外的规范化业务载荷：
  - 业务载荷完全一致：返回原决定回执（`input` 与 `delivery` 反映该投递的最新阶段；若来源已撤下，返回 `rejected("source")`）。
  - 同号异参：返回 `rejected("id-conflict")`，零副作用。
- **未知操作与零泄密**：未知 `op` 固定返回 `{ "version": "2.0.0", "id": "...", "op": null, "status": "rejected", "code": "shape", "cursor": 0, "data": null }`，严禁回显未知操作名。越权查询或未获准材料统一在权限层拦截，禁止通过错误码区分“猜中私密编号”与“编号不存在”。

## 3. 六类操作语义对照

| `op` | 授权通道与用途 | 核心输入（`payload`） | 成功 / 受阻 / 未决回执 |
| --- | --- | --- | --- |
| `advance` | `clock` / `settle`，`audience: []` | `from`、`to`、`continuity`、`paused`、可选 `wallClockMs`、`pomodoroPhase`、`lightsOut`、`expectedCursor` | `ok("settled")` 或熄灯 `ok("frozen")`；遇边界先停并返回 `next` 与 `remaining` |
| `input` | `dm` 或 `say` / `say`，`audience` 匹配收件人 | `type`（`statement` / `draft`）、`recipient`、`source`、可选 `delivery`、`body`、`expected` | `statement` 返回 `ok("accepted")`；`draft` 返回 `ok("draft")` 且不入投递队列 |
| `context` | `self` / `decide`，`actor === subject` | `subject`、`materials`、可选 `includePromises`、`includeInbox` | `ok("view")`，仅含观察者本人获准材料内未退役的有源见闻与可用窗口 |
| `attempt` | `local` / `act` | `window`、`action`、可选 `object`、`owner`、`args`、`preReads`、`expected` | `ok("licensed" \| "committed")` 或 `blocked("refused")`（消耗窗口）；前置失配返回 `rejected("precondition")` |
| `delivery` | `dm` 或 `say` / `verify`，`actor === "host"` | `delivery`、`recipient`、`stage`、`evidenceAt`、可选 `expected` | `ok("recorded")` 或 `pending("unconfirmed")`；仅 `read` 派生 `heard`，`withdrawn` 退役关联引用 |
| `page` | `page` / `display`，`display === true` | `permit`、可选 `format`、`observer`、`phase`、`materials`、`viewMode`、`placeId` | `ok("slice" \| "snapshot" \| "rc1-scene")`；`lca.scene/1` 无法无损表达时返回 `unavailable("capacity")` |

## 4. 状态码与兼容适配器

- `status` 取值：`ok`、`blocked`、`pending`、`unavailable`、`rejected`。
- `rejected` 标准错误码：`version`、`shape`、`scope`、`binding`、`permit`、`future`、`source`、`id-conflict`、`expired`、`clock`、`duplicate-source`、`stage`、`window`、`precondition`。`rejected` 回执的 `data` 固定为 `null`。
- `contracts/v1`（`1.0.0`）保持字节冻结；旧版请求经 `src/bridges/v1-compat.ts` 无损桥接至 `LcaHostBridge`。
