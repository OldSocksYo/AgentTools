Status: wontfix

# AgentTools 第一版

> **v2 note:** 提示词/规则相关目标已被 `.scratch/v2` 取代并删除（ADR-0006）。Skill 同步与 ADR-0001～0004 继续有效。

## Problem Statement

提示词散落在笔记里，要复制进对话时不好找，常用的也不会自己排到前面。规则和提示词混在一起时，打开程序的第一眼不是最常用的那个动作。各台电脑、各个 Agent 的 skill 目录各自一份，换工具或换电脑时只能手工拷目录，看不出哪一份才是正文，也看不出只是没装上、被人改过，还是工具自带的。两台 Windows 之间如果靠网盘按修改时间双向覆盖，会把不该覆盖的正文盖掉，也分不清「库和槽位内容不同」与「这台电脑和远端都改了同一个文件」。

## Solution

一个常驻 Windows 的程序，名字是 AgentTools，窗口左上角也写 AgentTools。打开或按下全局快捷键，都进入提示词页。提示词单独成模块，按分类筛选，复制次数高的排在前面，回车复制正文。规则在另一页，只供搜索、编辑和复制。Skill 按这台电脑登记的 Agent 查看，能复制、迁移、删除，也能收入库或按期望安装写回槽位；库是正文，槽位是安装或复制的结果。同步在设置里三选一：不同步、Git、WebDAV。界面只显示这台机器相对远端的状态。

## User Stories

