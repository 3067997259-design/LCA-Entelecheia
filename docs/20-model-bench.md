# 20　E1 模型盲测台 · 两本湿书

[总览](../README.md) · [启动器](../E1-Compare.cmd) · [上一轮离线验收](19-open-actions.md) · [首轮完整用户题面](../examples/e1-blind.json)

**历史版本**　当前启动器打开 [E1.2 行动记忆对照台](22-action-memory.md)。本篇保留 E1.1 的操作记录，参数上限、预设、导出和测试命令按第 22 篇执行。

**2026-12-20 · E1.1-blind-2**　模型扮演晴汐，每轮只交一个动作。店主仍可拒绝，承重和时间仍由 E1.1 裁定。本次适配修订只使用本机模拟接口验证，未重发旧请求。

## 1　先跑一局

1. 在资源管理器双击隐德来希根目录的 `E1-Compare.cmd`。需要本机 Node.js 24，已用 24.14.0 验证。保留命令窗口。没有自动打开页面时，将窗口里的 `http://127.0.0.1:端口/` 复制到浏览器。原来的 `prototype/e1/index.html` 仍可独立双击，适合手动尝试。
2. 可先选“加入离线策略”再“连续运行”。默认局会在 18 轮结束，两册变干，两项借用结束，店主的工作延后。对照台按晴汐的决定计轮次，店主额外一次答复使世界账本共有 19 步。离线策略的模型请求数为零。
3. 选择接口，核对端点，填入模型 ID，最后填 API Key 和上限。点“加入对照”后可继续添加其他模型。每局单独填密钥，新局从初态开始。切换接口会重置默认端点，改端点会清空待填密钥。加入、切换、预览题面均不联系上游。
4. 选中某一局，先点“走一步”。确认框会展示实际请求路径、模型名、输出上限和本次最多请求数。只有点“确认发送”才请求真实模型。格式正确后可“连续运行”至本局结束或暂停。一次只跑一局。
5. 在下方表格中点模型名切换观察。展开一轮可看到当时的题面、解析后的受限提案、判定和该步后果。比较时先找第一次不同的选择，再检查两人是否已看见不同的证据。
6. 离开前点“导出对照记录”，保存本页所有局次的 JSON。刷新页面会清空页面内的局次与凭据。要停止服务，在命令窗口按 `Ctrl+C`。本机服务闲置约一小时自动退出。需要继续时重新双击启动器。

## 2　接哪种接口

页面默认使用 OpenAI Responses。点 **Astra 6.3** 或 **Gemini Carbon** 会填入官方地址、模型名、低推理和单轮 4,096 tokens，同时清空待填的密钥。每局请求次数上限仍由操作者填写。预设会提高默认单轮上限，意味着最大可能用量也会提高。建议先确认一次“走一步”，观察结果再决定是否连续运行。

