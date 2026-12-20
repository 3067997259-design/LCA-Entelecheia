# 离线归档、校验与空目录恢复

归档只从指定的本地 Git 提交取源码。不会把工作区的未提交修改、未跟踪文件、Git 配置、环境变量、用户名、运行中的进程或模型会话放进包。每个包在 `sealed/history/<name>/`，恢复和复跑输出在 `runs/snapshots/`，二者均已忽略。归档不是新的 Git 仓库。

## 复核历史

从项目根目录用 Node.js 24 运行。校验和恢复不需要 Git，不下载依赖，也不会启动旧台。

```powershell
node --test --test-isolation=none tools/snapshot/snapshot.test.cjs
node tools/snapshot/history.cjs --verify
```

[历史外部摘要](history.json)保存完整提交号、封装命令和每份包的 SHA-256。[空目录复跑回执](verified.json)记录每个命令、工作目录、退出码、输出摘要及各阶段原始验收摘要。原始标准输出、错误流及恢复树留在回执中标明的本机目录。七份历史包均未附 Node，实测 v24.14.0，Windows x64。

| 历史标签 | 固定提交 | 文件数 | 恢复后核验 |
| --- | --- | ---: | --- |
| e13-1 | d637eea | 92 | J0 的 41 项与归档实际数据一致，原题 A/B 各 18 次，用时单列。合同与反例 57 项通过 |
| e13-2 | 13e36aa | 106 | 人物提案、表达与投递的原版 capture-2 通过 |
| e13-3 | 5bdff4b | 120 | 四组消融 capture-3 通过 |
| e13-4 | 69eb688 | 147 | 重逢、降精度、恢复与中断的 capture-4 通过 |
| e13-5 | cc1b96b | 177 | **开发快照**。原 36 个样本可复现。非布尔已读、跨实例投递、回执引用、旧实例及归还后位置等问题仍在该版本中，不能用它宣布 E1.3-5 通过 |
| e21 | 3d9bfa7 | 217 | capture21 的 32 条基础轨迹、146 个事件、6 模式、133 个图书馆比较和 10 组只读视角核验通过 |
| e13-fixed | eaa16c8 | 246 | 修订版 capture-fixes 通过。原 25 个输入中 24 个失败，修订后剩 0 个，原 2–5 批对照结果一致 |

七份包逐个检查外层摘要、成员完整性和只读属性，在新空目录内恢复，再读原阶段证据的逐文件摘要。还原目录没有 .git，子进程的 PATH 仅保留当前 Node 所在目录，禁止向父级查找 Git。复跑后重新校验完整源码树和归档。旧计量值原件逐字节保护，运行时间按原试验口径不参与相等判定。未进行真实模型、外部宿主、画室或长期运行验证。

只复核修订版时可运行 `node tools/snapshot/history.cjs --verify e13-fixed`。该包包含 eaa16c8 当时的完整提交。复跑使用 `node prototype/e13/people/capture-fixes.cjs --verify`，读取已归档的历史证据并实际执行连续性测试、修订探针和各批重新对照。无需在恢复目录中使用 Git 或执行 `--record`。该次复跑没有执行本批以外的后续阶段。

只恢复一份可以使用历史记录中的全长摘要。目标名必须是新的标签或已有空目录的名字。

```powershell
$pin = '77f5288446038a358f000acd131660f37adb5678557689c52aca6a8be581ea82'
node tools/snapshot/release.cjs verify e21 $pin
node tools/snapshot/release.cjs restore e21 $pin check-e21
Push-Location -LiteralPath 'runs/snapshots/check-e21'
try { node tools/capture21.cjs --verify } finally { Pop-Location }
```

若在全新的项目副本中从这七个提交首次重建，可运行 `node tools/snapshot/history.cjs --seal`。必须另用既有外部摘要核对重建结果。当前工作区七个标签已占用，重复封装会拒绝。换版请用新标签，保留旧包。

## 新版本的调用约定

工具使用 Git for Windows 2.53.0 和 Node 24 验证。只接受 7 至 40 位小写十六进制提交号，解析为固定完整提交及树。禁止替换对象、按需下载、远程协议和依赖安装。源码按 Git blob 原字节保存，防止换行转换或工作区状态影响结果。

```text
node tools/snapshot/release.cjs seal <name> <commit> [--allow <repo-path.json>] [--with-node]
node tools/snapshot/release.cjs verify <name> <manifestSha256>
node tools/snapshot/release.cjs restore <name> <manifestSha256> <target>
```

