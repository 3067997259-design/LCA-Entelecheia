# 封版前登记 · 只读量测 1

本目录只读既有 E2.1 与 E2.2 公开记录。单次调用没有期望值、评分备注、题目、决策入口或持久状态。以第 25 篇所需的“实际后果”作保守判定。量测和因果迁移验收分开。

## 输入与时点

`validate(query)` 合法返回 true，否则抛错。`measure(trace,query)` 只返回 `{value,seq,effect}`。trace 含 book、events、now、next、views、tasks。views 以主体编号索引，取结算完毕后本人可见的观察。tasks 为最终调度记录。使用独立 `review/ledger.cjs` 重建通用前态、版本、关系、读证、身份及守恒。不导入执行器、内容包或行动策略。

- 每个判据都要有字符串 kind、整数 at 以及下表中该行且仅该行的附加字段。只接收不带原型扩展、取值器或附加字段的普通 JSON 记录。编号使用现有 token 词法。标量字段、关系及模式按冻结词表核对。
- at 从书本的 start 到 now，当刻所有已决事件均纳入。若 next 与 now 相同，now 仍未结清。超出已结范围、任务漏结、重复序号或决定、前态不符、量值无依据、非固定类型均报错。
- seq 按升序列出直接支持量值的实际账本序号。初始事实不冒充事件，纯初态与无正证据的空集为 []。撤下是访问限制，作用于当前查阅的旧页，故仅撤下依据可能晚于查询时点。不得向前台或居民投递这些审计序号。

| kind | 附加字段 | value |
| --- | --- | --- |
| state | entity, field | 实体 v 中的标量。缺实体、缺字段和数组报错，明确未知为 null |
| exists | entity | 该身份在此刻是否已入账。阶段结束的实体仍有身份。可查询尚未产生的合法编号 |
| link | relation, from, to | 该方向和端点的关系是否存在，已退出关系保持可追查 |
| saw | who, mode, topic, subject | 本人在此刻及以前获得、现仍获准使用的指定见闻。模式限 seen、heard 或仅限 station 与 occupied 的 posted，区分异地公告、现场所见和本人读到 |
| distance | from, to | 地点间按可用连接和正整数代价求最短路。自身为 0，不通为 null |
| window | subject, ordinal, field | 主体第几次实际机会，从 1 起。outcome 为裁决类别，attempt 为目标编号或 null，available 为按现场票号排序的可行目标编号数组 |
| action | id | 截至查询时点原决定的 result.code。未入账的拒绝或不存在的编号报错 |

话题限 gathered、dispersed、inspected、collected、found、checked-empty、station、using、occupied、contact、lent、refused、reach、take、offer、receive、place、crease、open。saw 需要附本人最终视图，其余已附视图也逐一校验。action 可以指向登记的外部决定或账本内部按时点派生的决定。并流检查 `@batch:时点:p:flow:成员号` 按该刻 resolve 的实际成员核对，不依赖哪一员的排序名排第一。结果仍指整笔，不能由并流开出推得某条支流实际有流量。已提出借用请求 requested 只算表达。取得许可 permit 和已递出但仍待接收的 offered 按各自的关系变化衡量，均不代替实际持有 held。

## 真实变化与反例

只有 state、exists、link、distance 的当前值确实相对本书初态改变，并且相关字段、身份、关系或拓扑有实际写入，才允许 effect 为 true。数值变化到零也可成立。未定义、未知或只有新身份初始属性时不靠 state 拿分，可另核 exists。初态就满足、先改变后恢复、只改无关属性或缓存、只调度、只出示话题、只是成功回执均不成立。saw、window 和 action 始终不单独计作实际后果。判据符合预期、首次执行、完整性和其他迁移条件由独立评分层处理。

预定回归包括公开五题、图书馆原动作、H01 与 H05、原有撤下和已送未读反例、公开可达与机会记录。验证同刻完整切片、早读和越界、撤下后复查、改变后复原、派生身份、同号重投、假回执与篡改写入、伪造机会和见闻、输入不变。禁止新增故事、人物、场景、结局或陌生测试题。
