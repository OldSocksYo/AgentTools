Status: ready-for-agent

# AgentTools v2 — Skill + MCP 资源管理

本文是给执行窗口的**完整可实施方案**。不依赖其它对话上下文。v1（提示词/规则为主入口）作废其中与提示词、规则相关的目标；Skill 同步与 ADR-0001～0004 继续有效。ADR-0005 作废。

## Problem Statement

AgentTools 目前同时管理提示词、规则和 skill，主入口是提示词。实际需要的是：在多台 Windows、多个 Agent 之间管理 **Skill 正文与安装**，并对 `npx skills` 装入的外部 skill 做检查/升级；同时管理各客户端的 **MCP 配置**，随库云同步。提示词与规则不应再占用产品表面与代码。

## Solution

常驻 Windows 程序，名称仍为 **AgentTools**。打开或全局快捷键进入 **Skill** 页（聚焦搜索）。产品只做：

1. **Skill**：库是正文；各 Agent 槽位是安装/复制结果。支持扫描、收入库、安装、用库覆盖、采纳、复制、迁移、删除、去重；对锁文件跟踪的外部 skill 调用 `npx skills` 检查/升级。
2. **MCP**：库内 MCP 正文 + 各客户端配置文件槽位；扫描、安装、覆盖、采纳、复制、迁移、删除；密钥不进库。
3. **同步**：设置里三选一——不同步、Git、WebDAV；只同步库；本机路径留在本机档案。

**全局 skill** = 现有「通用 Agent」（`~/.agents/skills`）+ Cursor 等「也会读取」关系，不另造目录概念。

**升级** = 对 `npx skills`（vercel-labs/skills）安装、由 lock 跟踪的外部 skill，在工具内检查并可一键升级；**不是**「用库覆盖」的别名。

## Decisions (locked)

| 项 | 结论 |
| --- | --- |
| 产品名 | AgentTools |
| 提示词 / 规则 | 代码、UI、文档、库约定**全部删除**；默认库 `data/` 内 `prompts/`、`rules/`、`prompt-counts.toml` **物理删除**；本机档案 `search-index.sqlite` 删除 |
| 全局 skill | 「通用 Agent」+「也会读取」 |
| 升级 | `npx skills check` / `npx skills update`（默认全局 `-g`；本版不管项目级 `-p`） |
| MCP 客户端 | Cursor、Claude Code、Qoder 优先；Codex 与其它常用可预置或自定义登记 |
| 数据库 | **无业务库表迁移**。唯一 SQLite（提示词搜索索引）整模块删除，不改为新 schema |
| ADR | 0001～0004 有效；0005 作废；新增一条「范围收窄为 Skill + MCP」 |

## Out of Scope (this version)

- 提示词、规则、笔记、分类、标签、复制次数
- 项目级（仓库内）skill / MCP 作为默认扫描对象
- 打开程序时自动全量安装
- 在 AgentTools 内对 MCP 做 live handshake 测试
- Linux / macOS
- 重写 `npx skills`（只做进程调用与结果展示）

---

## Phase A — 删除提示词/规则（先做）

### A.1 前端

- 删除 `src/RulesPage.tsx`
- 改写 `src/App.tsx`：去掉提示词页、规则 Tab、相关 state/invoke；默认页为 Skill；保留顶栏同步与设置入口
- 热键 / 二次启动 / 托盘：`focus-prompts` → `focus-skills`（打开窗口并尽量聚焦 Skill 搜索框）
- 若 CodeMirror 仅服务提示词/规则，从 `package.json` 移除相关依赖

### A.2 后端 / core

删除或停止导出：

- `crates/agenttools-core/src/prompt.rs`
- `crates/agenttools-core/src/rule.rs`
- `crates/agenttools-core/src/counts.rs`
- `crates/agenttools-core/src/search_index.rs`
- `lib.rs` 中对应 `mod` / `pub use`
- Tauri commands：所有 prompt/rule/copy_prompt/move_prompt_to_rule 等
- `open_app` / `OpenedApp`：去掉 `prompts`；`page` 改为 skills（或等价）
- `hotkey`：`activation_focus_prompts` → focus skills
- 同步逻辑中针对 `prompt-counts.toml` 的相加合并整段删除
- 测试与 WebDAV 夹具里的提示词样例改为 skill 样例或删除

### A.3 磁盘清理

- **库（含默认 `data/`）**：删除 `prompts/`、`rules/`、`prompt-counts.toml`（程序侧约定不再创建；阶段 A 可在 open/prepare 时若仍存在则删除，或提供一次性清理——**目标是不要了**）
- **本机档案**：删除 `search-index.sqlite`（若存在）
- 依赖：可移除 workspace `rusqlite`（若无其它引用）

### A.4 文档

