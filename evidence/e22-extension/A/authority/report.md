# A 和 C · 重新核对授权、时点及执行前提

范围是已公开的开发材料及变体。这里的错误数只用于复现和回归，不能估计自由中文的错误率。全程零外部调用。

| 对照 | 最早记录 | 改动和复核 |
| --- | --- | --- |
| 许可与限制，140 项 | [原登记](../../C/permissions/plan.md) · [90 项失败](../../C/permissions/before.json) | 5f3553e 先保护限制，仍有引号内外的混淆。6b87ebf 区分引用与外侧内容。[同一 140 项](../../C/permissions/after.json)失败 0，原 [10 项](../../C/permissions/interventions-after.json)的逐行结果也与修复前最后一次通过的 [10 项](../../C/review/interventions-current.json)相同 |
| 13 项混合引语、32 项时点与问题范围、21 项既有许可 | 738108f 留下[31 项错误](before.json)和[句尾边界检查](suffix-before.txt) | dd25a74 收紧限定语的作用范围。不能采信的内容留在原文和缺口，不带进后续动作。三组[实测](after.json)均无误判，包括既有明示许可和无权授权的对照 |
| 6 次公开替身的实际首封与隔离转录 | [3 次失败](dispatch-before.json) | [重跑 6 次](dispatch-after.json)均按原文处理。首封先做问题筛查，再转录，保留原始位置与接触记录 |
| 未读懂的限定、物理关系与各候选分区 | bb31ca2 的[原登记](../../C/admission/plan.md)及[55/69 项失败](../../C/admission/before.json) | d4fa401 按原句和受影响的连通部分检查，保留独立部分。首次[还有 1 项差异](../../C/admission/intermediate.json)，[复查](../../C/admission/detachment.json)发现原测试把已去掉位置关系的实体也算作需要暂停。现在同时检查确切保留名单、所有位置关系及已登记的缺口，另增保留原位置的正对照。[70 项通过](../../C/admission/after.json)，前 69 项原文摘要顺序均未变更。[相邻复验](../../C/admission/after-tests.txt) |

编译前能辨认的转述、提前问法、未解析的限定与权限冲突均须留痕。不能由此推断能识破任意改写或伪装。独立部分即使可以运行，也不代表被搁置的问题有了答案。合成输入与源程序都在本地，重复核对命令如下。较早的记录对应当时源码，版本字段和时间不作为行为相等的条件。

```powershell
node prototype/e2/before/public/interventions.cjs
node prototype/e2/before/public/permissions.cjs
node prototype/e2/before/public/tone-audit.cjs
node prototype/e2/before/public/dispatch-audit.cjs
node prototype/e2/before/public/admission-audit.cjs
node --test "prototype/e2/before/source/*.test.cjs" "prototype/e2/before/public/*.test.cjs"
```
