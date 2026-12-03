# AgentTools

Windows 上的常驻小程序：在多台机器、多个 Agent 之间管理 **Skill** 正文与安装，并对 `npx skills` 装入的外部 skill 做检查/升级；同时管理各客户端的 **MCP** 配置（随库云同步）。

正文放在一个独立的**库**文件夹里；各 Agent 目录里的文件是安装或复制的结果，不是另一份对等原文。打开程序和按全局快捷键，都进入 Skill 页。

## 做什么

- **Skill**：扫描、收入库、安装、用库覆盖、采纳、复制、迁移、删除、去重；对锁文件跟踪的外部 skill 可检查/升级（`npx skills`）
- **MCP**：库内 MCP 正文 + 各客户端配置槽位（Cursor / Claude / Qoder / Codex；自定义可登记路径与 JSON/TOML 格式）；密钥留在本机凭据，不进库
- **同步**：设置里三选一——不同步、Git、WebDAV（含坚果云）；只同步库

## 技术选型

- [Tauri](https://tauri.app/)：本机扫描、哈希、复制目录、快捷键、托盘、同步、调用 `npx` 在 Rust；界面是网页

## 三处位置

| 位置 | 内容 | 是否同步 |
| --- | --- | --- |
| 程序安装目录 | 程序本身 | 不同步 |
| 库文件夹 | `skills/`、`mcp/`、期望安装 | 由程序按设置同步 |
| `%APPDATA%\AgentTools\` | 本机档案（路径、快捷键、同步基线、MCP/Agent 登记） | 不同步 |

库默认在程序旁边的 `data\`，可改。不再使用 `prompts/`、`rules/`、`prompt-counts.toml` 或搜索索引 SQLite。

## 开发状态

v2（Skill + MCP）按阶段落地。领域用语见 [`GLOSSARY.md`](./GLOSSARY.md)，已定架构见 [`docs/adr/`](./docs/adr/)，本地工单在 [`.scratch/`](./.scratch/)。

## 许可

待定。
