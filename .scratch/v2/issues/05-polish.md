Status: ready-for-human

# 05 — Phase E: 打磨

**Spec:** `.scratch/v2/spec.md` Phase E  
**Blocked by:** 04

## What to build

自定义 MCP、空状态与错误文案、Codex 适配（若未做）、全文档与实现一致、回归 Skill/同步与 A 删除面无残留。

## Checklist

- [x] 自定义 MCP 路径/格式
- [x] Codex 适配（若 D 未做）
- [x] README / GLOSSARY / ADR 与代码一致
- [x] 回归：Skill 复制迁移删除 diff 同步；无 prompt/rule 残留

## Comments

- 2026-12-03: Phase E 完成。Codex `config.toml`（`mcp_servers`）适配；自定义 MCP 可选 JSON/TOML；空状态与错误文案收紧；README/GLOSSARY/ADR-0001 对齐运行时。`cargo test -p agenttools-core` 83 ok；`npm run build` + `cargo check -p agenttools`。未 commit。
