# 02: 保存一条提示词

**What to build:** 能新建和编辑一条提示词。分类默认是「通用」，一条只有一个分类，标签可以有多个。保存后它出现在列表里，正文用 LF 写在库中。

**Blocked by:** 01: 打开就看到空的提示词页

**Status:** wontfix

- [x] 新建时分类是「通用」，可以改成别的名字，也可以写多个标签
- [x] 保存后列表里能看到这条提示词的标题、分类和标签
- [x] 正文是 frontmatter 之后的文字，保存为 LF
- [x] 文件名来自标题，并去掉 Windows 不允许的字符以及首尾空格和句点
- [x] 同一目录标题撞名时文件名加数字后缀；之后只改标题，不改已有文件名
- [x] 编辑留在提示词页里，不另开窗口

## Comments

`save_prompt` / `read_prompt` 写在 `库/prompts/`。分类空着时落成「通用」，正文按 LF 保存，撞名加 `-2`，改标题不改文件名。编辑在提示词页内，用 CodeMirror 源码模式。对应单测已通过。前端 `npm run build` 已通过。

## v2 note

**Status override: wontfix** — 提示词/规则能力已被 `.scratch/v2` 取代并删除（见 `01-remove-prompts-rules.md` / ADR-0006）。
