# Entelecheia · 六类操作 1.0.0

本版固定 J0 的 JSON 值与可观察行为。发布状态以同目录 manifest.json 和引擎交接页所列 SHA-256 为准。消费方须先核对版本与全部文件，拒绝未知版本、未知属性、重复 JSON 键和无法无损表示的请求。UTF-8 无 BOM，整数字段限安全非负整数。request.schema.json 与 result.schema.json 为 Draft 2020-12 结构约束，语义与状态转换见下。输入端预先解析为普通数据对象。同进程替身只面向受信的合成测试驱动。

## 对接顺序

vectors.json 是独立案例数组。每例从 initial 另开副本，先按顺序对 setup 中的 {grant,request} 发起调用，最后一次以根级 grant 和 request 取得结果，与 expected 完整比较。setup 中只会有合法操作，可能包含结果未知。读、拒绝和完全重复请求对整册无副作用。setup、initial、grant、expected 及原始决定号严禁发给模型。测试环境可以直接加载投影作为输入来核验消费行为，宿主仍须独立构造错误路径。人工审计用 synthetic.json 独立于运行输入。

每个真实绑定由宿主从现行身份取得。用例中 grant 是这次核验的可信替身，分别绑定 scope、actor、channel、audience、purpose、materials 和 display。不能从请求自己衍生授权。scope 与当前书、分支、载入世代、规则和单书策略逐项相等。at 是本册离散时点，春日书取第 13 天当地分钟，画材店取当地步。t 为桃子、q 为晴汐、k 为店主，host 与 clock 是程序。材料为短引用，地址与来源版本独立。全局最新序号不充当前提。

写入的 id 在同书同分支内唯一。先复核权限，原业务输入完全相同才可幂等返回，比较业务时排除 epoch，恢复后必须用新世代重新核权。重复核对 input 或 delivery 只显示投递当前阶段，无正文。撤下后旧成功不构成读取许可。新写入必须 at 等于 now 且 until 不早于 now，时间窗含端点。重复合法决定不受后来的游标和物品版本变化影响。相同主体换号也不能重用窗口或重发同一个来源。投递受理时锁定实际收发人、地址版、通道和来源内容版本。后续核对不能沿用已变更的绑定。每次写入的实际状态、回执和观察依据一起成立。显示和规则版本改变不追改历史。

| op | 通道与用途 | 执行与最少结果 |
| --- | --- | --- |
| advance | clock / settle，听众为空 | from 与 expected.cursor 等于当前边界。trusted 且未暂停才结算到 to，目标不超 until。J0 遇下一个领域边界先停，remaining 为剩余区间或 null，next 为待处理边界或 null。 |
| input | dm / say，唯一听众为 recipient | 与来源的实际 from、to、channel、revision 和地址版本相符。statement 只建投递，delivery 绑定原号。draft 不建队列。说法无创作、许可或执行效力。 |
| context | self / decide，无对外听众 | 本人 subject 只取当时获准 materials 内的有源见闻。先筛用途和退役范围再选。options 限当前已分配可尝试的窗口号。读不到资料时不得提示秘密存在。 |
| attempt | local / act，唯一听众为 owner | 仅 borrow，核验已发给本人的窗口、短对象、所有者、版本与答复。合成店主按既定 reply 决策。lend 只记许可与修订，refuse 消耗窗口但不改持有，不代表物理占用。 |
| delivery | dm / verify，host 向原收件人核对 | 按原号核对地址和源版本。evidenceAt 不得倒退或超前。accepted → sent → delivered → read，accepted/sent 可转 unknown，unknown 只按新证据转 sent 或 delivered。各阶段可 withdrawn。相同阶段不重记。只有 read 产生 heard，不产生 seen。撤下阻止重用，保留已发生的独立事实。 |
| page | page / display，听众和观察者均为本人 | 只取精确阶段、时点及授权材料内的本人切片。v1 仅 local，display 须为真。无关系或缺失项用空数组。不能借机获得目击、调度、生成或外发。 |

## 输出与兼容

- ok 包括 settled、accepted、draft、view、licensed、recorded、slice。accepted 不能说明已送达。blocked / refused 是有据的店主拒绝。pending / unconfirmed 只核原号，不能读作失败或重发。
- unavailable / index 表示索引落后，capacity 表示无法无损提供。rejected 的 code 区分 version、shape、scope、binding、permit、future、source、id-conflict、expired、clock、duplicate-source、stage、window、precondition。这两类的 data 为 null。未知操作固定返回 op 为 null 的 shape 拒绝，禁止原样回显。仅受信主进程使用错误码，呈现给无权者时不得区分猜号和材料缺失。
- 1.0.0 只精确兼容 1.0.0。版本反例特意不符合 v1 请求结构。无 HTTP、路径、角色提权或真实审批字段。增加动作、多人、镜头外发及持久化形态需另议新版，不得静默降级。已发布目录按字节冻结，新版另开目录并另附清单。
- synthetic.json 的 C1–C4 与花筏时间线是语义夹具。C1 用种子 17 原匿名动作，店主独立一步。H01 同分钟先送达再读，另有送达未读和 H05 只草拟。J0 只重放 13:16 及其前置观察，完整物理与长史另验。expected 仅供检查员，common 与 onlyH01 的分人记录取并集后按时序读，末尾提问不包含回复。