1. As a person using AgentTools, I want the window title area to say AgentTools, so that the program name is the same everywhere I look.
2. As a person using AgentTools, I want opening the program to land on the 提示词 page, so that the most common job is already in front of me.
3. As a person using AgentTools, I want a global hotkey to open the same window on the 提示词 page, so that I can copy a 提示词 without hunting for the window.
4. As a person using AgentTools, I want closing the window to leave the process in the tray, so that the hotkey still works.
5. As a person using AgentTools, I want a tray command that quits the process, so that I can actually stop it.
6. As a person using AgentTools, I want a second launch to focus the existing window, so that I never get two copies of the program.
7. As a person using AgentTools, I want the first launch to use a 库 folder next to the program when I have not chosen one, so that I can start without picking a path.
8. As a person using AgentTools, I want to change the 库 folder later, so that I can put it where I sync it.
9. As a person using AgentTools, I want the machine name to start as the Windows computer name, so that 期望安装 can name this computer before I customize it.
10. As a person using AgentTools, I want to change the machine name, so that 期望安装 can say which computers should receive a skill.
11. As a person using AgentTools, I want the hotkey to stay unset until I record one, so that the program does not grab a combination I did not choose.
12. As a person using AgentTools, I want to record a hotkey by pressing the combination, so that I do not have to type key names.
13. As a person using AgentTools, I want 本机档案 to stay on this computer, so that another computer's paths never overwrite mine.
14. As a person using AgentTools, I want the 提示词 list to contain only 提示词, so that 规则 and skill never sit in that list.
15. As a person using AgentTools, I want to search 提示词 by title, 分类, 标签, and 正文, so that I can find one by any of those words.
16. As a person using AgentTools, I want 分类 chips to show 全部 and then every 分类 that at least one 提示词 uses, so that empty names do not clutter the row.
17. As a person using AgentTools, I want the visible 提示词 to sort by 复制次数 descending, then by title, so that the ones I copy most are at the top.
18. As a person using AgentTools, I want a 提示词 I have never copied to sort after ones I have copied, so that unused ones do not crowd the top.
19. As a person using AgentTools, I want choosing a 分类 to filter the list and still sort that subset by 复制次数, so that the common ones in that 分类 stay first.
20. As a person using AgentTools, I want the selected 提示词 to show its title, 分类, and 标签 beside the start of its 正文, so that I can tell what I am about to copy.
21. As a person using AgentTools, I want 复制正文 to put only the 正文 on the clipboard, so that frontmatter never lands in the chat.
22. As a person using AgentTools, I want Enter to copy the 正文 the same way as the button, so that the hotkey path stays on the keyboard.
23. As a person using AgentTools, I want a successful copy to add one to that 提示词's 复制次数, so that the next visit ranks it higher.
24. As a person using AgentTools, I want a failed copy not to change 复制次数, so that a miss does not count as use.
25. As a person using AgentTools, I want 复制次数 to sync with the 库, so that another computer shows the same order after sync.
26. As a person using AgentTools, I want copying not to rewrite the 提示词 file, so that a copy does not collide with an edit of the 正文.
27. As a person using AgentTools, I want to create a 提示词 with 分类 defaulting to 通用, so that a new one is never left without a 分类.
28. As a person using AgentTools, I want each 提示词 to have exactly one 分类, so that the chips stay a single choice.
29. As a person using AgentTools, I want to type a new 分类 name while editing, so that a project-specific name does not need a separate admin screen.
30. As a person using AgentTools, I want a 分类 to disappear from the chips once no 提示词 uses it, so that I do not manage an empty list.
31. As a person using AgentTools, I want several 标签 on one 提示词, so that I can search extra words without adding another 分类.
32. As a person using AgentTools, I want 标签 to affect search only, so that they never become a second row of chips.
33. As a person using AgentTools, I want to edit title, 分类, 标签, and 正文 in the same page, so that I do not open another window.
34. As a person using AgentTools, I want the editor to be source text, so that fenced code survives unchanged onto the clipboard.
35. As a person using AgentTools, I want saving to write LF line endings, so that two Windows machines do not look different.
36. As a person using AgentTools, I want the file name to come from the title, with Windows-forbidden characters removed, so that I can recognize the file in the folder.
37. As a person using AgentTools, I want a duplicate title in the same folder to get a numeric suffix, so that the second file still saves.
38. As a person using AgentTools, I want changing the title later to leave the existing file name alone, so that 复制次数 and links do not break.
39. As a person using AgentTools, I want to turn a 提示词 into a 规则 by moving it, so that the 正文 stays the same and it leaves the 提示词 list.
40. As a person using AgentTools, I want that move to drop the 复制次数, so that 规则 are not ranked as 提示词.
41. As a person using AgentTools, I want a 规则 page separate from 提示词, so that 规则 collection is not mixed into the fast path.
42. As a person using AgentTools, I want to search, edit, and copy a 规则 with the same source editor, so that copying a 规则 also puts only the 正文 on the clipboard.
43. As a person using AgentTools, I want the 规则 page to have no 分类 chips and no 复制次数 ordering, so that 规则 stay a plain list.
44. As a person using AgentTools, I want copying a 规则 not to record 复制次数, so that the counts file stays about 提示词 only.
45. As a person using AgentTools, I want 规则 not to be installed into a 槽位, so that first version only copies them.
46. As a person using AgentTools, I want experience notes kept out of AgentTools, so that this program does not become a second notes app.
47. As a person using AgentTools, I want the skill page to list only Agents registered on this computer, so that tools I do not have do not appear.
48. As a person using AgentTools, I want a preset Agent whose directory is missing or empty to stay unregistered until I add it, so that an empty folder does not create a column.
49. As a person using AgentTools, I want to register a custom Agent by name, directory, and whether it is writable, so that a tool without a preset still fits.
50. As a person using AgentTools, I want an Agent with one 槽位 to open that directory when I pick the Agent, so that the common case is one click.
51. As a person using AgentTools, I want extra 槽位 listed under that Agent, so that one tool with two directories does not look like two tools.
52. As a person using AgentTools, I want Cursor's registration to say it 也会读取 the 通用 Agent 槽位, so that I remember both directories are loaded together.
53. As a person using AgentTools, I want the same skill name in two 槽位 that one Agent 也会读取 to be marked, so that I see the collision instead of wondering which file wins.
54. As a person using AgentTools, I want each skill labeled 库内安装, 只在本机, or 外部, so that I know whether the 库 has the 正文.
55. As a person using AgentTools, I want 外部 skills folded by default, so that bundled skills do not bury mine.
56. As a person using AgentTools, I want 只在本机 skills folded by default, so that a large foreign set does not bury the ones tied to the 库.
57. As a person using AgentTools, I want to filter the current 槽位 by name, so that I can find one skill among many.
58. As a person using AgentTools, I want the selected skill to show where it stands in the 库 and in every registered Agent, so that I see 一致, 未安装, 有改动, 只在本机, or 外部 without opening every directory.
59. As a person using AgentTools, I want opening the skill page to scan and not write, so that a missing install stays 未安装 until I choose 安装.
60. As a person using AgentTools, I want 有改动 to list the files whose hashes differ, so that I know what I am about to replace.
61. As a person using AgentTools, I want opening one differing file to show 库 source on the left and the 槽位 source on the right, so that I can read both before deciding.
62. As a person using AgentTools, I want 用库覆盖 and 采纳 placed under that diff as equal actions, so that the page does not pick a direction for me.
63. As a person using AgentTools, I want 用库覆盖 to replace the 槽位 with the 库 正文, so that the directory matches the 库 again.
64. As a person using AgentTools, I want 采纳 to replace the 库 正文 with the 槽位 contents, so that this computer's copy becomes the one that counts.
65. As a person using AgentTools, I want 收入库 on a 只在本机 skill to make that directory the 正文, so that I can install it elsewhere later.
66. As a person using AgentTools, I want 收入库 to require one skill at a time, so that I do not swallow a whole upstream set by accident.
67. As a person using AgentTools, I want 收入库 to ask which registered Agents should be in 期望安装, with the current Agent already checked, so that the toml matches what I just decided.
68. As a person using AgentTools, I want to change 期望安装 later from that skill's detail, so that I do not hand-edit the file.
69. As a person using AgentTools, I want 安装 to write the 库 正文 into the 槽位 only when I ask, so that deleting a copy on one computer stays deleted.
70. As a person using AgentTools, I want 安装 to write a temporary directory and then rename it, so that an Agent never reads a half-written skill.
71. As a person using AgentTools, I want a locked file during 安装 to keep the temporary directory and tell me, so that the partial result is not thrown away.
72. As a person using AgentTools, I want to copy a skill to another Agent's 槽位 and keep the source, so that both tools have it.
73. As a person using AgentTools, I want the copy action to name the other Agent when there is only one, so that I do not open a picker for a single choice.
74. As a person using AgentTools, I want a copy onto an existing different hash to show the same diff and wait, so that I do not overwrite blindly.
75. As a person using AgentTools, I want a copied directory to be judged against the 库 again, so that an 外部 skill copied out becomes 只在本机 or 一致 by its bytes, not by the old label.
76. As a person using AgentTools, I want 迁移 to delete the source only after the copy succeeds, so that a failed copy does not lose the only directory.
77. As a person using AgentTools, I want 删除 to remove the 槽位 copy and leave the 库 正文, so that I can uninstall without losing the original.
78. As a person using AgentTools, I want 同时从库删除 only when a single selected skill actually has 正文 in the 库, so that I cannot tick it by habit on an 外部 skill.
79. As a person using AgentTools, I want a warning when I delete the last copy and the 库 has no 正文, so that I know it will be gone.
80. As a person using AgentTools, I want 外部 migrate or delete to ask again, so that I know a later tool update may restore or overwrite that directory.
81. As a person using AgentTools, I want multi-select to apply only to 复制, 迁移, and 删除, so that 收入库, 用库覆盖, and 采纳 stay one skill at a time.
82. As a person using AgentTools, I want a skill named in a lock file to show as 外部, so that CLI-installed skills are not offered as my 正文.
83. As a person using AgentTools, I want the lock file's own hash ignored when comparing content, so that a different algorithm does not look like 有改动.
84. As a person using AgentTools, I want project skills and bundled editor skills left out of the default scan, so that the list is the user directories I registered.
85. As a person using AgentTools, I want the header to show only this computer's sync state, so that I never see another computer's progress.
86. As a person using AgentTools, I want the sync states to be 不同步, 已对齐, a pending-send count, 冲突, 离线, or 因限流暂停, so that 有改动 is never confused with 冲突.
87. As a person using AgentTools, I want clicking that status to open settings, so that I can change 同步方式 where the explanation sits.
88. As a person using AgentTools, I want exactly one of 不同步, Git, or WebDAV at a time, so that two writers never share the folder.
89. As a person using AgentTools, I want 不同步 to keep the program off the network, so that the 库 stays local until I opt in.
90. As a person using AgentTools, I want a save to wait about 30 seconds before sync, so that a burst of edits becomes one transfer.
91. As a person using AgentTools, I want opening the program to reconcile once, so that I see 冲突 or 已对齐 without pressing a sync button.
92. As a person using AgentTools, I want Git to use the git already on the machine and the system credential manager, so that AgentTools does not store a password.
93. As a person using AgentTools, I want Git to refuse to invent a committer identity, so that my git config stays untouched.
94. As a person using AgentTools, I want Git on open to commit local edits, pull, then push if something is unpushed, so that the folder stays one repository.
95. As a person using AgentTools, I want a Git 冲突 left in the 库 for me to open, and further pushes paused until I finish, so that a conflict is not pushed away.
96. As a person using AgentTools, I want WebDAV credentials' password in the system store, not on screen, so that the settings page never shows the secret.
97. As a person using AgentTools, I want WebDAV to upload, download, or skip each file from the local hash, the remembered hash, and the remote ETag, so that unchanged files are not transferred.
98. As a person using AgentTools, I want both sides of a normal file changing to keep my file and store the remote bytes as a 冲突 copy, so that neither side is overwritten.
99. As a person using AgentTools, I want an incomplete directory listing to allow upload and download but no deletes, so that a short page never deletes the rest of the 库.
100. As a person using AgentTools, I want WebDAV to send one request at a time and pause near the chosen quota or on 503, so that a free account is not banned.
101. As a person using AgentTools, I want a paused WebDAV queue to resume later from where it stopped, so that I do not restart the whole 库.
102. As a person using AgentTools, I want 复制次数, when both computers changed them, to add the extra counts since the last aligned numbers, so that both computers' copies survive.
103. As a person using AgentTools, I want that addition not to apply to 提示词 正文, so that a real edit still becomes a 冲突 I resolve by hand.
104. As a person using AgentTools, I want a 提示词 that no longer exists to lose its 复制次数 after that merge, so that deleted items do not rank forever.
105. As a person using AgentTools, I want the search index to be rebuildable from the 库, so that deleting it never loses a 提示词 or a 规则.
106. As a person using AgentTools, I want 期望安装 to name Agent ids and optional machine names, never absolute paths, so that the same 库 works on two computers.
107. As a person using AgentTools, I want a skill with no machine list to count as 期望安装 on every computer that registered that Agent, so that I do not repeat myself for each PC.
108. As a person using AgentTools, I want hashes to ignore line-ending and path-separator differences, so that two Windows copies of the same 正文 stay 一致.

