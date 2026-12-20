# 冻结包使用方法

给出题人只需要[空白表](submit.md)和[能力说明](capabilities.md)。后面的操作由维护者执行。已公开的题面、答案、校准、变体和演练均为已知材料。切勿把它们投入正式批次。正式运行须由 AfterRain 出题。**恢复和校准无需出题，不写正式收题目录。**

## 取得同一个程序

从引擎根运行，要求 Windows x64 和本机 Node 24，正式执行器随包固定为 Node v24.14.0。无需 npm、Git、Python、模型、浏览器或网络。发布摘要和源码清单在仓库 evidence/e23 及 sealed/history 下。离线备份要复制完整封包、受信的外部摘要、恢复器摘要和下列启动说明。新建目标名只用一次。

```powershell
node tools/afterrain.cjs verify
node tools/afterrain.cjs restore inspect-v1
node tools/afterrain.cjs self-test
```

第一条核对完整成员、依赖、恢复器和运行时。第二条把固定源码放入 runs/snapshots/inspect-v1，便于人工审读。第三条在新目录从公开 S1、S5、H01、H05、木桥恢复 15 局，各另复核一次，预期 48 项模拟和 3 项明确受阻，迁移仍未证。输出在 runs/e23-known，每次新建。任何版本的主动改动都不写回封包。

独立恢复时在空目录中指定外部包目录 `$pkg` 和从独立交接取得的完整清单摘要 `$pin`。恢复器的固定摘要为 `99520b9eb04bc6ddfacec9fda7196c8e58022d4f105bd821a794cfb960eb5468`，Windows x64 运行时摘要为 `63c259c81e5d472b5f11c8d506070130cb04a1ecf84b80377a34ed6ec9048088`。不可从待验目录自取信任依据。

```powershell
$helper = '99520b9eb04bc6ddfacec9fda7196c8e58022d4f105bd821a794cfb960eb5468'
$node = '63c259c81e5d472b5f11c8d506070130cb04a1ecf84b80377a34ed6ec9048088'
if ((Get-FileHash -LiteralPath "$pkg/manifest.json").Hash -ne $pin) { throw '清单不符' }
if ((Get-FileHash -LiteralPath "$pkg/recover.cjs").Hash -ne $helper) { throw '恢复器不符' }
if ((Get-FileHash -LiteralPath "$pkg/node.exe").Hash -ne $node) { throw '运行时不符' }
& "$pkg/node.exe" "$pkg/recover.cjs" restore $pin recovered
if ($LASTEXITCODE -ne 0) { throw '恢复失败' }
$entry = 'runs/snapshots/recovered/tools/afterrain.cjs'
& "$pkg/node.exe" $entry --package $pkg $pin verify
& "$pkg/node.exe" $entry --package $pkg $pin self-test
```

任一源文件、运行时或清单不符都停止。后续独立命令同样在入口后加 `--package $pkg $pin`。恢复包是内容寻址、校验且拒绝覆盖的本机副本。它没有第三方时间戳、作者数字签名或硬件写保护。保存首跑每一步的外部摘要另作核对。原目录丢失时应从整份备份复原，禁止另开根目录冒充首次执行。

记录进程负责校验包、读取指定文稿和独占写入。它是受信的本机代码，按固定目录和文件名写入，启用强制落盘。Node 24.14.0 的权限模式会拒绝这里的 fsync，因此记录进程没有使用该模式。独立模拟子进程始终使用权限模式，只读 14 个已列文件，无写入和网络许可。两者均不加载第三方插件或系统环境中的模型配置。不能把本机同权限用户恶意改文件、改程序或倒回整份目录视为已隔离。

## 收到原题以后的顺序

下面的变量取上一步真实回执，文件由维护者整理。收题前不执行这些命令。原话用 UTF-8 的 txt 或 md，保留原始换行及字节。预期、答案、评分意见存另一文件，若无则省略。补充说明逐次追加，只在确有歧义时使用。题号以首跑前映射表为准，顺序必须与原话一致。一次通过原稿提交整批。正式资料只进本机忽略目录 submissions/版本名，勿放进 Git 或交给另一项目。

```powershell
node tools/afterrain.cjs intake $original $notes
node tools/afterrain.cjs clarify $head $clarification
node tools/afterrain.cjs preview $mappingDirectory
node tools/afterrain.cjs lock $digest
node tools/afterrain.cjs first $lock
node tools/afterrain.cjs audit $lock $firstPin
node tools/afterrain.cjs score $lock $firstPin $auditPin
node tools/afterrain.cjs status
```

