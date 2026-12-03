Status: ready-for-human

# 04 — Phase D: MCP v1

**Spec:** `.scratch/v2/spec.md` Phase D  
**Blocked by:** 03

## What to build

库内 MCP 正文 + 各客户端配置槽位；Cursor / Claude / Qoder 优先；安装/覆盖/采纳/删除/迁移；密钥不进库；同步走现有库同步。

## Checklist

- [x] `{library}/mcp/` 正文形态固定并实现
- [x] 期望安装（Agent id + 可选机器名）
- [x] 预置路径：Cursor、Claude、Qoder（可覆盖）；Skill 预置补 Qoder
- [x] 扫描/对比/安装/覆盖/采纳/删除/复制/迁移/收入库；secret 打码
- [x] MCP 三栏 UI；设置中登记路径
- [x] 密钥本机存储，库同步无明文 token
- [x] Codex TOML 可本阶段或交 Phase E

## Comments

- 2026-12-03: Phase D 实现。库 `{library}/mcp/{name}.json` 一 server 一文件；密钥经 CredentialStore（`mcp:{server}:{path}`）；UI 镜像 Skill 三栏。Codex TOML 留给 Phase E。
- 2026-12-03: Codex TOML 在 Phase E 落地（见 `05-polish.md`）。