## Implementation Decisions

- The program is a Tauri shell. Rust owns scanning, hashing, copying directories, the hotkey, the tray, and sync. The window is web UI. The editor is CodeMirror in source mode. This follows ADR-0001. Slint is not used.
- The 库 is the 正文. Agent directories are installs or copies. Day-to-day edits of a skill that should travel go into the 库, then 安装. 采纳 is the only way a 槽位 replaces the 正文. This follows ADR-0002.
- 本机档案 lives in the OS config directory for AgentTools: machine name, hotkey, 库 path, registered Agents and 槽位 absolute paths, 同步方式, the search index, and the WebDAV baseline plus queue. It is not inside the 库. This follows ADR-0003. The default 库 path is a `data` directory beside the program until the person changes it.
- 同步方式 is exactly one of 不同步, Git, or WebDAV. The header shows only this machine. This follows ADR-0004. In-app WebDAV must not use a folder a cloud-drive client is also writing. Git and WebDAV must not be pointed at the same folder together.
- One seam, agreed for tests: the use-case surface the window calls. The window does not scan, hash, or sync on its own. It sends intents and renders what comes back.
- That surface covers: choose or create the 库; read and update 本机档案; register and remove Agents and 槽位; list, search, read, save, and copy 提示词; list, search, read, save, and copy 规则; move a 提示词 to 规则; scan 槽位; run 复制, 迁移, 删除, 收入库, 安装, 用库覆盖, and 采纳; read a diff; read and set 期望安装; read sync status; run the open reconcile and the idle sync.
- 提示词 frontmatter is title, exactly one category, and tags. The 正文 is everything after that frontmatter. 规则 frontmatter is title and tags only. Kind is the directory, not a field. Saving writes LF. The clipboard receives the 正文 only.
- A new 提示词 file name is the title with `\ / : * ? " < > |` and leading or trailing spaces and dots removed. A clash in the same directory appends `-2`, `-3`, and so on. A later title edit does not rename the file.
- 复制次数 live in one file at the 库 root, `prompt-counts.toml`, keyed by the 提示词 file name. Missing key means 0. Copy success increments that key. Deleting a 提示词 or moving it to 规则 removes the key. The file is not a 提示词 and does not appear in the list.
- When both sides change `prompt-counts.toml`, do not keep a 冲突 copy and do not open it in the editor. New count for each key is local + remote − the count at last alignment. Git uses the merge-base version as that baseline. WebDAV stores the last aligned contents of this file in 本机档案. After the sum, drop keys whose 提示词 is gone, write the file back, and treat it as aligned. This follows ADR-0005. Every other file still uses the ordinary 冲突 rules.
- 分类 values are whatever 提示词 currently use. There is no separate category catalog. A new 提示词 starts as 通用. Chips are 全部, then each 分类 that has at least one 提示词.
- 期望安装 is a list of skill name, Agent ids, and optional machine names. No absolute paths. Empty machine list means every computer that registered that Agent. 收入库 writes it with the current Agent checked. Later edits happen from the skill detail.
- Preset data, not compiled-in product logic, supplies Cursor, Claude Code, Codex, and 通用 Agent with their usual default directories. Cursor 也会读取 the 通用 Agent 槽位. First launch offers registration only for preset directories that already contain something. Anything else is a custom Agent. Project skills, the editor's bundled skills, and plugin caches are not in the default scan.
- A name present in the 槽位's skill lock file is 外部. The lock file's folder hash is never compared to the content hash.
- Content hash: normalize newlines to LF, relative paths with `/`, sort paths, then hash. Ignore `__pycache__`, `.git`, `.DS_Store`, and `Thumbs.db`.
- 安装 and the other directory writes go to a temporary directory, then rename into place. If a file is locked, keep the temporary directory and report it.
- Scan on open and when the skill page is shown. Scan never writes a 槽位.
- Multi-select exists only for 复制, 迁移, and 删除.
- Diff is in-page: the names of files whose hashes differ, then left = 库 source and right = 槽位 source for the file the person opens. 用库覆盖 and 采纳 sit under that diff. The same block is used when 复制 finds the same name with a different hash. No external diff tool.
- Sync waits 30 seconds after a 库 save, and also reconciles once when the program opens. There is no sync button.
- Git uses the machine's `git` and the system credential helper. If the 库 is not a repository yet, initialize it there. Do not set git user name or email. If those are missing, stop and say so. On open: commit if dirty, pull, push if ahead. Idle save commits and pushes. Commit subject is the prefix `AgentTools` plus the local time. A 冲突 pauses later pushes. `prompt-counts.toml` is merged by the addition rule instead.
- WebDAV stores the address and account in 本机档案 and the password in the system credential store. Compare the current local hash, the baseline hash, and the current remote ETag. Same hash and ETag: skip. Only local changed: upload. Only remote changed: download. Both changed: keep local, save remote as a sibling 冲突 copy. New local and absent from baseline: upload. After a complete listing, remote exists and both baseline and local lack it: download. Local deleted and remote unchanged: delete remote. Remote deleted and local unchanged: delete local. One side deleted and the other changed: 冲突, do not delete. Listing is paged until a short page. Jianguoyun pages hold at most 750 entries; any failed page means the listing is incomplete, so upload and download may continue and deletes must not. Concurrency is 1. The person picks the free tier (600 requests per 30 minutes) or the paid tier (1500). At 90% of that budget, or on HTTP 503, pause and keep the queue in 本机档案. The 冲突 copy's name inserts `.conflict-<machine>-<local time>` before the extension. While any 冲突 copy remains, status is 冲突. Deleting the copy after the person has merged by hand is what clears it. The program does not auto-merge ordinary files.
- Header status is 不同步 when that mode is selected. Otherwise it is 已对齐, a pending count, 冲突, 离线, or 因限流暂停. 有改动 never appears in the header.
- The search index is SQLite in 本机档案 for 提示词 and 规则 full text. Deleting it rebuilds from the 库.
- The editor highlights Markdown, and supports undo and find. No preview, images, uploads, collaboration, or plugins.

