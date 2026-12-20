# C · 权限与后效复查后再对齐

本轮使用 3048493 的行为程序和公开清单。登记、所有原文、执行输入和种子沿用既有版本。最先只给进程读权限，写出重算档案时被拒绝。[诊断](capture-first.txt)保留，未产生一条轨迹。随后只加开发目录写权限，重新[生成](captured.json)并在独立证据目录[只读复验](verify.json)。归档见 [C 第三版](../v3/index.json)。

[三版逐项核对](../v3/revision.json)覆盖全部九份有效载荷与索引。每两版之间有八项逐字节相同，包括规范化转录与完整轨迹，均保留原版。`reports.json` 的字段差异如下。

| 范围 | 有变化的记录 | 原因 |
| --- | --- | --- |
| v1 到 v2 | 12 项观察摘要，另 3 项已公开标记 | 复查本人所见和真实消耗，补登记局部执行过的公开材料 |
| v2 到 v3 | 同一批 12 项观察摘要 | [局部贡献、累计净量与固定申请](../../F/effect/result.md)的复核增加见证字段。其余字段不变 |

[独立核对](cross.json)中的 141 项登记保留 135 项完成和 6 项未决。结构直输 30 项。中文组 111 项，102 项与独立结构参照对上，3 项完成但没有参照，6 项未决。33 种不同输入与种子组合，登记合计 2,022 个事件、1,158 次机会，不能当成 141 个独立世界。135 项已执行输入都排除在陌生证明之外。较老归档的逐条状态、身份、容量、首次差异和反事实读数未变。

[15 对比较](paired.json)中的 6 对补充了新见证格式，原组与同种子对照的观察仍相等。所有对均未因单独的兴趣或排序差异产生行为净效果。另查[受限制的首封和局部执行](../../A/authority/report.md)。

```powershell
node --permission --allow-fs-read=. --max-old-space-size=192 prototype/e2/before/public/study-C.cjs --verify evidence/e22-extension/C/v3
node --permission --allow-fs-read=. --max-old-space-size=192 prototype/e2/before/public/cross-check.cjs v3
node --permission --allow-fs-read=. --max-old-space-size=192 prototype/e2/before/public/pair-audit.cjs
node --permission --allow-fs-read=. tools/check-extension29.cjs
```
