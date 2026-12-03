# 05: 规则单独一页

**What to build:** 规则有自己的一页，可以搜索、编辑和复制正文。这一页没有分类，也不按复制次数排序。把一条提示词收成规则后，它从提示词列表消失，次数也去掉。规则不会装进任何槽位。

**Blocked by:** 03: 复制正文并按复制次数排序

**Status:** wontfix

- [x] 顶栏能进入规则页，规则不出现在提示词列表里
- [x] 规则可以搜索、编辑、保存，复制时剪贴板只有正文
- [x] 规则页没有分类筛选，复制规则不增加复制次数
- [x] 把提示词收成规则后，正文不变，提示词列表里没有它，对应次数被去掉
- [x] 没有任何动作把规则写进槽位

## Comments

规则在 `{library}/rules/`，顶栏进入 `RulesPage`。复制只放正文且不改 `prompt-counts.toml`。收成规则后提示词消失、次数字段删除、正文保留。没有把规则写入槽位的用例。`cargo test -p agenttools-core` 报 24 通过。

## v2 note

**Status override: wontfix** — 提示词/规则能力已被 `.scratch/v2` 取代并删除（见 `01-remove-prompts-rules.md` / ADR-0006）。