## Testing Decisions

- One seam: the use-case surface the window will call. A good test drives one of those actions and checks only what the person can observe: files in the 库, files in 本机档案, files in 槽位 directories, and the lists and statuses returned (分类 filter, 复制次数 order, per-place skill status, sync status).
- Do not test through a browser, a real hotkey, the tray, CodeMirror keystrokes, a real `git` binary, or a real WebDAV server. Sync tests use a fake remote behind the same surface.
- There is no existing test suite. This seam is the first one. Do not add a second seam for hashes, the index, or the window markup. Those are reached only through the use-case surface.
- Hash stability, 复制次数 addition, 安装's temp-then-rename, incomplete listings refusing deletes, and "scan does not write" are all asserted from that surface, not from internal helpers.

## Out of Scope

- Experience notes, a notes directory, or packing notes together with a 规则.
- Writing 规则 into an Agent product's settings. 规则 are copied only.
- Project-level skills and pointing the program at a repository.
- More than one 库.
- Importing SkillHub.
- Linux and macOS.
- Template variables in 提示词.
- Preview, WYSIWYG, images, or collaboration in the editor.
- Auto-install when the program opens or when a scan sees 未安装.
- A separate screen for managing 分类 names.
- Showing another computer's live sync progress.
- Comparing the lock file's folder hash with the content hash.

## Further Notes

- Vocabulary is the repo glossary. 有改动 is 库 versus 槽位. 冲突 is this computer versus the remote. They are not interchangeable.
- ADRs 0001 through 0005 are in force. This spec does not reopen them.
- The first-version presets are data: Cursor, Claude Code, Codex, and 通用 Agent. On this person's current computer, Codex is absent and Claude Code's directory is empty, so a first launch here registers neither until they have content or the person adds them by hand.
