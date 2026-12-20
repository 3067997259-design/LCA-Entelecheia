# 首次预封包 · 仅公开演练

源码 2ff1edc，独立恢复所用清单摘要及文件明细在[空目录回执](receipt.json)。四个文件、仅保留系统路径与时区、隔离目录。恢复后的首次与冷复演 39 对逐一相同。未启用正式收题。

该版本不发布。即使字节一致，公开复核仍揭示[分词及否定范围](../../e22-extension/A/review/scope-before.txt)和[干预冲突](../../e22-extension/C/review/interventions-before.json)等问题。后续版本单列，不覆盖这次输出。

```powershell
node tools/snapshot/cold29.cjs e23-pre2.1 a3233c574f891e4b4598a8c748ea075be95791027720140f9a080aef59ec764f pre2-1-recheck
```

命令需要本机保留的同版四文件封存件，末项为不存在的独立目录名。
