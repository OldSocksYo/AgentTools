Status: ready-for-human

# 02 — Phase B: Skill 信息架构与 UI

**Spec:** `.scratch/v2/spec.md` Phase B  
**Blocked by:** 01

## What to build

Skill 为唯一主工作台：三栏布局、库视图、批量条、设置迁出登记表单、视觉改版；MCP Tab 可占位。

## Checklist

- [x] 顶栏：Skill | MCP（占位可）| 同步状态 · 设置
- [x] 三栏：侧栏（库 + Agent 树）/ 列表 / 详情；危险确认用抽屉
- [x] 库视图 + 状态汇总；主操作随状态露出
- [x] 登记 Agent 迁设置或折叠；拆分臃肿 `SkillsPage.tsx`
- [x] 中性冷灰视觉；状态标签；热键聚焦搜索
- [x] 日常安装/迁移/删除/diff 可完成

## Comments

- 2026-12-03: Phase B 完成。拆分 `src/skills/*`；MCP Tab 占位；Agent 登记迁入设置；死 prompt CSS 已清。未 commit。
