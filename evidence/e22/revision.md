# 第二次公开回归，检查修订有没有改变已知结果

结论限原登记的 252 局。问的是修复边缘错误有没有改变公开样本的所有中间过程。[初次结果](report.md)、自由组分母、预指定删因和补充删因均保留。重复跑相同的书没有产生更多独立样本。

1. 原公开版 offline/2 使用 [open-1](open-1/lock.json) 的冻结依据。补充反例后先处理 [地点、身份与受限决策](checks/constraints-before.txt) 等问题，再处理 [多时点、多介质和交接](checks/interval.md)。修订涉及执行器、基础力学、共同活动、展开、类型约束、自然过程六个文件。
2. 以 d8cf5b2 的 offline/2.2 创建 [open-2 清单](open-2/lock.json)，封存提交 a89e976，清单摘要 `a385da11b51c2595d6ae1b4a351d2c3dc42efd6d381e8e6b5c2749b6d1dba388`。先核对两次的全部初态、顺序、种子、策略、评分、预算和网络设定。再执行原样本一次。未增删试题或改判据。版本 4197c37 保留第二轮原始结果。[运行](checks/run-open2.txt) 和 [复演](checks/verify-open2.txt) 的结果摘要均为 `f2b6384b6cfaa5d2bb3f6ca2bcadd1ced98156efe09c1fc5b2db3a903510a8e9`。
3. [逐对象对比](checks/compare22.json)。对每个事件只允许规则号 offline/2.2 与 offline/2 不同。按实际字节核对每次多出 2 字节 × 事件数。根据全部内容重算寻址摘要，双射匹配轨迹和评审引用。核对 363 条不同轨迹的全部 3,221 笔事件、81 份评审、1,809 次执行的名称顺序和计数，合计增加 30,144 字节，其他无差异。只读投影、[匿名阅读原稿](open-2/reading.md) 和所有结论不变。[独立 525 次因果复核](checks/sweep2.json)。
4. 封入只读包 `sealed/history/e22-open-2`。实测 [第二轮全新空目录恢复](checks/cold2.json) 由包内 Windows x64 Node v24.14.0 执行。阻断网络模块，无继承用户配置，无须 Git，执行器和评分源在跑前跑后相同。包内不带原始压缩证据，依靠冻结规则和登记再次得到完整压缩字节 `6c2972e0934299a28e370833ec5ab7f76749d6a790ca909628662a9144adb303`。这次发生在陌生题封版之前。

```powershell
node tools/run22.cjs open-2 --verify
node tools/compare22.cjs
node tools/postaudit/verify-open.cjs --dir evidence/e22/open-2
node tools/snapshot/cold-open.cjs e22-open-2 aba957b0698dee6fd4d0d52a112ce817fbef669d16cd14838046cd439e57c24a open-2 my-new-root
```

再次恢复请换一个未用目标名。[个人时间线与场地查看器](../../prototype/e2/reader/index.html) 继续固定指向 open-1。封包及 Git 都不含真实模型或个人生活内容。两版均未证明竞争组的预指定删因有后效。独立性、文学感受、未见组合和长时运行的结论不能由同题回归取得。
