# AgentTools

Windows 上的常驻小程序：在多台机器、多个 Agent 之间管理 **Skill** 正文与安装，并对 `npx skills` 装入的外部 skill 做检查/升级；同时管理各客户端的 **MCP** 配置（随库云同步）。

正文放在一个独立的**库**文件夹里；各 Agent 目录里的文件是安装或复制的结果，不是另一份对等原文。打开程序和按全局快捷键，都进入 Skill 页。

## 做什么

- **Skill**：扫描、收入库、安装、用库覆盖、采纳、复制、迁移、删除、去重；对锁文件跟踪的外部 skill 可检查/升级（`npx skills`）
- **MCP**：库内 MCP 正文 + 各客户端配置槽位（Cursor / Claude / Qoder / Codex；自定义可登记路径与 JSON/TOML 格式）；密钥留在本机凭据，不进库
- **同步**：设置里三选一——不同步、Git、WebDAV（含坚果云）；只同步库

## 技术选型

- [Tauri](https://tauri.app/)：本机扫描、哈希、复制目录、快捷键、托盘、同步、调用 `npx` 在 Rust；界面是网页

## 免安装（便携）与坚果云

解压后直接运行包内的 `agenttools.exe` 即可，无需安装。

推荐目录（可用坚果云等网盘同步 `data`，程序内同步方式选「不同步」）：

```text
坚果云/某文件夹/
  AgentTools/           ← 便携程序包（可同步；避免多台同时写 exe）
    agenttools.exe
  data/                 ← 库（默认；与程序包同级，交给坚果云同步）
```

| 位置 | 内容 | 建议 |
| --- | --- | --- |
| `data\`（程序包同级） | 库：`skills/`、`mcp/`、期望安装 | 放进坚果云同步 |
| `%APPDATA%\AgentTools\` | 本机档案：各机 Agent/MCP 绝对路径、快捷键、同步基线 | **不要**进网盘；每台电脑各自一份 |

程序包放进坚果云一般可以：换电脑直接跑同一份 exe。注意不要两台电脑同时覆盖写入同一个 exe；WebView2 仍用各机系统自带的运行时。

Windows 需已安装 [WebView2 运行时](https://developer.microsoft.com/microsoft-edge/webview2/)（Win11 一般自带）。

```bash
# 打便携包（输出 dist/AgentTools-portable/）
npm run package:portable
```

## 开发状态

v2（Skill + MCP）按阶段落地。领域用语见 [`GLOSSARY.md`](./GLOSSARY.md)，已定架构见 [`docs/adr/`](./docs/adr/)，本地工单在 [`.scratch/`](./.scratch/)。

## 许可

待定。
