# 交给执行窗口的说明

按顺序执行，严格串行：

1. 先读完整方案：`.scratch/v2/spec.md`
2. 再按工单逐个做：
   - `.scratch/v2/issues/01-remove-prompts-rules.md`（Phase A）
   - `.scratch/v2/issues/02-skill-ia-ui.md`（Phase B）
   - `.scratch/v2/issues/03-dedupe-and-npx-upgrade.md`（Phase C）
   - `.scratch/v2/issues/04-mcp-v1.md`（Phase D）
   - `.scratch/v2/issues/05-polish.md`（Phase E）
3. 开工前把对应 issue 的 `Status:` 改为 `ready-for-agent` 已写好；认领时可改为进行中并在 Comments 记录。
4. 不要 commit，除非用户明确要求。
5. 领域用语以重写后的 `GLOSSARY.md` 为准；架构不重开 ADR-0001～0004。

## 关键已锁定摘要

- 提示词/规则代码与默认库 `data/` 内相关文件都删除，不要了
- 全局 skill = 通用 Agent + 也会读取
- 升级 = `npx skills` 外部 skill 升级，不是用库覆盖
- MCP：Cursor、Claude、Qoder 优先，其它常用可扩展
- 产品名 AgentTools
- 无数据库表迁移；唯一 SQLite 搜索索引整模块删除
