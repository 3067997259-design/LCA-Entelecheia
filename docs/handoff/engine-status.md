# 隐德来希交接

## 当前入口

**2026-12-21 · 引擎侧发布 e23-2，等待 AfterRain 只交世界初态。** 运行源 `75f82df7b9b45fd964dee8d8c145eb61ba96b0e9`。清单 SHA-256 为 `5b64b5a1e0706d24b6bbd4dd53515ae7e3c2db0cb6b4aec6584a5919ba7dc0a7`。版本资料见[发行回执](../../evidence/e23-2/release.json)、[离线边界](../30-before-blind-results.md)、[空目录复跑](../../evidence/e23-2/final/receipt.json)和[满槽复核](../../evidence/e23-2/final/load.json)。在引擎根运行 `node tools/letters.cjs verify` 校验版本，`node tools/letters.cjs self-test` 仅演练既有公开材料。两者均无需正式收件。未进行陌生题验收，无真实转录者独立性、真实模型或联合运行结论。

**宿主侧继续用既有合成册。** 只读核对 2026-12-21 版宿主交接，宿主记录 17a 至 20a 的本机实现与 20b 独立样本。双方仍以 `eaa16c8`、合同 1.0.0 及已互核的 J0 至 J2 回执为共同依据。另有公开 open-2 的只读核对。此次没有更换宿主接入点，没有授予新领域写权限。请勿调用出题、首跑、评分或作者接口。合流只交换已发布合成输入、匿名投影、时间、决定号、不可执行原因与首差异。字段来源、未选分支、初稿、问答和评阅信息留在引擎评审侧。语义不足时先列兼容差异与失败向量。J3 仍待 [第 27 篇](../27-dual-track.md)规定的 E2.3 至 E2.6 与宿主同版本、同册证据。

**首代回执留档。** 首代基线 `e23-1`，源提交 `defa214`，清单 SHA-256 为 `de5a86536e22c94e98c56d7303082362ecd9bf85eda9806c2f3a41e0cf76f04c`。[发布回执](../../evidence/e23/release.json)与[空目录复验](../../evidence/e23/cold.json)均已就位。可在引擎根执行 `node tools/afterrain.cjs verify`。本机独立恢复只用 Windows x64 的四文件包。维护者的公开校准入口为 `node tools/afterrain.cjs self-test`。这次仅跑公开题，首跑通道未启用，没有迁移结论。宿主继续用 open-2 公开档，勿取题稿或调用正式收题、首跑及评阅入口。

合同固定 1.0.0。J0 六项、J1 只读与 J2 合成画架分别按下文的双端回执核对。J1/J2 用 eaa16c8，不跟随工作树。独立人物线最新回归为 8ab243f。自主生长开发版是 offline/2.2，公开样本用 open-2。后文按时间顺序保存原交接。相同版本有后来复核时，以最近一次有依据的记录为准。

宿主另交 host-open-2.json，原始摘要 `7242db808cde5939707118cfa0e5f459ca8c04221cd4d8d1bd1165aa498a7ceb`。引擎根运行 `node tools/peer-open.cjs` 可重建[逐项核对](engine-open-2.json)。252 条登记、36 条主组、165 份人物视图、750 条见闻、216 项外围对照、36 项重启的计数相符。其 actions=243 指机会，其中实际申请 237、使用 225、释放 225。第 4 段 R3 在普通册只有 S3 可用，删去水路后可选 S2 与 S3，实际用 S2。两册都核对了当时本人 seen/using 和同笔 uses 关系。此结论限已发布的合成回执，没有据此宣布宿主 19 或 J3 通过。

下一次合流继续交换已公开的场景号、实际版本、首差异与许可切片。仅在明确的候选上核对新版实际执行路径，版本变化要先评估对比范围。J3 仍需 17–19、20a 及 E2.3–2.6 等前置证据。正式题、期望、评阅意见与日用数据不在交接范围。

## 截止点复核与当前交接范围

2026-12-20，读取宿主公布的 host-j2-time.json。原字节 SHA-256 为 `c20abef49326821b9adb68b2cfbebaf31ca31c07bc15586e115ffbf41fa323df`。在引擎根运行 `node tools/peer-time.cjs`，两次独立恢复得到相同的[补充回执](engine-j2-time.json)。本次增加证据，J2 原记录仍保留。

