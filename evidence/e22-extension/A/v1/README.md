# A · 受控中文的逐项证据

基线为 0e68954，预登记见 [register-A.json](../../../../prototype/e2/before/public/register-A.json)。[旧版反例](../legacy/coarse.json) 中九条改动都被原有结构检查接受，那里有每一版文字和结构的摘要。第一轮字段解析在 b321ade 留下四组[语义失败](before.txt)，包括误把状语接在人名后、偏好变位置、后置模态影响前文和权限否定极性颠倒。修复按句法边界切分，保留条件和引语，另外识别偏好和否定词。[同一组回归](after.txt) 通过。

[逐项结果](index.json) 和 [22 次注入](differences.json) 由 [审计脚本](../../../../prototype/e2/before/public/audit-A.cjs) 在离线环境生成。原文保留于 [samples.json](samples.json)，各同名文件保留全部主张与字段。[字段逐行版](field-sources.jsonl) 对应 [水路原文](hydro.json)，引用为原文件 UTF-16 半开区间，可按文档、行、起止逐字复查。两种表述均为 118 条主张、125 字段，时长没有取得唯一值。没有实验取值时维持未知，互相矛盾时冻结冲突。咖啡馆可以辨认 6 条主张、14 字段，不推出精确经营数字或动物行踪。所有非空主张均有去向。后续能力、默认、匿名和最终执行叶字段覆盖在 C 核验。

在此版仓库根目录运行以下命令，最后一个参数换成 runs/29-core 下尚未使用的文件夹。时间与峰值内存按本次实测记录。

```powershell
node --test prototype/e2/before/source/*.test.cjs
node prototype/e2/before/public/audit-A.cjs runs/29-core/another-source-audit
```

词法复核会重新读取原文，证据图另查循环和换算。两次解析使用同一套中文规则，不能替代独立读者核对引文和含义。未进行作者评阅、模型评测或陌生题执行。
