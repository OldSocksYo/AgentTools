# 04: 按分类筛选并搜索

**What to build:** 提示词页可以用分类缩小列表，也可以按标题、分类、标签和正文搜索。筛完之后仍然是次数高的在前。标签只帮助搜索，不会变成另一排分类。

**Blocked by:** 03: 复制正文并按复制次数排序

**Status:** wontfix

- [x] 分类一排先是「全部」，然后是至少有一条提示词在用的分类
- [x] 选中一个分类后，只剩这一类，并且仍按复制次数排序
- [x] 搜索匹配标题、分类、标签和正文
- [x] 在编辑里输入一个新分类名就能用；没有任何提示词再用的分类不再出现
- [x] 标签不会出现在分类那一排

## Comments

`list_prompts` 返回分类 chips 和筛选后的列表，顺序仍是次数再标题。搜索索引在本机档案的 SQLite，删掉后按库重建。标签不进分类那一排。`cargo test -p agenttools-core` 43 通过。

## v2 note

**Status override: wontfix** — 提示词/规则能力已被 `.scratch/v2` 取代并删除（见 `01-remove-prompts-rules.md` / ADR-0006）。
