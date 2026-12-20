# F · 参与者与失败不能随补充重置

[登记](plan.md)与[原始失败](before.json)见 6faa410。11 组公开结构替身、3 组真实离线隔离进程。人员代号均属合成材料，同源程序不能证明真实转录者独立。

- 4 组替身及 1 组实际进程的末轮漏报先前共用的人员或会话，1 组在末轮改用程序后漏报早先辅助。
- 分别令 A、B 或共同编译超限，三组在补充后都漏报首轮出错。另有 1 组向隔离程序提出不在合法域内的选择。原申请被拒，后来有完整稿，原始读数却没有在汇总中指到第一次拒绝。
- 每次比较现在会核验全部旧轮的稿件和占号，分开比对两边历次参与者与会话。保留相撞的轮次、未实际提议的稿次、失败原因及是否有过辅助。转录未完成的首差异在正式判断中有明确轮次、稿别与原因。后续补充产生的有效模拟仍保留，整批不认定完整迁移。没有运行前的预演，不向执行器下发人员资料。

[14 组复跑](after.json)偏差归零。[53 项相邻复验](adjacent.txt)通过。[独立核对](checked.json)要求每次统一后的程序摘要仍相同。六组执行各含 18 个首跑和 18 个复演，分别核对全部轨迹，事件、机会和原失败分母未变。其他八组只检查锁前编译及世界锁。首次[额外核对](first-check.txt)误要求所有第一轮的独立性称呼不变。实际共同稿超限那一组也须在出错当轮标记，现单独要求这项如实变更，另十三组维持原判。

[旧的完整收件比对](../../A/authority/replay.md)仍须通过。更新控制器后，[六次分发](dispatch.json)、[66 项引语等复核](tone.json)、[140 项限制检查](permissions.json)只有程序版本、实测资源与关联摘要发生变化。逐份核验[带原件的回执](first-run.json.gz)，再对比过滤和转录结果。每轮摘要均独立保留。

```powershell
node prototype/e2/before/public/round-scope.cjs
node --permission --allow-fs-read=. tools/check-intake29.cjs chain
node --test --test-isolation=none prototype/e2/before/public/round-scope.test.cjs prototype/e2/before/trial/*.test.cjs
```
