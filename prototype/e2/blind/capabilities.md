# 这一版能验证什么

这是一台有限的离散世界原型。原话由人转录，程序检查格式、能力、参数、账本和判据。可以给陌生物件命名、组合已有能力，名字本身不生效。观察主题和关系是有限词表，未能映射的部分单列待定或未覆盖。已公开的处境与校准不能当作陌生题。未给出的关键规律保留缺口。系统不会从一个新名词推断它的化学性质、具体人的爱好或你期待的结局。

| 题面中的问题 | 可以核验 | 尚不能据此核验 |
| --- | --- | --- |
| 某物放得下、压不压得住 | 面积、层叠质量、刚性跨座、支撑与另行固定、预登记落点、个别折痕 | 连续力学、任意形状、破坏模拟、未给定的雨水增重 |
| 在有限路径中发生什么变化 | 存量与空余、接触、分流、暴露、降温、按整份分杯、融化、个体从群体分出 | 精确热力学、化学反应、任意比例混合、环境自行造水 |
| 之后某人能否行动 | 借用、许可、持有、递交、接稳、占用、归还、同刻争取物品或场地、延误、兴趣消耗 | 自发社交语言、复杂谈判、长程动机、人物人格与感情成长 |
| 谁知道哪一件事 | 本人看到、异地公告、听闻、送达未读、草稿、撤下、授权重查旧时点 | 读心、自动补全往事、按后来知道的情况改写过去 |
| 空白处怎么出现新东西 | 已登记单元受实际勘查、自然阈值、明确授权触发，有限候选一次确定，连接重算路程，场地改变机会 | 无限扩写、给全世界添加一条新法则、凭普通发言直接写入事实 |
| 多久、多少人 | 短时多过程、局部休眠与唤醒、独立重演、变化与残留的查询 | E2.4 的完整一生与压缩、E2.5 的烈度体验、E2.6 的百日规模与日用可靠性 |

## 语义与范围

数字都是有上界的非负整数。未单列上限为 1,000,000。质量、面积、水量、溶质量、个数、时间格、温度档、步长、兴趣点、席位是不同的量，不能换单位混算。书的时间格须先声明。没有自动换算真实秒、千克或摄氏度的系数。water、solute、units 必须附对应上限，允许显式 null。mass、area、limit、seat、warmth 也可未知。未知与零分开，缺失的字段不能自动补数。下表给出正式准入的词表。字段可组合的精确限制见 [program.cjs](program.cjs)、[ordinary.cjs](../rules/ordinary.cjs) 和 [catalog.cjs](../rules/catalog.cjs)。

| 能力 | 所需字段和条件 |
| --- | --- |
| place | 仅地点 |
| person | attention 表示是否注意。非自主主体可用正整数 arrival 与 enroute 表示在途 |
| portable、surface、anchor | portable 有 mass 和 area，可选 water、crease、folded。surface 有 area 和 limit，可选 air 和 seat。seat 取 flat、paired、slope 或未知。anchor 提供独立固定。folded 只保留状态 |
| rigid、articulated | rigid 标示可跨成对支点。articulated 需布尔 opened。打开本身不能证明已经晾干 |
| material、liquid、solid、cooling | material 可带 water、solute、units、mass、opened。liquid 需 water，可带 solute、warmth、opened。solid 需 water 及 phase 初值 ice 或 solid。cooling 需 warmth，每格最多降一档至 0 |
| flow | medium 取 water、solute、units。rate、period、cycles 都为正，表示每次上限、间隔和剩余次数的初值。open 控制主路径，condition 取 always、contact、exposed、melt。旁路只接有剩余数量且实际有路的部分 |
| aggregate、catcher、displacer | aggregate 有 units 与正 threshold。catcher 的 units 初态为 0 或未知，个体来源另记，禁止与聚集或可分流库存混用。displacer 为驱散工具 |
| work | work 取 due、delayed、finished，绑定 requires。当前用直接支撑占用判别延误 |
| connector | active，distance 为 1–64，有两个不同地点作端点 |
| station | active、quality 0–16、ticket、services、water、capacity 1–8。advertised 可选，省略时无异地公告 |
| person + routine | 除 attention 外有下列共同字段、walk 0–64、fatigue 0–100，可选 onChange 在没有可行项时按依赖休眠 |
| market | 下列共同字段、consent 与 units。库存决定能否开张，占用席位并不等于成交，不扣除售货数量 |

场地、营业和居民使用互异的正 ticket。共同字段为 ticket、need、low、high、interest、duration、delay、period、cycles。0 ≤ low ≤ high 为能接受的场地水量，interest 为 0–100。正 delay 从开书时起算，正 duration 不超过 period，cycles 取 1–128。need 取 rest、display、work、angling、shelter、wash、trade、reading 之一，services 取非空无重复子集。它们是用途匹配标签，不能由字面推导出交易、钓获或劳动成果。

- [局部决策器](../policy/local.cjs)只收当前自身条件和可见候选。本人需注意，营业者需同意且有库存。可行项按用途、活动状态、剩余席位和水量区间筛选。兴趣为正且「兴趣 + 质量 − 路程 − 1」为正时才申请，按最高值选择，同分用冻结种子、本人票号、机会序号与候选票号稳定排序。没有强制相遇、指定对象或动作日程。公共筛选最多推荐两个，本人也可选未被推荐的合法候选。
- 同一时刻先结上一段的流量等持续影响和离场，再按依赖展开，之后按共同前态收齐窗口。争位时用种子、时点与个人票号稳定裁决。占用按期限释放。准入后允许在同一窗口转至可达地点，步长计入选择成本，不模拟每一步走路。成功使用后个人兴趣减去 fatigue，最低为 0。降为零不等于一生不再感兴趣。
- 不同时间的关系由事件前后态、since 与 via 复原。载入的关系严格限 at、enroute、held、on、fixed、owner、permit、offered、requested、landing、inlet、outlet、bypass、contact、requires、channel、path、inside、sight、controls、endA、endB。使用关系 uses 只能由运行产生。仅在题面明确时填写许可、控制、见闻通道和能通行的路径。
- [单元展开](../rules/expansion.cjs)限于 station 和 connector，每个单元 1–8 种候选。未授权展开可含一个空候选。自然展开要求原地 material 或 station 中的 water 达到正 minimum。已选过不重抽。授权输入只能激活预登记单元。常规发言没有授权能力。
- 本版不调用模型，没有提示词、可编程脚本、联网、画室、现实任务或真实投递。策略、预算和种子见 [limits.json](limits.json)。叙事表达没有评分权，测量器没有执行权。
