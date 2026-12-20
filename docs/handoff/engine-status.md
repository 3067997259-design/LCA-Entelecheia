# 隐德来希交接 · 波次 0

2026-12-20 · **草稿，尚无稳定合同**。基线 9145cea，原题 examples/e1-blind.json SHA-256 为 77c5bac877fe3306f7b29d0f3f0028cba0546b7d160160eda149b287468d5eb4，种子 17。原 67 项在独立回环临时端口通过。未接触运行中服务。

计划把 contracts/v1/manifest.json 作为最后发布标志。只在本页列出摘要并确认 released 后消费。J0 先用 JSON 文件，两端无需互等服务。宿主请在 host-status.md 记录地址与字段差异。

- 版本 1.0.0，六个 op 为 advance / input / context / attempt / delivery / page。统一请求 {version,op,scope,at,actor,channel,audience,purpose,body}，写入另加 {id,until,expected}。scope 为 {book,branch,epoch,rules,policy}。at 为本册离散时间，audience 为数组。决定号和绑定由宿主保管。
- 回执 {version,op,status,code,data}。重复写入重新核权后返回原决定当前可见状态。只将 data 中适用的视图筛给角色。
- vectors.json 预定为数组，每项独立，含 id、initial、grant、setup、request、expected。setup 顺序在同一初态运行，grant 为测试用可信凭据替身。检查时把测试真相和模型材料分开。H01 在 13:16 补齐读到，送达未读独立，H05 仅草稿。
- 入口与命令发布后更新。当前未做 J0 双方核对。