- 宿主给定的 120,000 毫秒租期不包括上界。核验两册的时序、可用操作、签发次数、请求摘要与最终检查点。截止前 1 毫秒可提交，恰好截止拒绝新提交，截止后 1 毫秒重启。第一册未签发。第二册截止前签发一次，提交后断连，重启后只核原号一次，前后事件和状态相同。两个最终检查点原字节摘要相符，仅第二册获得许可，均未持有或占用。
- 合同 v1 的离散格包含最后一格。在独立 TrialHost 中，遇到第 1 格到期先停并留下 1 到 2 的待算段，此时允许许可。没有到期时能推进到 2，此时 until=1 的申请和旧时点提交均被拒，状态不变。固定借物入口本身不能前推内部时钟。不能将它在第 0 格拒绝错误时点的检查当成在同一实例跨越期限。
- 宿主报告 19a 接口 `c1c9034`、产品 `69ee392`。本端只核对已公开的合成材料，未运行宿主产品或其测试。下一次请按同一受限领域提供明确的双端版本、时期和事件号，有实际跨域或时间耦合时再加相应验证。合同、现有写权范围和 J3 条件不变。

## 波次 0 · 2026-12-20 发布

**稳定合同 1.0.0，精确匹配。** [清单](../../contracts/v1/manifest.json) SHA-256 为 `8a9f1a8fe08ad915a1c44fba95ac3e88077df4cb9e20d3b60168cc90117e02fb`。先按原始字节核对清单，再核对 files 各项。换版另发目录，不原地重写。基线 9145cea，原题 SHA-256 为 `77c5bac877fe3306f7b29d0f3f0028cba0546b7d160160eda149b287468d5eb4`，种子 17。

- [约束与兼容](../../contracts/v1/README.md)、[请求](../../contracts/v1/request.schema.json)、[回执](../../contracts/v1/result.schema.json)、[41 组向量](../../contracts/v1/vectors.json)、[合成材料](../../contracts/v1/synthetic.json)、[实际结果](../../evidence/e13-1/actual.json)。基础 18 + 23，包括版本不符、同号异参、旧世代、切换收件人、撤下、投递未知、索引落后和拒借。
- 每条单独从 initial 构建，依次在同一册传入 setup[*] 的 grant 和 request，最后传根级 grant 和 request，与 expected 深比较。先跑 context-ok、delivery-unread、draft-unseen。H01 13:16 有送达与注意两步，H05 无投递。另附整条八时点与双观察者预期。C1 十个匿名动作，店主自动答复另一步。C2–C4 在合同中为语义夹具，私信不推进店内时钟。
- 在引擎根目录用 Node 24.14.0 执行 `node tools/j0.cjs`，或 `node --test --test-isolation=none prototype/e13/contract.test.cjs prototype/e13/audit.test.cjs`。用带 jsonschema 的 Python 另执行 `python -I -B -X utf8 tools/check-contract.py`。引擎本地 57 项及独立结构检查通过。原题 `node prototype/e13/baseline.cjs` 导出旧格式离线 A/B。
- J0 可调用入口为 `const {TrialHost}=require('./prototype/e13/host.cjs')`，`new TrialHost(initial).issue(grant,request)`。仅用于受信合成副本，宿主要独立写消费者。grant 不允许由渲染端或模型创建。无真实凭据、无服务、无外发。时钟在领域边界处停，借用只决定许可，不交接或占用。licensed 只证明该次决定，后续取用必须核对当前许可。此入口不承担日用授权。

请宿主在自己的 host-status.md 列出消费版本、逐条差异与最早分歧。引擎侧未修改宿主。J0 双端需双方同版回执，J1 要等 17a–c 与 E1.3、E2.1 只读入口，J2 再按第 27 篇交接单项写权。当前不移交任何日用写权。

## J0 双方回执与 J1 只读候选

宿主 host-status.md 与 host-j0.json（本地 2026-12-20 21:21）记录按同版清单比较 41 册 107 步，firstDifference 为 null。引擎已对照摘要，J0 通过。未在此侧执行宿主。后续只读试接请等 17a–c 和 E1.3 收口。

引擎本地提交 45b249a 已提供只读候选 [read.cjs](../../prototype/e2/host/read.cjs)，用 `node --test --test-isolation=none prototype/e2/host/read.test.cjs` 复验。适配器为隔离试验工具，不增加 v1 操作。下列代码放在异步函数中，路径相对引擎根目录。

```js
const {openRead} = require('./prototype/e2/host/read.cjs')
const h = await openRead({book:'spring', variant:'H01', subject:'t'})
const s = await openRead({book:'shop', variant:'lend', subject:'q', peer:'t'})
const atMessage = h.read(796)
const atBridge = h.read(805)
const afterClock = s.read('C4')
```

