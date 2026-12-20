# 从事实账复核 E2.2

[登记的判据](criteria.md) 确定了计分边界。检查器读每支完整的 `{book,events,now,next}`。它无法补齐缺失的观测、尝试或反事实支线。传入原始 JSON，保留失败和未决。检查器不会执行试验、调用模型、编写评语或修改传入的材料。

## 使用

```js
const {reconstruct,assess,auditFacts}=require('./prototype/e2/review/check.cjs')
const single=reconstruct(ordinary)
const proof=assess({ordinary,deleted,fixed,alone,removed})
const physical=auditFacts(ordinary)
```

- `reconstruct` 面向[公开矩阵](../growth/data-contract.md)。从初态逐行重新计算版本、库存、同地可行集、真实到期的机会、提案、分配、观察、放弃、占用和解除。技术故障单计。返回 `writes`、`opportunities`、`interactions`、`excluded`、`counts`。同刻争用同一目标算一个交汇，列出所有胜方和受阻者。版本指向当时读到的字段或关系组。水量以去掉单次写入后的库存复算，后续饱和可以抹去早期差异。可用性没有变化的读取会保留排除理由。
- `assess` 的 `removed` 为一个主体 id。逐一核验四册。删因册仅删除该主体及其边，固定册采用同样的初态，按普通册对齐留存者每次意向，独立册只去掉其他活动主体，保留物理条件。每支的机会均需到齐。若某支技术中断，则中止该项证明。删因造成的变化依次记录于 `differences`，`firstDifference` 给出自由与固定两支中首个有变化的留存者机会，`unrelated` 列对齐后未变的记录。
- `interactions[].verified` 表示指定删因在自由与固定两支均重现了该处约束差异，且另有独立起因见证。`aftereffects` 每项关联一个已验证交汇，`later` 列自由删因中受影响的严格更晚的机会，`fixed` 列固定复演中可追到的后效，`fixedAlso` 表示两者存在同一个后续机会。仅重新读取原起因、仅改变了仍不影响行动的意愿数值、仅重复讲述都不给后效。消去一项因素时若多个条件相互作用，证据表示该项在给定条件下的贡献，不宣称唯一解释。
- 证据不合约时抛出带 `code` 的异常。能定位到行时还含 `seq`。不得把被拒账本作平静样本。

## 其他账本的硬约束

`auditFacts` 单列 `ledger-only`。它检查决定和时间顺序、记录版本、删写前态、库存界限及已知量逐笔守恒、实体来源、支承与嵌套重量、重复位置、容量、关系环、投递来源和状态、已读与撤下证据。未知量另列。它不能从普通 JSON 证明外部授权或未记录的事实，对非矩阵任务仅核验首次出现时的版本上限及后续增量。新领域的条件、策略、因果与评分须另行核查。此入口没有陌生题目、执行步骤或预设结论。

## 校准与证据

项目根执行

```powershell
node --test --test-isolation=none prototype/e2/review/*.test.cjs
node prototype/e2/review/calibrate.cjs
```

核心只有 `ledger.cjs`、`matrix.cjs`、`check.cjs`，使用 Node 内置库。`hand.cjs` 与 `check.test.cjs` 采用独立手写的机制材料，`compatibility.test.cjs` 和 `calibrate.cjs` 才在这些材料上调用引擎。后者穷举 96 组机制变体，每组检查重排与三种删因，不读取登记包，不参与自由矩阵分母。

本机 `runs/e22-review/` 保留校准各轮。第 1 轮 14/15，自由册替换固定册既错模式也错意向，检查器先报意向，测试要求先报模式。第 2 轮起先核模式，再单独验证意向。第 7 轮 19/19。机制作业只显示检查器与这些账本相容，登记试验的发现结果须查独立发布的完整运行记录。
