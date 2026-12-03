# 01: 打开就看到空的提示词页

**What to build:** 打开程序就落在提示词页，左上角写着 AgentTools，列表是空的。第一次打开时库和本机档案已经备好，机器名是这台电脑的计算机名。

**Blocked by:** None (can start immediately)

**Status:** wontfix

- [x] 窗口左上角是 AgentTools，当前页是提示词
- [x] 还没有选过库时，使用程序旁边的默认库目录，并把它记进本机档案
- [x] 本机档案里的机器名默认是 Windows 计算机名
- [x] 提示词列表为空
- [x] 通过窗口会调用的用例能看到空列表、库目录和本机档案，而不必打开浏览器

## Comments

用例 `open_app` 在 `agenttools-core`。第一次打开会创建程序旁边的 `data` 并把绝对路径和 Windows 计算机名写入 `%APPDATA%\AgentTools\profile.toml`。窗口标题和提示词页在 Tauri 外壳里。`cargo test -p agenttools-core` 已通过其中的打开用例。

## v2 note

**Status override: wontfix** — 提示词/规则能力已被 `.scratch/v2` 取代并删除（见 `01-remove-prompts-rules.md` / ADR-0006）。
