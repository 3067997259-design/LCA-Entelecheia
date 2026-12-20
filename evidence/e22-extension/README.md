# 第 29 篇 · 公开离线证据索引

本目录只存公开开发材料。原始设想和验收条件在[第 29 篇](../../docs/29-before-blind-trial.md)。原合同、open-2、首代 e23-1 保持原样。第二代的发布状态只认[发行记录](../e23-2/release.json)。下列提交为本地 Git 的历史位置。开跑时尚未知晓正式题目。公开材料包含对照及其结果，准备出题时可只看[首封空白表](../../prototype/e2/before/trial/first-letter.md)。

## 每批核什么

| 批次和版本 | 能复核的事实 | 最早记录、修正与原件 |
| --- | --- | --- |
| A · d395cbb | 原文逐项定位。22 项无据写入、错引与遗漏注入全部查出。每段非空主张有去处 | [旧结构接受的九种变更](A/legacy/coarse.json) · [首次语义失败和说明](A/v1/README.md) · [逐项表](A/v1/field-sources.jsonl) · [限定语复核](A/review/index.json) |
| B · 登记 7b7f049，结果 264d109 | 复现 18 组原始读数。六组、15 套取值、三种子，含自由删因和固定申请。234 局与 234 局复演一致。267 对另行读取 | [第一次复现](B/legacy/observed.txt) · [成对工具开发记录](B/calibration/README.md) · [逐层对照](B/report.md) · [所有受影响与未受影响项](B/v1/sensitivity.json) |
| C · 7ef68cf，8a88fa7 至 1197615 | 内核直输与受控中文同入口独立给料。30 项直输完成。111 项中文登记中 102 项有可核对的独立参照、3 项没有参照、6 项待定 | [原登记与边界](C/v1/README.md) · [原程序档](C/v1/trace.jsonl.gz) · [更新后的逐项核对](C/review-3/report.md) · [原文与转录](C/v3/transcriptions.jsonl.gz) · [缺口](C/v3/gaps.json) |
| D · 27fcb53，8aed5e6 | 原选择器保留。自主组在原机会内产生中间目标，另有忽略、拒绝及放弃。36 槽含 3 槽技术故障 | [首败与完整轨迹](D/1/report.md) · [33 槽补测](D/review/report.md) · [所有原时点重启](D/review/all-cuts-before.json) |
| E · 93c09c7，8aed5e6 | 75 槽含 3 槽技术故障。33 个联合自由与反例槽中 6 个保留退场后影响。固定申请、故障与自由组分开 | [一条逐笔自由轨迹](../../prototype/e2/before/life/e.md) · [全分母](E/1/report.md) · [120 槽补测与两路必要性](E/review/report.md) |
| F · 开发至 dfcabc1 | 两次交题、三次锁定。同种子未见问题回流。超限、缺口、未知和未发保留。没有人工签认 | [01 至 05](F/README.md) · [06](F/06/report.md) · [07](F/07/report.md) · [08](F/08/report.md) · [跨轮修复](F/lineage/report.md) |

每个种子、观察时点、对照和复演有自己的分母。不同批次复用原材料，不能把这些数字相加当作独立故事数量，也不把分支比例当成概率。实际运行、公开替身、同源转录、独立算法交叉核查与独立人员的评判分开。

## 哪些失败值得再查

- [语义、授权与局部暂停](A/authority/report.md)。保留 90/140、31/66、3/6 和 55/69 项最早偏差。原来对脱离位置关系的预期有误，现增加有连接的控制，按实际保留实体逐项复核。没有删去原 69 条。
- [同一输入的独立收件](A/authority/replay.md)。逐份检查原回执和原始内容。收件时刻与资源测量不同，不能要求两次回执摘要相等。更新控制器但不改语义后另查[跨版对齐](F/lineage/checked.json)。
- [成对比较](F/pairing/verification.json)。两稿重叠时漏掉的替换、联合改变、删因条件和未决分母按[预登记](F/pairing/registration.json)修正，保留[初次](F/pairing/before.json)和[复核](F/pairing/after.json)。重叠样本的真实占用差异由漏配时的 0/6 改为 6/12，不能推广成发生概率。最坏组合数的[体积估算](F/pairing/load-summary.json)与真实满槽运行分别记账。
- [归因复核](F/effect/result.md)。有方向的单条流、同刻合量、累计净量分别核查，63 条反向和 54 条受控切片单列。1,578 条保留的是重复观察在内的候选记录。不能凭候选数证明新颖或自主性。
- [公开材料清单](F/disclosures/results.md)。漏标修复后 189 种程序特征、118 种结构、85 种连通分量。只用于排除，不用它生成机会或引导选择。
- [历史版本恢复](historical/recovered.json)。首次[缺少 E 的共享校准依赖](historical/attempt-1.json)后只补公开恢复清单。A 到 E 均由原 Git 对象在新目录重建。另存[兼容核验](historical/compatibility.json)。

## 复查方式

使用 Windows x64、Node.js v24.14.0。在项目根执行下列命令，最后一个标记须是新目录名。第三行用本地可用的 Python 解释器绝对路径。历史套件需要本机回环权限，使用自己的临时端口和合成根。所有工作进程不接入模型或外部服务。

```powershell
node tools/regress29.cjs original original-local
node tools/regress29.cjs added added-local
node tools/regress29.cjs legacy history-local <本地Python路径>
node tools/regress29.cjs extension extension-local
node tools/recover-batches29.cjs local-recovery
```

原始命令、运行时、退出码、耗时与标准输出摘要分别在各次 receipt.json。B 的 234 份历史启动在恢复走查中单独执行，日常扩展检查主要重建已存轨迹。若只需验证交付版，可用发行包自行携带的运行时和公开练习，不需要历史 Git 与 Python。

- 初次全量[旧套件](regression/original-a/receipt.json)、[新增](regression/added-a/receipt.json)、[历史核验](regression/history-a/receipt.json)、[扩展核验](regression/extension-a/receipt.json)。
- 新增原始的[中止](regression/extension-b/receipt.json)、[修正后](regression/extension-c/receipt.json)和[跨轮修正前的单测](regression/added-b/receipt.json)。
- 本次发布依据采用[原有 381 项](regression/original-b/receipt.json)、[新增 190 项](regression/added-c/receipt.json)、[23 步历史复验](regression/history-b/receipt.json)和[25 步扩展复验](regression/extension-d/receipt.json)。不把演练的子测试重复加总。旧套件的 [SQLite 实验性提示](regression/original-b/original-stderr.txt)保留。
