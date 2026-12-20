# E2.1 · 五题及图书馆的固定机制差分

**本次证据属于公开题。** 先验参照 f47a7c9，运行内核 d122380，人物基线 cc1b96b。不要用新代码修改已存结果。使用本记录所在提交的干净副本及 Node 24.14.0 复跑 `node tools/capture21.cjs --verify`。另见 [输入和原始轨迹](cases/inputs.json)、[逐笔决定](decisions.jsonl)、[人物切片](views/people.json)、[实际与参照](comparisons.json)、[各变体摘要](metrics.json)、[源码与结果清单](manifest.json)。

- 五题、跨题与 H01–H06 在基准、改显示名、重编号、交换录入、重开、拆段各 32 条固定轨迹，可比字段 SHA-256 同为 `a9908ed6e1a74005583afa8c7048b69d7788c3a53161ceae5fef14a097a3508d`。基准 146 行。独立检查器从前后差异核三种存量、来源、交接、可见和消息先后，另逐条从输入重演。不支持的物理量没有标成真值。
- [独立 Python 差分](../../prototype/e2/compare/README.md) 对齐原脚本 39 个直接检查、删项、H01–H06 三方及 360 份 E0 固定输入的 3,024 个共同边界。五个损坏样本均被拒。见[原始回执](../../prototype/e2/compare/receipt.json)。
- 第 17 篇示例中，甲加板是 3，再放乙为 5，4 的上限阻止第二次放置。拿掉板不再保持原支撑。杯水与溶质各分两份，温度档分别沿用。屋顶封堵改变以后的路径，已经进入的水仍在那里。花瓣 4 份中取 1、余 3 打散。撤除主要固定后，同一件物品仍由另一个有效固定支持，缺落点时不编造位置。
- 图书馆 [6 题 133 处](cases/library.json) 均对齐，含两册身份、递出和接收、旧页、证据不足、12 个受控切片和迟到的展示。未运行画室，未证明 RC1 有此语义。
- [10 份只读实例](views/read.json) 和 [单项借用](cases/loan.json) 是本方实现。A10 先验世代、来源与作用域，真正落笔留 E2.2。A11 亲见、听说、草稿、撤下、未读区分。A12 原因外无改写。A13 用 SQLite 子进程结清前、事务中、提交后三处中断和世代拒旧。A14 逐段、整段、拆段时的共同结果一致。J0 是双方合同回执，J1、J2 要等实际宿主。
- [失败与复核](../e21-failures/README.md) 包括旧版越权、冲突、混合支撑环、超载、空打散、先读后核导致检查器误报、温度变化误唤醒未知溶质。新增 [时序反例](../../prototype/e2/reference/boundary.test.cjs) 对照 [修前](../e21-failures/boundary-before.txt) 和 [修后](../e21-failures/boundary-after.txt)。对同时缺少排队权的取物只记共同接触。同源或同受体过载的输送未决，禁止按标识先后分最后一份。相邻管路按同一前态入账。结算未完的时段只允许存盘和追平。原始终端输出在 runs/，入库文本仅整理行尾，保留[源摘要](../e21-failures/originals.json)。
- [同批回归](tests.txt) 为当时的 220 项。包含人物开发基线，不足以解除其后发现的记忆与委托问题，最终准入看修复版的同轮实测。无真实模型或服务。命令如下。

```powershell
node --test --test-isolation=none prototype/engine.test.cjs prototype/e1/e1.test.cjs prototype/e1/blind.test.cjs prototype/e1/handoff.test.cjs prototype/e1/bench.test.cjs prototype/e1/e12.test.cjs prototype/e13/*.test.cjs prototype/e13/desk/desk.test.cjs prototype/e2/reference/*.test.cjs prototype/e2/library/*.test.cjs prototype/e2/host/*.test.cjs
node tools/capture21.cjs --verify
```

规则包按能力、量、介质、路径和许可工作。题名仅出现在内容、旧接口的映射和试验驱动。修改入口和输出的一致并不等于推导自然年度、连续力学、热力学、任务型模型、真实物品安全或长期容量。日常合成书仅采用低烈度、可逆的有限变化。
