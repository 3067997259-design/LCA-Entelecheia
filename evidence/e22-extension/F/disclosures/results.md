# 公开材料复核结果

b3893a5 记录[原始读数与要求](plan.md)。逐一检查精确程序、整体结构和连通部分，新登记由 168、113、83 项扩大到 189、118、85 项。保留全部原登记。这里的精确指去掉无关显示差异后的特征匹配，不鉴定作者意图。筛查只交给运行后的核验端。

[33 项复查](after.json)三栏遗漏都为零。[相关 12 项测试](tests.txt)全过。可从项目根运行下列命令，程序不收私人输入。

```powershell
node tools/known29.cjs
node prototype/e2/before/public/derivative-check.cjs
node --test --test-isolation=none prototype/e2/before/public/known.test.cjs prototype/e2/before/public/derivatives.test.cjs prototype/e2/before/public/review.test.cjs
```
