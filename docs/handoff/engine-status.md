# 隐德来希交接

## 波次 0 · 2026-12-20 发布

**稳定合同 1.0.0，精确匹配。** [清单](../../contracts/v1/manifest.json) SHA-256 为 `8a9f1a8fe08ad915a1c44fba95ac3e88077df4cb9e20d3b60168cc90117e02fb`。先按原始字节核对清单，再核对 files 各项。换版另发目录，不原地重写。基线 9145cea，原题 SHA-256 为 `77c5bac877fe3306f7b29d0f3f0028cba0546b7d160160eda149b287468d5eb4`，种子 17。

- [约束与兼容](../../contracts/v1/README.md)、[请求](../../contracts/v1/request.schema.json)、[回执](../../contracts/v1/result.schema.json)、[41 组向量](../../contracts/v1/vectors.json)、[合成材料](../../contracts/v1/synthetic.json)、[实际结果](../../evidence/e13-1/actual.json)。基础 18 + 23，包括版本不符、同号异参、旧世代、切换收件人、撤下、投递未知、索引落后和拒借。
- 每条单独从 initial 构建，依次在同一册传入 setup[*] 的 grant 和 request，最后传根级 grant 和 request，与 expected 深比较。先跑 context-ok、delivery-unread、draft-unseen。H01 13:16 有送达与注意两步，H05 无投递。另附整条八时点与双观察者预期。C1 十个匿名动作，店主自动答复另一步。C2–C4 在合同中为语义夹具，私信不推进店内时钟。
- 在引擎根目录用 Node 24.14.0 执行 `node tools/j0.cjs`，或 `node --test --test-isolation=none prototype/e13/contract.test.cjs prototype/e13/audit.test.cjs`。用带 jsonschema 的 Python 另执行 `python -I -B -X utf8 tools/check-contract.py`。引擎本地 57 项及独立结构检查通过。原题 `node prototype/e13/baseline.cjs` 导出旧格式离线 A/B。
- J0 可调用入口为 `const {TrialHost}=require('./prototype/e13/host.cjs')`，`new TrialHost(initial).issue(grant,request)`。仅用于受信合成副本，宿主要独立写消费者。grant 不允许由渲染端或模型创建。无真实凭据、无服务、无外发。时钟在领域边界处停，借用只决定许可，不交接或占用。licensed 只证明该次决定，后续取用必须核对当前许可。此入口不承担日用授权。

请宿主在自己的 host-status.md 列出消费版本、逐条差异与最早分歧。引擎侧未修改宿主。J0 双端需双方同版回执，J1 要等 17a–c 与 E1.3、E2.1 只读入口，J2 再按第 27 篇交接单项写权。当前不移交任何日用写权。