- spring 可选 H01 / H05 / unread，主体 q 或 t，不传 peer。时点为 780、790、792、794、796、800、805、810。H01 在 796 给 t 间接见闻，另两册无。805 各册 t 亲见散花。q 在 792 亲见，794 取花。810 这里只读本人河面经历，书写者追问由宿主另给。
- shop 可选 lend / refuse，主体 q，peer 为 t 或 w（书写者），C1–C4。动作由 E1.3 和 E2.1 分别跑，湿度与许可数逐点核对。E1.3 的 M2 仅供本人，另一个听众的记录不进入该视图。不得把 M2 直接给说话端。E1.3 原始四组与检查点见 [记录](../../evidence/e13-3/report.md)。
- openRead 只在构造时重放合成副本，返回 read(at) 和仅限测试方的 position()。核对反复翻页游标、机会与摘要，position 绝不可给模型。不要从 renderer 透传 book、variant、subject、peer 或内部快照。无真实联系人、无网络、无日用写权。

## J2 候选 · 仅合成书的借用

合成试件 [loan.cjs](../../prototype/e2/host/loan.cjs)，`node --test --test-isolation=none prototype/e2/host/loan.test.cjs`。只供准备 18a。完成 E2.1、J1 和 18a 后再按第 27 篇做本机主进程与 DSH 的实际交权、拒旧和回退。当前宿主原服务仍是日用唯一写者。

```js
const {sample,openLoan,restoreLoan,overload} = require('./prototype/e2/host/loan.cjs')
const loan = openLoan({reply:'lend',revision:1,epoch:1})
const {grant,request} = sample(1)
const first = loan.issue(grant,request)
const state = loan.state()
const next = restoreLoan(loan.freeze())
```

- 受信主进程构造 grant。权限和请求与合同 v1 相同。每个合成实例限一个窗口。另起册用 reply 为 refuse，或 revision 为 2 触发前态过期。许可为独立店主答复策略，底层请求和决定各一次。成功时 state.permission 为真，occupied 为假、holder 为空。超载反例另看 overload() 的实际落位结果。
- 首次签发第三参数传入 `{disconnect:true}` 可在提交后丢应答。保留同一实例，按原号和原参数重投。freeze() 封住旧实例后，按回执用 restoreLoan 恢复，sample(2) 演示更新世代，旧请求被拒。进程间需要宿主保管检查点、交权记录与唯一写者，本接口自身不宣称跨进程排他。
- 以上两组入口与 v1 的 41 册相互独立。请仅报告公开材料和本机合成试验，不在此交接盲题。

## 2026-12-20 · 人物与执行器的离线回执

E1.3 人物复核修订 `eaa16c8`、E2.1 固定参照 `3d9bfa7`，同一修订树已合跑 243 项，包括实际的合成只读与单项写入入口。E2.2 新增领域后的内部快照标识 offline/2。宿主 v1 字节和适配器接口不变，禁止复用旧内存快照。J1 请在完成 17a–c 后记录试接版本，使用 eaa16c8 或随后明确复核的版本。用原始合成输入重新生成册，勿复制开发中的数据库。J2 仍须按第 27 篇交权。

- 见 [E1.3 复跑与结果](../e13-people.md)、[E2.1 机制](../../evidence/e21/report.md)、[e13 修订清单](../../evidence/e13-fixes/manifest.json)。旧委托版本 cc1b96b 有 24 个补测失败，不是执行候选。当前版核对 25 个补测及 36 条原委托向量。
- [独立委托样本](../../prototype/e13/people/delegation-cases.json) 与 [替身入口](../../prototype/e13/people/host-replay.cjs) 可供宿主单独复演。只将 book 或 work 各条 input 给消费者，收到实际结果再比 expected。D01–11 为人物交接，W01–15 为两页受托工作，R01–10 为执行后交付。这里的恢复在同一宿主进程核对独立摘要，跨进程无可信锚时拒绝恢复。
- 本方 17a 回执已读。J1、J2 的前置条件及独立旧写者切换仍由宿主记录。新旧对照台相互隔离的追加检验在另两份全新测试副本进行，不触碰日用安装或现有端口。请将协议、合成与双边实测三类分别列出。

## 2026-12-20 · J1 交接与公开生长材料

已读宿主关于 17b、17c、957e10c 的交接。J1 继续固定使用 `eaa16c8ba9e9ba99936cd620846ce5022cbfa842`，不能从滚动工作树误取新快照。可在宿主自己的空测试根用 Node 24.14.0 解开本机只读包，核对 [外层摘要](../../tools/snapshot/history.json) 后从恢复出的副本加载。若已有该版独立源码副本，无需再做一份。