1. intake 产生 head。clarify 可省略，每次传最新 head。只为约束询问必要事实。单份上限 262,144 字节和 4,096 行，至多 16 份补充。超限或缺资料不能静默截断，不把拒收当作世界受阻。
2. preview 先验证文稿、数据、转录依据、词表和可执行范围。返回逐行审阅路径和 digest。必须向出题人公开逐条对应、未引用行、缺口和能力内必测项。参考解仅供审阅。重新映射另留一份，旧说明失效。lock 只在首跑前锁定最后核准的 digest，返回 lock。此后不能换规则、补写题意或重抽种子。
3. first 只发起一次，整个目录保留原始记录。按题序和 17、43、107 的顺序，每局先独占登记落盘，后启动只接收运行数据的子进程。故障和拒收也占一局。first 输出 pin，作为 firstPin。audit 在整批结束后只对完整结果另起进程，输出 auditPin。复核失败不污染或替换第一次成绩。score 只读两套记录，逐项给出原值、实测、证据号、各层分母和每题首差异。相同命令只校验原评分。工作目录的源码或宿主更新不参与。
4. 输出丢失时先用 status 对照已有外部摘要。若确认首跑进程已退出且无完整封存，执行 `node tools/afterrain.cjs close-first $lock` 保留未完成批次。若中断在独立复核期，用 `node tools/afterrain.cjs close-audit $lock $firstPin`。不在运行时并发收口。未知结果不重发，剩余项不能补跑。暴露版本改变或文件损坏则停止判定。原始文件、首次失败原因、修正和后续仅作回归的结果必须分开。
5. 等 AfterRain 本人独立核对。保留逐字意见及其摘要，不得代签或凭演练给出迁移。原始评分恒保留未证状态，另附独立结论。必要条件和复核表见下文。

## 转录文件

转录目录必须恰含以下三个 UTF-8、无 BOM、可精确往返的 JSON 文件。禁止重键、可执行代码、回调、隐式规则和额外字段。每个文件上限 1 MiB。只允许原有能力及有原文依据的参数。判据、执行数据、原文行号三者独立，评语和题号不能进入执行器。

- **worlds.json** 形如 `{format:"cases/1",cases:[{id,setup}]}`。最多 12 题。setup 为 `{start,until,entities,links,cells,inputs}` 或确实没有可执行部分时的 null。开始时点 0–100,000,000，最多推进 256 格。每题 64 个初始实体、192 条关系、8 个展开单元、24 次干预。匿名程序上限 65,536 字节。编号以英文字母开头，之后限英数、短横和下划线，至多 40 位，不可与原型属性或系统编号混用。实体按原文初见顺序，系统另编 e001 等中性编号。展开单元、动作、消息分别用 u、i、m 前缀重新映射，保留对照。展开单元名、派生身份、原有实体与收集产生的新身份不能相互重名。不可重排候选或票号择取结果。
- **criteria.json** 形如 `{format:"criteria/1",cases:[{id,checks,newEffects}]}`，与 worlds 顺序和题号完全相同。每题 1–48 个检查。检查必须覆盖题面的全部必测问题。审阅原稿中的未引用行，不得利用省略信息挑选可通过的子题。
- **mapping.json** 形如 `{format:"map/1",rows:[{path,source,from,to,because}]}`。source 为 original、clarification-1 等，notes 只可引用到检查与新组合说明。from 与 to 为首尾均含的原稿行号，从 1 起。总引文行数最多 65,536。理由限 1–400 字符。path 为题号加斜线，再接 time，或 entity/0、link/0、cell/0、input/0、check/0、novel/0 等，数组从 0 起。空程序用 gap。每一行数据均需依据，多个依据可分行。原题和澄清的非空行全部按行号核对。标题等非语义行只可另列可选数组 `ignored`，每项含 source、from、to、because，必须公开排除理由且不得与引文重叠。备注不要求用完。检查会拒收漏行，仍需人工确认引用是否恰当。预览顺序由带前序摘要的独占记录固定，只可锁定最新完整预览。不能证明的参数不能靠一条无关引文合法化。

### 执行输入

实体 `{id,caps,v,limits?}`。取值和能力范围见 [capabilities.md](capabilities.md)。有方向关系为 `{kind,from,to}`。展开单元为 `{unit,source,revision:1,trigger,variants}`。source 为 place，trigger 限 action、nature、authorized。nature 另需 depends、minimum。候选为 `{caps,v,limits?,to?}` 或规则允许的 null。connector 必填另一端 to。派生身份由 [expansion.cjs](../rules/expansion.cjs) 中 identity 计算，匿名化同步变更。执行器配置固定 book/1、anonymous、main 和 daily-2。

外界干预按有依据的时间与先后填写，每项含唯一 id、at、kind，仅限下列附加字段。不能为了验证假说补动作。自主主体只交其初态和目标，不写代它选择的输入。自然影响、营业和自主活动在没有任何外界输入时也能推进。

