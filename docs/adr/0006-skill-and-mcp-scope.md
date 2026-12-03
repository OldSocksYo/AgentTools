# 产品范围收窄为 Skill + MCP

AgentTools 不再管理提示词与规则。产品表面与代码只保留 Skill（库正文与各 Agent 槽位安装）以及 MCP 配置管理；同步仍只同步库。提示词/规则相关模块、`prompt-counts.toml` 相加合并（原 ADR-0005）与本机 `search-index.sqlite` 一并删除，不再做业务库表迁移。ADR-0001～0004（Tauri 外壳、库是正文、本机档案本地、单一同步方式）继续有效。
