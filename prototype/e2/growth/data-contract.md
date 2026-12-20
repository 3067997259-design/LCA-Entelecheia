# E2.2 证据互操作约定

供独立复核用。不得把评分依据或试验组名传入领域和人物选择代码。每个 trace 形如 `{book, events, now, next, ...}`，book 是原始 book/1，events 是 World.events() 的完整输出。初态、时间、外界动作之外没有写手参与。每个新进程与存量均在事件中可定位。每一次申领的实际动作选项要能在下游单独核算。

## 公开矩阵的精确子集

- 实体 e 的标识为 id，类型为 caps，量为 v，初始关系 `{kind,from,to}`。所有活动主体与场地有 `at` 边到 place。矩阵没有远行、后加入的单元、退场销毁和未决存量，均为开通的公共设施。流量按普通 flow 规则写 e 的 water，流入口 inlet、出口 outlet。
- 场地 `station` 带 v.ticket（数值身份，与显示名无关）、services（字符串数组）、capacity（1–8）、quality、water、active。没有其他影响可用性的动态场地字段。
- 主体是 `person` + `routine` 或 `market`。v 值包括 ticket、need、low、high、interest、duration、period、delay、cycles。个人另有 attention、walk、fatigue，营业另有 consent、units。各自初次资格时点为 start + delay（严格正值），以后每 period 重查，至多 cycles 次。没有排定下一次之前的决定均由自己的本期意向产生。每个窗口至多一次。公开包每人相邻两次机会至少相隔自己的使用时长。
- 一次机会中，屏蔽未注意或未同意的材料。公开矩阵无额外私权、边或费用，所有人均注意、营业已获同意且有库存。可行场地必须同地、开放、用途包含 need、low ≤ water ≤ high、同刻前态的既有 uses 边数严格小于 capacity。使用成功新写 r:uses:主体:场地。结束在 at + duration，写入下一次可行性判断前解除。一次集体裁决独立于所写 uses 的排列顺序。
- 时点内顺序按 seq。每行决议含 `{seq,at,id,actor,action,result,reads,changes,audit}`，reads 为 [键,版本]，changes 为 [键,旧值,新值]。初态存在版本为 1，之后是最后改动的 seq，删除不清零。取 r:uses 全部进入某地的边，读集键为 g:uses:*:目标，空组初始版本为 0。单一输送从 row.action.subject 及 inlet/outlet 核对实际量。多个关系到同一资源的输送会记录 row.audit.streams。
- `action.op === 'window'` 标记共同裁决。其 `audit.windows` 数组每项 `{subject,ordinal,available,attempt,outcome,reads,...}`。ordinal 为该主体第 1、2… 次机会，available 为共同前态下完整可行的场地 id 数组，attempt 为场地 id 或 null，outcome 为 'used'、'contested'、'wait'、'blocked'（删因重放）或 'technical'。reads 为这一主体的键和版本数组，包括其真正看过的各个本地场地 e: 和相应用量 g:。选项以及选择另有具体验证。自由运行不允许技术故障被视为自愿放弃。
- 删除对照由驱动传入独立检查器。上游消去整组 flow 及其路径，或仅去掉一个营业/个人实体与其 at。其余逐字不变。需要标出证据的时间、主体、目标、前提版本和更晚的变化。平静不要求所有人都毫无动作，只要求没有实际的独立约束交汇。
