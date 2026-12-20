# F · 逐步复核授权、交叉配对和后效

运行源码 3048493。先锁 [129 个文件和 12 个命令](plan.json)。[完整演练](results.json)用时合计约 228.44 秒，12 个命令均返回成功，运行前后文件一致。包含 48 项测试、实际隔离、提前接触、历史可见范围、转录中止、直输、实物与公开反例。已知材料不计陌生。旧失败和修正依据分别见[授权检查](../../A/authority/report.md)、[配对](../pairing/verification.json)、[后效](../effect/result.md)和[排除域](../disclosures/results.md)。

[独立复核](independent-1.json)覆盖 21 组、41 项组内去重程序、123 个槽位。首跑实际启动 118 次，冷复演 113 次。113 个槽位完整核验，合计 1,121 个事件、623 次机会，另有 27 个转录子进程。有度量的工作进程累计 CPU 97.754 秒、经过时间 114.509744 秒，单进程峰值 71,044 KiB，不含其他独立探针。未完成的 10 个位置含缺规律 3、超限 3、中止或未发 4，都在分母。[同一批旧反例对照](comparison-1.json)通过。外部调用零。

本轮只验证公开协议，后续仍需复查跨轮参与者和补充前的执行失败。查阅原始运行时可重复核对以下两条命令。独立核账会读取原始公开演练目录及对应版本。新生成须改用从未使用的轮次编号，已有目录只读。

```powershell
node prototype/e2/before/trial/development/check-round.cjs 07
node prototype/e2/before/trial/development/compare-controls.cjs 07
```
