# 2026-12-06 代码审计修复状态

来源：对话 [全库代码审计](b74570d9-5e91-4a56-9ea7-b4ccefa3d411)。第二轮补上 P1-12、P1-14～P1-18 和全部 P2。

状态：`待修复` / `修复中` / `待测试` / `已修复` / `不改`。

2026-12-06 第一轮：`cargo test --workspace` 105 通过，`tsc --noEmit` 通过。
2026-12-06 第二轮：`cargo test --workspace` 117 通过（core 116 + shell 1），`tsc --noEmit` 通过。

| ID | 状态 | 问题 | 建议 |
|---|---|---|---|
| P0-1 | 已修复 | WebDAV 远端相对路径没有围栏，`library.join` 可写到库外 | 拒绝 `..`、空段、盘符、UNC、绝对路径；join 后仍须在库根下；队列加载同样校验；完整 percent-decode |
| P0-2 | 已修复 | MCP 凭据缺失时安装仍成功，并把密钥写成空串 | 任一 secret 在 keyring 缺失则整次安装失败、不写客户端文件；禁止把 `""` 当还原成功 |
| P0-3 | 已修复 | 多目标迁移在第一个目标成功后就删来源 | Skill 与 MCP 都先复制，全部成功后再删源 |
| P0-4 | 已修复 | MCP 确认覆盖只处理冲突项，源上已复制的项还在 | 确认后对整批名字覆盖，并在全部目标完成后删除源上全部已复制项 |
| P1-5 | 已修复 | Skill 复制与 WebDAV 扫描跟随 symlink / junction，无环检测；导入不校验注册槽 | `symlink_metadata`；拒绝源根外的链接；环检测；导入校验注册槽 |
| P1-6 | 已修复 | `install_skill` 不走 `validate_skill_name` | 安装和导入都走 `validate_skill_name`，并拒绝 Windows 保留名 |
| P1-7 | 已修复 | WebDAV 列举的真实 HTTP 失败被当成部分成功；配额与真实请求数脱节；无 https 限制 | 真实列举错误直接失败；不完整列举哨兵仍禁止删除；按真实 HTTP 次数计预算；只允许 https 且不跟随重定向 |
| P1-8 | 已修复 | 冲突后用本地 hash + 远端 etag 把 baseline 标成已对齐 | 冲突项带 `conflict` 标记且不推进成已对齐；冲突文件名收紧 |
| P1-9 | 已修复 | Git push 失败变成无说明的离线；无 upstream 显示已对齐；idle 不 pull；同步无统一锁；git 可能弹出凭据提示 | push 失败为离线并带 stderr；无远端/无 upstream 有说明；idle 为提交后 pull 再 push；进程级锁；`GIT_TERMINAL_PROMPT=0`，约 60 秒超时 |
| P1-10 | 已修复 | MCP 配置解析失败时用空 map 覆盖整文件 | 解析失败则中止、不写文件；只改 `mcpServers` / `mcp_servers` 子树 |
| P1-11 | 已修复 | 密钥靠 key 名子串抽取；`args` / URL 明文进库；`auth` 误伤 `author`；`headers[0]` 路径写不回；复制覆盖共享 keyring | 不把 `author` 当密钥；扫描 args 与 URL userinfo；路径支持 `[index]`；复制不覆盖已有库密钥；删库正文时清对应凭据 |
| P1-12 | 已修复 | `npx skills` 未钉版本；升级结果用请求列表冒充成功 | 已钉 `skills@1.3.7`，`--` 分隔名字，按 `Updated <name>` 判断成功 |
| P1-13 | 已修复 | 库里已有正文时去重会卸掉全部可写槽且不装回 | 保留第一个可写槽，删掉其余可写副本，再 `install_skill` 装回该槽 |
| P1-14 | 已修复 | `scan_mcp` 对每个库 server 重复解析客户端配置 | 每客户端解析一次，库视图复用已解析的 map；去掉已删除的 `list_mcp_diff` 出口 |
| P1-15 | 已修复 | profile / baseline / queue 非原子写；未知 TOML 键会丢；UNC `\\?\` 前缀处理错 | 同目录临时文件再改名；`extra` 保留未知键；`\\?\UNC\` 还原成 `\\server\share` |
| P1-16 | 已修复 | 搜索竞态、筛掉的勾选仍参与批量、忙碌时遮罩可关 | 请求代号；只提交可见勾选；忙碌时不关遮罩 |
| P1-17 | 已修复 | 库视图和安装目标只认 `slots[0]` | 按槽聚合；安装列出槽位 |
| P1-18 | 已修复 | 全局一条 error；Markdown 链接在 WebView 内导航；CSP 为空 | 同步与操作错误分开；系统浏览器打开链接；收紧 CSP |
| P2-19 | 已修复 | Git 模式没有远端配置 UI，顶栏仍有同步 | 可填 origin；不写 git 身份；没有远端时隐藏同步 |
| P2-20 | 已修复 | Agent/MCP 只能登记不能注销；自定义 id 用 `Date.now()` | `unregister_agent` / `unregister_mcp_client`；新 `custom-` id 由后端生成 |
| P2-21 | 已修复 | 批量多次 IPC；设置卸载工作台；打包双次前端构建 | Skill/MCP 批量命令；设置浮层、页面保持挂载；打包脚本不再单独 `npm run build` |
| P2-22 | 已修复 | 快捷键录制不全；检查更新不按勾选过滤 | 补键；失焦不取消；有勾选时只显示勾选范围内的可更新项 |
| P2-23 | 已修复 | MCP 只选一个时总会出现「同时从库删除」，库里没有正文时整次删除失败 | 仅库里有正文时显示该勾选 |
| P2-24 | 已修复（列表保持平铺） | 未使用的 `list_mcp_diff`、`library_names`、`compact`；`foldedByDefault` 界面不读 | 去掉死代码。列表仍按状态芯片平铺，不按 `foldedByDefault` 收成折叠分组（用户已改过平铺，审计回退已还原）。Skill 与 MCP 两套页面保持分开。`OpenPaths::portable_package` 仍在使用 |