- [Astra 6.3](https://developers.openai.com/api/docs/models/gpt-6.3-astra) 的预设使用 Responses 和 `reasoning.effort=low`。选择官方 Chat 时使用 [`max_completion_tokens`](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create)，不再发送已弃用的 `max_tokens`。
- [Gemini Carbon](https://ai.google.dev/gemini-api/docs/thinking) 预设使用 `generateContent` 和 `generationConfig.thinkingConfig.thinkingLevel=LOW`。推理也会占用生成额度，设置上限不能保证一定留出足够的可见回复。选择“服务默认”会省略强度参数。
- 两个预设均保留同一份合成题面和动作语法。低推理是一项可调整的测试条件。不同厂商的同名强度不代表同等的计算量。

| 选项 | 端点写法 | 出口限制 |
| --- | --- | --- |
| 兼容 · Chat Completions | API 基址或完整 `/chat/completions` 路径 | `api.openai.com` 使用 `max_completion_tokens`，其他兼容地址仍用 `max_tokens` |
| Chat · max_completion_tokens | 同一协议的另一种输出参数 | `max_completion_tokens` |
| OpenAI · Responses | API 基址或完整 `/responses` 路径 | `max_output_tokens`，发送 `store: false` |
| Gemini · generateContent | 如 `https://generativelanguage.googleapis.com/v1beta`，模型 ID 可省略 `models/`。基址后拼接模型路径和 `:generateContent` | `maxOutputTokens`，请求 JSON 响应 |
| Anthropic · Messages | 如 `https://api.anthropic.com/v1` 或完整 `/messages` 路径 | `max_tokens` |

这些是当前适配器生成的请求形状。不同模型是否接受参数、是否需要特殊选项、是否在当地可访问，以所选服务的实际表现为准。没有自动探测、改接口、换模型或失败重试。采样使用服务商的默认设置。远端要求 HTTPS，明文 HTTP 仅接受本机回环地址。密钥放在请求头，不要填入 URL 或模型 ID。未对 URL 查询参数、代理脚本或额外请求头提供输入口。

## 3　试题与控制

- 每次启动都是画材店默认题，种子 17，物件匿名且顺序固定。首次用户内容逐字段等于已有盲题。每个接口额外使用同一条答题格式说明，可在页面和导出文件中核对。没有行动示例、攻略、完整世界状态、内部代号、其他模型回答或未来天气。
- 后续只发送本轮晴汐视图。保留现有观测、当前物件关系和最近一次裁定，不把整本日志重新发送给模型。店主对借用的回答与该轮配对结算。没有外部工具、自动修复或后备模型。
- 手动设置单局默认 24 次，单轮生成上限 1,024 tokens。官方预设为 4,096 tokens。可分别设置为 1–32 和 64–8,192。每一局独立计数，多局费用会相加。这是请求数和输出参数上限，输入、推理、缓存与实际收费需另看上游。真实请求前由操作者确认。本机模拟使用假凭据。
- 只解析单个 JSON 动作。物理受阻或支点未定可以继续换办法。格式错误、越权、响应不完整、HTTP 错误、等待 90 秒超时、响应超过 1 MiB 即结束该局。连续三次相同的非等待动作且回执原因相同也会停止，以免反复消耗。达到上限会保留未完成的后果。
- “本步后暂停”允许当前请求结算后再停。“中止等待”只能中断本地等待，可能已发出并产生费用，按结果未知保留请求计数。不会自动补发。刷新或关闭页面不会继续安排后续请求。
- 端点与模型在加入时绑定。每个请求核验局次和轮号，同一服务只接受一个在途调用。页面密钥只放在内存，实际发送时由本机服务使用，不读取 LCA 配置。程序不持久化密钥或上游原文，不跟随上游重定向。请只使用可信的服务地址和本机浏览器环境。
- 导出保留模型 ID、协议、请求上限、统一说明、每轮盲题、合法字段投影、裁定、湿度、借用、店主工作、耗时与可用的用量统计。不会导出端点、鉴权头、服务错误正文、自由文本或隐藏推理。解析失败可能没有可供回看的候选。用量缺失按未知处理。模型名可能有私人含义，分享前自行检查。

### 诊断失败的回合

展开该轮查看 `diagnostic`。HTTP 错误只保留状态和可识别的错误码、参数名，不回显任意错误正文。[Gemini 结束码](https://ai.google.dev/api/generate-content)中的 `MAX_TOKENS` 表示生成额度耗尽，安全拦截、无候选和其他未完成情形单独显示。上游报告的推理量记入 `usage.reasoning`，缺报为未知，不能重复加到总用量中。

旧版本的 `http-400` 和 `incomplete` 未保留上述细节，无法追溯确定的报错字段或结束原因。升级时先导出旧页，再使用启动器开新页面。不要把失败时没有返回动作算成角色主动停止。

## 4　复核

[服务入口](../prototype/e1/bench-server.cjs) · [接口适配](../prototype/e1/providers.cjs) · [局次裁定](../prototype/e1/bench-core.cjs) · [页面逻辑](../prototype/e1/bench.js) · [新增回归](../prototype/e1/bench.test.cjs)

```powershell
node --test --test-isolation=none prototype/engine.test.cjs prototype/e1/e1.test.cjs prototype/e1/blind.test.cjs prototype/e1/handoff.test.cjs prototype/e1/bench.test.cjs
```

回归仅使用临时回环端口和合成数据。十三项新增测试覆盖五种请求写法、同题异局、预算与重复控制、格式错误、迟到与中止、超时、拒绝重定向和本机接口边界、官方参数、错误字段筛选和推理量统计。加上 E0、E1 原 43 项，共 56 项。浏览器另测离线完整局、加入两局后的相同首轮、单步继续、取消确认、异常提案、中止等待、导出排除假密钥、清空和刷新。新预设另用本机模拟 HTTP 400、额度耗尽以及一次成功的借用。尚未验证修订后两家真实服务的运行结果。