- 重写根 `GLOSSARY.md`、`README.md`（去掉提示词/规则；写上 Skill + MCP 定位）
- `docs/adr/0005-...` 标记 superseded / 作废
- 新增 ADR：产品范围收窄为 Skill + MCP
- `.scratch/v1` 中提示词/规则相关 issue 标 `wontfix` 或注明被 v2 取代
- `crates/agenttools-core/src/lib.rs` 库布局注释更新为仅 `skills/`（及随后的 `mcp/`）

### A.5 验收

- 应用可编译、可启动，默认进入 Skill
- UI 无「提示词」「规则」入口
- 仓库无 prompt/rule 业务模块与 invoke
- 默认库不再出现 prompts/rules/counts；无 search-index 依赖

---

## Phase B — Skill 信息架构与 UI

### B.1 导航

```
AgentTools    [ Skill ]  [ MCP ]          [同步] 状态 · 设置
```

- MCP 页在 Phase D 前可先放占位（空状态文案）或隐藏 Tab 直到 D 开始——执行时优先：**B 只做 Skill，MCP Tab 可先占位**

### B.2 Skill 三栏布局

```
│ 侧栏：视图 + Agent 树     │ 中：列表           │ 右：详情 / Diff / 确认 │
│ · 库                       │ 搜索、状态筛选     │ 期望安装、主操作       │
│ · 通用 Agent / Cursor / …  │ 多选批量条         │ 危险操作用抽屉不换页   │
```

- 「登记自定义 Agent / 预置建议」迁到**设置**或侧栏底部折叠，不占日常第一屏
- 批量条（选中 ≥1 出现）：复制、迁移、删除；（C 阶段加去重清理；外部加检查更新/升级）
- 主操作按状态露出：未安装→安装；有改动→查看差异；只在本机→收入库；外部可升级→升级

### B.3 库视图

- 列出库内全部 skill
- 展示相对各已登记 Agent 的状态矩阵或汇总（未安装 / 一致 / 有改动 / 只在本机出现等）

### B.4 视觉

- 去掉暖奶油底 + 陶土强调的模板感；改中性冷灰 / 浅灰蓝结构底
- 状态用短标签 + 色点：一致、未安装、有改动、只在本机、外部（C 加「可升级」）
- 列表偏紧凑；详情稍松
- 拆分 `SkillsPage.tsx`（避免继续单文件 1300+ 行）：至少列表 / 详情 / 批量条

### B.5 设置

集中：库路径、机器名、已登记 Agent（槽位路径）、同步方式、快捷键/托盘

### B.6 验收

- 仅 Skill（+ 设置/同步）可完成日常安装/迁移/删除/diff
- 热键打开后可立刻搜索 skill
- 视觉与信息层级明显好于「编辑器式三 Tab」

---

## Phase C — 去重 + `npx skills` 升级

### C.1 去重

- **发现**：已登记可写槽位之间同名；或内容哈希相同
- **动作**（确认后）：保留库并卸多余槽位；或指定槽位收入库再按期望安装写回；复用删除预览警告（最后一份、外部等）
- UI：筛选「重复」+ 批量清理

### C.2 外部 skill 升级

- **识别**：槽位 `skills-lock.json` 与全局 `~/.agents/.skill-lock.json`（与现「外部」分类对齐并补全全局 lock）
- **检查**：调用 `npx skills check`（全局，非交互）
- **升级**：`npx skills update <name> -g -y`（或文档等价非交互参数）；不默认 `--bypass-audit`；CLI 警告在 UI 展示
- 升级后重新扫描；若库中也有同名正文，询问是否采纳进库或保持库不动
- 本机无 Node/`npx`：明确错误与提示
- **文案**：状态名用「可升级」；勿与「有改动 / 用库覆盖」混用

### C.3 验收

- 外部 skill 能看出是否可升级并完成一次升级闭环
- 去重能列出并清理跨槽同名/同内容

---

## Phase D — MCP v1

### D.1 模型

| 位置 | 内容 |
| --- | --- |
| 库 `{library}/mcp/` | MCP server 正文（实施时固定一种：一 server 一 JSON 文件，或单一清单；推荐一 server 一文件便于同步与冲突） |
| 期望安装 | server 名 → Agent ids（+ 可选机器名），无绝对路径 |
| 槽位 | 各客户端真实配置文件中的条目 |

密钥 / token：**系统凭据或本机档案**，不写入库、不同步。回写时正文来自库，密钥本机解析合并。

### D.2 预置客户端（Windows，路径可设置覆盖）

