# 两轮公开转录的原件复核

早先把两次收件摘要直接相等列为预期。1197615 保留[中止记录](regression-failed.json)和[两次](dispatch-after.json)[读数](dispatch-again.json)。与程序返回的六个状态无关，时间戳和资源实测进入了各自摘要。不能删除原来的完整摘要，也不能继续拿它们当作纯文字比较。

[原始记录](reference.json.gz)和[第二轮记录](first-comparison.json.gz)各含 6 组首封、转录占号、转录回执，按 UTF-8 原始内容存储。[独立程序](../../../../tools/check-intake29.cjs)逐份查验原件、工作进程输出、草稿与全部引用。每份原文必须与首次公开登记一致。在核对各自含计时的摘要后，再比较不含计时和资源测量的业务正文，保留转录内容、处理结果、排除范围和其他状态。[两次逐字节相同](dispatch-verified.json)。

```powershell
node --permission --allow-fs-read=. tools/check-intake29.cjs
```
