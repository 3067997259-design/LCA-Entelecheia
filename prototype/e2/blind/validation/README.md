# 事实账严核 · offline/2.2

入口为 `require('./validation/facts.cjs').certify(trace)`。输入是整册 `{book, events, now, next, views, tasks}`。把每名人物授权视图都放进 `views`，把执行器公开的完整任务表放进 `tasks`。缺项、发现矛盾或超出可核验的语义会抛错。成功返回小型 JSON 统计。出现过未决或未知量时仍需分别查看对应原账。核对通过本身不能证明某项尝试成功。

检查器读取冻结初态和记录，不接入 World、人物策略、试验驱动、问题、评语、预期答案或外部服务。只共用 [ledger.cjs](../../review/ledger.cjs) 中的基础账本、分组版本、几何、守恒与投递检查。终态比较、资格、时序和改变量由本目录独立核算。

- `vocabulary.cjs` 和 `state.cjs` 核对实体属性、单位、初始关系、容量和位置。重建每项初始时钟、历史读取版本、到期及重新唤醒，按观察键和撤下状态生成最终个人视图。每笔只接受能还原的完整改动集。
- `physical.cjs` 按共同前态、各介质余量及转移限制核对净额。可退场支点、接触空气的依赖和多个介质一起裁决。退场取消涉及该介质的流、它自己的延时工作及直接依赖，保留其他物件仍然有效的工作。
- `choices.cjs` 重新计算可达距离、公告和现场资料、候选、得分、占位与竞争。裁决后再核交接双方的位置。还核对授权展开或物理触发的版本、所选材料及身份。固定意向只核准入和实际结果。
- `actions.cjs` 和 `refusal.cjs` 分别核查物权、持有、实际观察、见闻出处、承接、投递、已读与撤下、受阻和未决理由。显式检查表示主动注意，异地公告单独记为 `posted`。
- 外部授权真伪、完整命令是否遗漏、人工定级与叙事质量不能由单份事实账证明。另按冻结程序从原始命令做整册冷重放，完整结果仍须单独核对。这里只提供公开机制反例，不含陌生题、判分答案或迁移结论。

## 公开回归与证据

在仓库根运行

```powershell
node --test --test-isolation=none prototype/e2/blind/validation/*.test.cjs
node prototype/e2/blind/validation/evidence/risk-open.cjs --strict
node prototype/e2/blind/validation/evidence/risk-dynamics.cjs
node prototype/e2/blind/validation/evidence/risk-mixed.cjs
node prototype/e2/blind/validation/evidence/risk-medium.cjs
node prototype/e2/blind/validation/evidence/risk-exposed.cjs
```

[回归结果](evidence/tests.txt)的前六项覆盖六种重排与恢复条件下共 192 份原有公开账。其余项以同一套公开机制动一两个条件，另对完整记录拷贝刻意删改，要求查出错误。脚本和断言不参与运行期检查。

[evidence](evidence/) 中的 `*-before.json` 是首次实测，`*-after.json` 是修复后复跑。保留了旧版抛错的原始栈和当时的本地证据路径。复现脚本随归档迁入本目录，引用位置相应调整。

| 探针 | 首次结果 | 修复后 |
|---|---|---|
| risk-open | 同义候选多计，重开实例可互认投递，跨地域支承、远方亲见与授权边界有误 | 拒同义重复、跨实例回执和冲突支承，公告独立记录。默认还演示旧版基础核验的局限，[严核结果](evidence/risk-open-strict.json)另列 |
| risk-dynamics | 同一冰源重复结束，移动后递出悬挂，先展开再扣水 | 清理关联流，分别保留持有与有效递出，先结物质再核准入 |
| risk-mixed | 同刻回补后续时钟丢失，过晚补给仍流入已退出介质，残留休眠流 | 以净额核退场，未来和休眠任务一同撤销 |
| risk-medium | 改两条流编号改变分组结果，未分段时访问已删除时钟 | 共享退场的不同介质一起提交，数量各自核算 |
| risk-exposed | 晾干依赖受流编号影响，退出后仍有降温 | 改名和分段结果一致，支点退出时撤销自身时钟 |