| id | 显示名 | 常见配置路径 |
| --- | --- | --- |
| cursor | Cursor | `%USERPROFILE%\.cursor\mcp.json` |
| claude | Claude Code | 探测 `\.claude.json` / `.claude\settings.json` |
| qoder | Qoder | `%APPDATA%\Qoder\SharedClientCache\mcp.json`，兼探测 `\.qoder\mcp.json` |
| codex | Codex | `%USERPROFILE%\.codex\config.toml`（格式不同，适配器可第二批） |
| 自定义 | 用户登记 | 本机档案：路径 + 格式 |

Skill 预置同步扩展：为 Qoder 增加 skill 槽位预置（如 `.qoder/skills`，以实机为准）。

### D.3 操作

扫描、对比（未安装/一致/有改动/只在本机）、安装、用库覆盖、采纳、删除、复制、迁移、收入库；列表中 secret 打码。

### D.4 UI

与 Skill 同构三栏；设置中登记 MCP 路径。

### D.5 验收

- Cursor / Claude / Qoder 至少能完成：扫描 → 收入库 → 安装到另一已登记客户端（或同客户端删后重装）
- 库同步不含明文密钥

---

## Phase E — 打磨

- 自定义 MCP 路径与格式、空状态、错误文案
- Codex TOML 适配（若未进 D）
- 回归：Skill 原有复制/迁移/删除/diff/同步；A 删除面无残留
- README / GLOSSARY 与实现一致

---

## Architecture constraints (do not reopen without ADR)

- Tauri：Rust 负责扫描、哈希、目录写入、热键、托盘、同步、调用 `npx`；窗口为 web UI
- **库是正文**；槽位是安装或复制结果；拒绝按修改时间双向覆盖（ADR-0002）
- **本机档案**在 OS 配置目录：机器名、快捷键、库路径、Agent/槽位/MCP 路径、同步方式与基线；不进库（ADR-0003）
- **同步方式**同一时刻仅 不同步 | Git | WebDAV（ADR-0004）
- 窗口只调 use-case 表面，不自己扫盘/哈希/同步
- 目录写入：先临时目录再 rename；锁失败保留临时目录并报告
- Skill 内容哈希：换行 LF、路径 `/`、排序；忽略 `__pycache__`、`.git`、`.DS_Store`、`Thumbs.db`；比较时忽略 lock 内 hash 字段
- 安装/复制不把 `skills-lock.json` 当正文拷贝策略保持现有行为，除非升级流程需要 CLI 自己更新 lock

## Library layout (target)

```
{library}/
  skills/              # skill 正文
  mcp/                 # MCP 正文（Phase D）
  # 期望安装：保持现有文件形态或等价；不得含绝对路径
```

删除且不再创建：`prompts/`、`rules/`、`prompt-counts.toml`。

## Presets (skills)

| id | display | default slot (under home) | also reads |
| --- | --- | --- | --- |
| general | 通用 Agent | `.agents/skills` | — |
| cursor | Cursor | `.cursor/skills` | general |
| claude | Claude Code | `.claude/skills` | — |
| codex | Codex | `.codex/skills` | — |
| qoder | Qoder | `.qoder/skills`（核实后写入代码） | 可选 |

## Glossary deltas (for GLOSSARY.md rewrite)

**Keep / adjust:** 库、正文、Skill、期望安装、Agent、槽位、也会读取、本机档案、外部、一致、未安装、有改动、只在本机、冲突、同步方式、收入库、安装、用库覆盖、采纳、复制、迁移、删除。

**Add:**

- **可升级**：锁文件跟踪的外部 skill，上游有新版本；动作为 `npx skills update`，不是用库覆盖。
- **MCP 正文**：库里算数的 server 定义；各客户端配置文件是安装结果。

**Remove:** 提示词、分类、标签、复制次数、规则。

## Testing

- 继续：窗口调用的 use-case 表面；不测真浏览器热键、真 git、真 WebDAV（假 remote）
- 新增：删除后无 prompt API；清理库目录；`npx skills` 可用假命令/注入后端测「可升级」状态与调用参数
- MCP：对临时目录中的 mcp.json 做安装/删除/采纳断言

## Implementation order (strict)

1. Phase A  
2. Phase B  
3. Phase C  
4. Phase D  
5. Phase E  

每阶段结束后应可编译运行；不要在 A 未完成时开始 D。

## Execution notes for the agent

- 先读本 spec、现有 `GLOSSARY.md`、`docs/adr/0001`～`0004`、`src/SkillsPage.tsx`、`crates/agenttools-core/src/{agent,skill,open,lib}.rs`
- 只改任务需要的文件；阶段 A 以删除与收束为主
- 不要 commit，除非用户明确要求
- 用户本机 Windows：用 `python` 而非 `py`/`python3`（若需要脚本）
- 不要创建 Cursor Canvas，除非用户明确要求
- 进度可按 `.scratch/v2/issues/` 逐条勾选