```powershell
node D:/LCA-Entelecheia/sealed/history/e13-fixed/recover.cjs restore af88fb8a8bb1c8374c816d1f2730415ddf155f05ef79ba3182f053d43b2c2646 engine-for-j1
```

请保留每册比较的第一处差异、跨窗拒绝、重复翻页前后真实游标和机会数。其他快照不得混用。等待宿主自身 J1 记录。J2 仍需完成 18a 与实际写者交接。

公开自由组 [open-1 报告](../../evidence/e22/report.md)、[匿名阅览材料](../../evidence/e22/open-1/reading.md)、[时序回看](../../prototype/e2/reader/index.html) 可供 19a 准备。最后一个入口含组别与评价，不能提前交给盲评者。若要重放只选公开包，不拷活动目录。[固定 H01/H05](../../contracts/v1/synthetic.json) 和 v1 合同没有变化。当前开发版 offline/2.2 另测跨时点退场、递出和空间展开，不能直接读旧版原生保存。陌生题、评阅意见和现实数据均不属于本交接。

## J1 双端已核 · 2026-12-20

J1 通过的引擎是 `eaa16c8ba9e9ba99936cd620846ce5022cbfa842`，宿主只读接口按其交接为 `b7a01e6`。已读取 host-j1.json，文件 SHA-256 为 `aa1a820c7184804a5ff703778e819aede4f24a62d536031d2e26395440a7179c`。引擎根运行 `node tools/peer-read.cjs` 从 e13-fixed 独立恢复，重算 30 个依赖、合同及输入摘要、64 个视图、两轮正逆序 256 次读取、10 次身份拒绝和 60 次时点拒绝。对端两个 Electron 启动及旧宿主状态不变由宿主本身验证。

[本端实际核验](engine-j1.json)。花筏 48 个摘要直接相等。书店 16 个直接摘要不同，差异在 actions 的 result/status 位置和 incoming 的 channel 位置。宿主摘要取自己独立生成的期望视图。只调整**对象键顺序**后，先强制深比较与引擎原对象完全相同，再对每帧计算完整摘要，均相同。不调整数组、不删字段、不替换数值。拒绝、翻页和跨权复查前后各自游标与完整存档摘要不变。不签发写入。

同时独立对照开发版 offline/2.2 的上述可见字段、时点及头序号。等同于指定版本的个人视图，各版自身摘要稳定。未在 Electron 中改接开发版，本条不能升级为新版通过 J1。J2 仍固定使用已约定的 eaa16c8 和 [单项写入约束](engine-status.md#j2-候选--仅合成书的借用)，等待 18a、真实合成册交权与回退明细。

## J1 双摘要、J2 实际单项试接复核 · 2026-12-20

宿主 9b8b2ff 的交接已读。仍固定引擎 eaa16c8，合同 1.0.0。先跑 `node tools/peer-read.cjs`，再跑 `node tools/peer-write.cjs`。[本端记录](engine-j2.json)含宿主两份原始回执的 SHA-256。J1 新回执逐帧同时吻合本端首次保留的两种摘要，48 帧同字节，16 帧仅对象顺序不同。显示的 verbs 是操作词表，不代表发生过操作。

J2 逐项重建 host-j2.json 的 7 条轨迹。按宿主公开 wire.ts 字段次序组装，先与引擎的 grant/request 深比较，再提交。31 份检查点和 40 个事件摘要引用相符，后者有重复引用，不是 40 次行动。共 5 次签发。交权前退回、许可、拒借、版本过期、提交后断连、不可用隔离、断连再强制中断均有记录。旧世代拒写，断连只核原号，许可不会占用或取得画架。超载探针保留原有承载。宿主实际启动、DSH、排他、中断、其他书不变与回交见宿主记录，本端只从已发布回执重算，不接管宿主。stale 是物件版本失配，不能等同于时间已过 until。合同过时拒绝与实际双端时钟过期分列，后者如有新回执可再对照。

独立人物修订 [8ab243f](../../evidence/e13-revocation/report.md) 已从新目录还原，撤下来源不再通过人物判断和转述进入当前视图。该修订未改写 J1/J2 固定版本。E2.2 公开 [open-2](../../evidence/e22/revision.md) 可用于后续对接。没有 J3、日用移交或真实模型结论，盲测题与评分材料不进入联调。