- `name` 与 `target` 各为 1 至 63 位小写英文、数字、点、下划线或短横线，首位是字母或数字。拒绝路径和 Windows 设备名。包和成员仅独占新建，最后落外层清单。写入中断或失败后保留现场，重试改用新标签。
- 省略 `--allow` 时检查并读取完整提交。设置时只读取同一提交里的清单及明确列出的精确文件，清单本身自动加入。清单是无 BOM 的 UTF-8 JSON，只允许 `version` 和 `files`，路径按仓库根使用正斜杠，不接收目录、通配符、重复或歧义名称。封装者负责列全执行器、离线策略、规则、依赖、题面转换、种子、预算、评分和验证入口。恢复后必须跑对应的完整性检查，不能把“成员齐全”当成“依赖齐全”。
- 限普通 UTF-8 源码、规则、文本和合成证据。排除私有目录、凭据文件、二进制数据、数据库、符号链接、子模块、目录穿越及若干常见密钥形状。路径和内容筛查不能代替对提交的人工审阅。最多 12,000 个文件，单文件 32 MiB，源码总长 256 MiB，外层清单 6 MiB。
- `--with-node` 仅允许 E2.2、E2.3 的本地归档，标签可用 `e22`、`e23`、`e2.2`、`e2.3` 及带点或短横线的版本后缀。只附带当前 Windows Node 24 的 `node.exe`，不复制其目录、环境和用户配置。执行文件留在已忽略的归档目录。本文档所列七份历史包未附运行时，本批测试覆盖阶段限制，未为未来版本生成任何包。

清单写法示意，仅用于说明精确选取的语法。

```json
{
  "version": "snapshot-allow/1",
  "files": ["README.md", "examples/hanaikada-cases.json"]
}
```

## 包的构成与独立验证

`source.pack` 按清单顺序直接拼接原始字节。清单记录完整提交、树、路径、模式、各段字节数和 SHA-256，并绑定整个源码包、独立恢复器和可选运行时。归档文件设置只读，恢复出的副本是独立普通文件。独占创建、只读属性和摘要检查能发现意外变更。有权限的人仍可能改变本地文件。这里没有数字签名、系统级不可变存储或第三方时间证明。

将封装命令输出中的 `manifestSha256`、`recoverSha256` 及可选的 `node.file.sha256` 放在受信任的独立记录中。恢复前用受信任的校验工具核对外层摘要，不能从待验包自报的值取得信任。下例演示如何用历史 E21 包自带的恢复器，不依赖源码仓库来解包。若有附带运行时，执行前再用同样方法先核对二进制的外部摘要，之后用包内 node.exe 替换命令中的 node。独立恢复器把输出放在当前目录下的 `runs/snapshots/<target>/`。

```powershell
$pkg = 'sealed/history/e21'
$manifest = '77f5288446038a358f000acd131660f37adb5678557689c52aca6a8be581ea82'
$helper = '99520b9eb04bc6ddfacec9fda7196c8e58022d4f105bd821a794cfb960eb5468'
if ((Get-FileHash -LiteralPath "$pkg/manifest.json" -Algorithm SHA256).Hash -ne $manifest) { throw '清单摘要不符' }
if ((Get-FileHash -LiteralPath "$pkg/recover.cjs" -Algorithm SHA256).Hash -ne $helper) { throw '恢复器摘要不符' }
node "$pkg/recover.cjs" restore $manifest independent-e21
```

## 失败与修复

1. 第一次运行 `history.cjs --seal` 在 `git check-ignore` 处拒绝。全局 `GIT_LITERAL_PATHSPECS` 选项与该命令不兼容，六次均未写包。保留 `runs/snapshots/history-20261220135621623/`。去掉不兼容选项，继续限制输出标签和固定路径，仍强制忽略检查与未跟踪检查。
2. 第二次产生六个只读包。E1.3-4 的原 capture 命令返回成功，随后完整目录检查发现额外目录并判失败。原版 C5 SQLite 中断试验留下两个空父目录。首次失败及原目录保留在 `runs/snapshots/history-20261220135641327/` 及对应的恢复树。修复后只允许该批次生成的 `runs/people/` 两个目录，逐层核对没有其他成员、链接或数据库，移至本轮回执目录保存，仍按原标准复验全树。未修改任何发布包。
3. 另开六个空目录再次执行 `history.cjs --verify`，全部通过。见 `runs/snapshots/history-20261220135803295/`。同名重复封装实测返回 `RELEASE REFUSED name-taken`，原摘要复查一致。[独立反例](checks.txt)还覆盖目录重用、错摘要、添加成员、篡改内容或恢复器、重新计算外层摘要后伪造单个成员、清单夹带及路径冲突。

4. 修订版单独使用 `node tools/snapshot/history.cjs --seal e13-fixed`，首轮见 `runs/snapshots/history-20261220140212616/`。第一次七包合跑时，E1.3-4 和修订版均完成自己的 SQLite 中断检查，但试图向同一处转存空目录。防覆盖断言拒绝第二次转存，整轮标记未通过，见 `runs/snapshots/history-20261220140246812/`。现按标签分开转存，保留原空目录检查和防覆盖断言。六个旧包保持原始摘要。
5. 修复后在七个新空目录重跑，全部通过，见 `runs/snapshots/history-20261220140405646/`。两个检查点测试分别留下仅含空 people 目录的 `e13-4-checkpoint-output/` 和 `e13-fixed-checkpoint-output/`。七份恢复树在运行后均再次逐文件核对，未变更。修订版原证据清单另核对了 63 个文件。
