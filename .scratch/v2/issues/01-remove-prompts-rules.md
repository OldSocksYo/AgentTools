Status: ready-for-human

# 01 — Phase A: 删除提示词与规则

**Spec:** `.scratch/v2/spec.md` Phase A

## What to build

从产品与代码中彻底移除提示词、规则及相关索引/计数；默认进入 Skill；清理库与本机档案中的对应文件。

## Checklist

- [x] 删除 `RulesPage.tsx`；改写 `App.tsx`（无提示词/规则 Tab；默认 Skill）
- [x] `focus-prompts` → `focus-skills`
- [x] 删除 core：`prompt.rs`、`rule.rs`、`counts.rs`、`search_index.rs` 及导出、Tauri commands
- [x] `open_app` / 热键 / 同步去掉 prompt-counts 特殊合并
- [x] 物理清理库内 `prompts/`、`rules/`、`prompt-counts.toml`（含默认 `data/`）；删除本机 `search-index.sqlite`
- [x] 移除无用的 `rusqlite` / CodeMirror 依赖（若已无引用）
- [x] 更新 `GLOSSARY.md`、`README.md`、lib 布局注释；作废 ADR-0005；新增范围收窄 ADR
- [x] v1 提示词/规则 issue 标 wontfix 或注明被 v2 取代
- [x] 编译通过；启动默认 Skill；无提示词/规则入口

## Comments

Phase A implemented: prompts/rules UI + core modules + counts/search-index removed; `open_app` defaults to skills and scrubs retired library/profile artifacts; hotkey/tray emit `focus-skills`; ADR-0005 superseded, ADR-0006 added. Verified with `cargo test -p agenttools-core` (68 ok), `npm run build`, `cargo check -p agenttools`.
