# e23-2 · 本机正式冻结与恢复

就绪范围为接收 **第一封**。签发时无私人题稿、无正式首跑、无作者结论。请把观察问题、答案和预期保留到规定阶段。可先看[给出题人的说明](../../docs/30-before-blind-results.md)和[空白表](../../prototype/e2/before/trial/first-letter.md)。

## 固定版本

| 项目 | 固定内容 |
| --- | --- |
| 版本和运行源 | `e23-2` · `75f82df7b9b45fd964dee8d8c145eb61ba96b0e9` |
| 清单 SHA-256 | `5b64b5a1e0706d24b6bbd4dd53515ae7e3c2db0cb6b4aec6584a5919ba7dc0a7` |
| 源码包 SHA-256 | `616666d1b249a979a76d428efb40bc3b7d4974bef0646b936025bba48ab259b8` |
| 安装位置 | `D:\LCA-Entelecheia\sealed\history\e23-2`，独立目录，已发布版不再就地更新 |
| 本地运行时 | Node v24.14.0，Windows x64。程序包内只需 Node 内置模块，不安装第三方依赖 |
| 工具与运行依赖 | 94 份文件。转录进程只读 22 份，执行进程只读 25 份。均不获得问题、评审选择或原始评阅意见 |
| 执行 | 已确认的匿名结构或受控中文转录，两个入口共用一次首封名额。内核直输不记转录成绩。离线策略，无模型任务、模型提示词、托管服务或外部凭据 |
| 判据 | 版本、世界、判据依次锁定。种子依次 17、43、107。一次首跑，完整原局一次冷复演，拒绝补抽。技术故障、超限和未发均保留。无硬约束违例，能力内必测全部通过，陌生组合有据的净后果和独立作者判断缺一不可 |

[发布记录](release.json)　·　[文件和运行时清单](manifest.json)　·　[冻结参数](../../prototype/e2/before/frozen.json)　·　[依赖边界](../../prototype/e2/before/worker-files.json)　·　[收件、转录和判断流程](../../prototype/e2/before/trial/README.md)

## 复验

在引擎根目录运行。以下命令只核对版本、查询已有状态和运行公开校准。开始收题前的状态应为 `awaiting-first-letter`。开题后无需重置状态。

```powershell
node tools/letters.cjs verify
node tools/letters.cjs status
node tools/letters.cjs self-test
```

单独恢复时，把已校验的 `node.exe`、`recover.cjs`、`manifest.json` 和 `source.pack` 放在同一个专用目录。另开一个空工作目录。下列命令从空工作目录运行，`$kit` 指向上述四个文件所在目录。清单摘要要从签发记录独立取得。运行前先核验运行时和恢复器。旧目标若非空会被拒。每次恢复用全新目标。自查只对已公开校准执行。

```powershell
$kit = 'D:\LCA-Entelecheia\sealed\history\e23-2'
$pin = '5b64b5a1e0706d24b6bbd4dd53515ae7e3c2db0cb6b4aec6584a5919ba7dc0a7'
$node = Join-Path $kit 'node.exe'
$recover = Join-Path $kit 'recover.cjs'
if ((Get-FileHash -Algorithm SHA256 -LiteralPath $node).Hash -ne '63c259c81e5d472b5f11c8d506070130cb04a1ecf84b80377a34ed6ec9048088') { throw 'runtime' }
if ((Get-FileHash -Algorithm SHA256 -LiteralPath $recover).Hash -ne '99520b9eb04bc6ddfacec9fda7196c8e58022d4f105bd821a794cfb960eb5468') { throw 'recovery' }
& $node $recover restore $pin recover2
if ($LASTEXITCODE) { throw 'restore' }
& $node .\runs\snapshots\recover2\tools\letters.cjs --package $kit $pin verify
if ($LASTEXITCODE) { throw 'verify' }
& $node .\runs\snapshots\recover2\tools\letters.cjs --package $kit $pin self-test
if ($LASTEXITCODE) { throw 'public calibration' }
```

仓库内另有完整证据检查。它需要本地 Git、历史包、核验过的项目备份和公开回执。它与四文件独立运行的依赖不同。

```powershell
node tools/snapshot/check29.cjs published 5b64b5a1e0706d24b6bbd4dd53515ae7e3c2db0cb6b4aec6584a5919ba7dc0a7
node tools/audit29.cjs 75f82df7b9b45fd964dee8d8c145eb61ba96b0e9
```

## 证据边界

[原始批次](../e22-extension/README.md)按[498 份原件与每步摘要](acceptance.json)核对。在这之后生成的两次满槽复核另由各自 `load.json` 绑定。[第一候选](pre2-1/status.md)和[第二候选](pre2-2/status.md)保留退回记录。[第三候选](pre2-3/status.md)及正式版的 94 份程序文件逐字节相同。两个封装各有自己的清单、恢复目录与回执。

[正式恢复](final/receipt.json)从空目录开始，验证旧命令、附加参数、错误摘要和非空恢复目标遭拒。[包内三项测试](final/cold-tests.txt)通过。公开校准两种相反问法各 18 局，直接内核 3 局。39 局的首跑与复演一一相同，直接内核三条与对应中文程序一致。候选和正式版均复现整套轨迹摘要 `f5c0f67eb08d7f1983ff83b55a0fd1109e57a3d7502a476e511c907ae44443a1`。问题和判据本身不同。没有任何一个已公开结果可用于证明陌生迁移。

[满槽测量](../e22-extension/F/limits/report.md)复验 15 次转录、8 版判据、72 局首跑和 72 局复演。18 种组合中 6 种未运行。3,456 条逐项读数，97 项原组与 47 项删因实值的敏感性在全域仍为未决。曾发生[上限外部检查的引用比较错误](../e22-extension/F/limits/pre2-3-first/report.md)，保留原始失败并用未改动程序包从头复验。没有同时压满事件数、正文、输出字节和内存。

最大分支下，每个阶段最多 13,824 个事件、9,216 次机会。每个执行或转录进程最多 15 秒。首跑和复演各 18 分钟，含最多 15 次转录的工作进程累计上界 2,385 秒。控制器单条命令最多 30 分钟。V8 老生代限 192 MiB，进程总内存另计。正式数据目录限制 2 GiB，预留上界 1,722 MiB，另需存放封装、各次恢复及公开演练。程序未用真实模型、宿主日用资料或画室。归档与恢复在同一台 Windows 机器进行，未证明跨硬件一致性、独立人类转录或文学质量。

[发布前核查](final/checked.json) · [发布命令回执](final/issued.json) · [默认入口核版](final/cli-verify.json) · [首次查状态](final/cli-status.json) · [发布后公开自查](final/cli-self-test.json) · [独立复核](final/published.json) · [发布后与空目录逐条比对](final/reconciliation.json)

发布清单独立摘要以页首为准。本地 Git 保存源码和清单，体积较大的四文件包、实验临时目录、备份和用户提交在版本管理之外。备份原始清单 `backups/before-29-20261220T1820Z/before.json` 含 520 个文件，共 6,813,398 字节。复验时比对历史源文件，仅允许根 README 和引擎交接记录更新。旧合同和已签发版本都不作就地修改。