| kind | 字段与约定 |
| --- | --- |
| attempt | actor 为非 routine 的 person，action 为下列有明确外部依据的一次尝试 |
| joint | item 与至少两名不同的外部 parties，每项有独立 id 和 actor，共同尝试 take。总预算按人数扣。同一时点对同一物品只允许一组取用 |
| receipt | message、to、stage，须匹配在先的 report。sent、delivered、read、unknown、withdrawn 只按合法阶段前进，未获读证不得算听闻 |
| survey | actor、unit，绑定 action 类型单元，须本人在场且在注意 |
| install | unit，限明确授权且预先登记的 authorized 单元 |

action 含 op、item。无附加字段的 op 有 reach、take、receive、crease、borrow、giveBack、inspect、observe、remove。offer、separate 需要 to，place 需要 on，answer 需要 to 和布尔 allow，open、toggle 需要布尔 value，collect 需要 to 与新 instance，disperse 需要 to 与 tool，divide 需要 to 与整数 amount，report、draft 需要 to、message 与本人的先前来源 source。没有自由文本写入世界的字段。

### 判据和判定

检查一律有 id 和 type。exact 与 barrier 还需 query 和 expected。可用一个严格值，或对象 perSeed 指定按种子顺序的三个严格值。barrier 只允许 action，且原账必须确实为 blocked、原因与事先要求一致。unknown 只有 query，要求有实际的未知依据。gap 只另填 reason，限 missing-law、unknown-parameter、ambiguous、no-evidence。outside 对应 unsupported、uncovered、over-limit。查询字段、时间截面和序号见[只读量测](measure/boundary.md)。不能以成功码或表面相似的台词代替净变化。同一类型的同一查询不可换检查号或键序重复列入。state 必须存在该字段的合法来源。link 先查端点类型与方向。窗口序号不得超过已登记周期次数，未发生的合法机会不能靠预计值通过。`@batch:时点:p:flow:成员号` 依据实际并流成员读取整笔裁决。

newEffects 每项填 claim 指向一条 exact 检查，components 给出 2–8 个不同来源路径，省略题号，限 entity、link、cell、input。只查 state、link、exists 或 distance。表达借用意向的 requested 边除外。各种子都必须通过所指的检查，至少一次有非空证据支持的净改变并能从最后的变化沿读版本追溯至所列源。从最后一次有效变化查实际参与者及其读过的版本。多支并流只取相关介质上有实际改变量的支路。共同窗口只取目标相关的实际使用者和场地。旁观者、索引、无流量支路、撤下关系的旧版、只写入 delayed 的延误不作新后果凭据。每项来源都须可追溯，至少一项直接在最后一笔上。有些间接作用可能无法取得此证明，保留实测与证据缺口。它不能代替人对新颖性、真实因果联系和忠实转录的判断。

只将所有种子复核完整、该题没有待定或错误且至少一局有实际变化的检查标作可复核的效果。measurableCandidates 按种子计，witnessedChecks 按题号和检查号计，witnessedPrograms 按匿名组合去重。执行失败和超限都留在登记内，executed 计有子进程启动证据的首跑，verifiedExecutions 计有独立完整核验的首跑。中断造成的未知保留原号，不能凭没有回执推断未启动。distinctSetups 含观测终点，重复的初态和干预标注 duplicateOf。

[已公开摘要](published.json)只在评分侧使用。核对匿名化后的初态和干预，忽略对象键、能力集合和服务集合的顺序、截止时点、外部题号、断言与预期。实体和候选先后仍有语义，不能重排。known 为真时永久只作回归。unmatchedPrograms 只说明未与这份有限索引重复。遗漏的历史变体和其他已知材料也没有陌生题资格，仍须人工排除。

单局上限 192 笔事件、128 次自主机会、4 MiB 输出、15 秒墙钟、192 MiB V8 老生代。内存峰值单列，老生代限制不等于进程总内存。无重试。每个完整首跑仅有一次隔离复核。核对拒绝、失败、空白和预算用尽的分母。逐检查、逐种子、逐题分别列 simulated、blocked、pending、error。汇总先看错误，再看待定，全部为受阻时才归受阻，其他有实测值的归模拟。诚实待定不会贡献成功。尚未出题、超出能力、全部受阻或未见新后果都不能证明迁移。

仅在收到 AfterRain 明确的独立逐题评价后，维护者将原话和逐条标注分别保存，用 `node tools/afterrain.cjs author $score $statement $decision` 单独附记。decision 为 `{score,source,reviewer:"AfterRain",untouched,cases:[{id,faithful,verified,claims,from,to}]}`，source 为原话字节 SHA-256。以 from、to 指回原文。untouched 记录未改逻辑或人工修补，faithful 和 verified 分别记录转录与事实证据的独立核对，claims 仅填作者认可新颖且有实际后果的候选检查号。不能以工具猜测代替意见。单机文件不认证作者身份。原版完整、无改逻辑、硬约束无违例、能力内必测项全通过、存在经确认的真实新组合后果时，结论只适用于该版该题集。改版仍要另行出题。
