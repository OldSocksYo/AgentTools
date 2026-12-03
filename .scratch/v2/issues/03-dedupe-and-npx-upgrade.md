Status: ready-for-human

# 03 — Phase C: 去重 + npx skills 升级

**Spec:** `.scratch/v2/spec.md` Phase C  
**Blocked by:** 02

## What to build

跨槽去重；对锁文件跟踪的外部 skill 接入 `npx skills check/update`；状态「可升级」与「有改动」文案分离。

## Checklist

- [x] 发现同名/同哈希重复；批量清理动作 + 确认
- [x] 识别 skills-lock / 全局 `.skill-lock.json`；展示可升级
- [x] 调用 `npx skills check` 与 `update … -g -y`；无 npx 时报错友好；不默认 bypass-audit
- [x] 升级后重扫；库内同名时询问是否采纳
- [x] 验收：升级闭环 + 去重清理可用

## Comments

- Phase C implemented: `dedupe` + `skills_cli` (injectable FakeCli), Tauri commands, UI filters/batch actions, `upgradable` status separate from `modified`.
- Cleanup action currently targets **name** duplicates (keep library / import-then-remove extras). Same-hash different-name groups are listed for discovery; dedicated hash-merge cleanup not added.
- `npx skills check -g` text/`--json` parsing; warnings surfaced in detail pane.
