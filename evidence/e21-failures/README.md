# E2.1 公开题的追加变体

本组采用原有 paper 内容包和指定动作。只测已采纳的物理、许可、观察、投递与恢复规则。没有运行自由选择组或真实模型。

## 证据顺序

| 阶段 | 复现程序 | 失败保留 | 修后输出 |
| --- | --- | --- | --- |
| 首批 8 项 | probe.cjs | actual-before.txt、pre-test.txt | probe-verified.txt |
| 再查闭合、位置泄露及双缺位置 | nested.cjs | nested-before.txt、expanded-test.txt | nested-verified.txt |
| 载荷、混合环、跨地点操作及接收量为零 | physical.cjs | physical-before.txt、physical-test.txt | physical-verified.txt |
| 独立回归 | prototype/e2/reference/audit.test.cjs | 前三行的测试日志 | verified.txt、paper-verified.txt |

首批 8 项原先全失败。第二次 8 项已修，新增 4 项失败。第三次共 16 项，仍有 8 项失败。最终这 16 项与相邻的负例、公开题和图书馆共 46 项通过。测试之中另有正对照、重编号、冷恢复和前后库存检查。actual-after.txt 是第一轮中途的 6 项输出，probe.cjs 后来增加对预期加载拒绝 offer 的明确捕获使第 8 项也可运行。after-initial-fixes.txt 记录首次跑完首批 8 项的结果。recheck-1.txt 是开发方并行执行的另一套范围。

## 具体判据

- 一等许可不能替代下层支撑的许可。提议须有持有人及真实同地依据。不能用猜号、隐藏支撑的子物件、盲取、试放或旁观穿透容器。完整许可与双层开启允许观察。
- 最低支架计入内装物的重量。总重 5 时额定 4 阻止、额定 5 允许。支撑和包含合成的环在载入或行动时均被阻止。处于别处的控制人不能徒手撤板或取茶叶。
- 分杯后备用冷却容器重新到期。水、溶质与温度档分别检查。同刻水源或受体竞争中，两项都保留未决，库存不变，第三个独立过程继续。重开及改号不改变上述结果。
- 船不能用扰动把花瓣装入私人容器。受体容量为零时不能记作打散成功。失去唯一固定边时，围巾按有依据的落点重新判定，另有树枝时保留支撑。
- 未核实重投仍待定。已读后重投曾经接收的消息以当前证据为准。撤下后原读据与报告均失效，重开不能让消息重新出现。

## 复跑

在项目根目录，使用本机 Node.js 24.14.0。复跑临时输出应另存，保留原始证据。

~~~powershell
node runs/e21-audit/probe.cjs
node runs/e21-audit/nested.cjs
node runs/e21-audit/physical.cjs
node --test --test-isolation=none prototype/e2/reference/audit.test.cjs prototype/e2/reference/negative.test.cjs prototype/e2/reference/paper.test.cjs prototype/e2/library/library.test.cjs
node prototype/e2/reference/run.cjs
~~~

六组各 32 条公开轨迹的投影校验值相同，为 a9908ed6e1a74005583afa8c7048b69d7788c3a53161ceae5fef14a097a3508d。这里的重开使用序列化快照。进程中断和 SQLite 归独立回归项。
