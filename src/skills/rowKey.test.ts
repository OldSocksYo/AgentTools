import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  globalSearchSkillWhere,
  installTargetForClickedRow,
  libraryInstallReveal,
  parseSkillRowKey,
  sameOpenSkillRow,
  skillFolderPath,
  skillInstallTarget,
  skillRowKey,
} from "./rowKey.ts";

test("same skill name in two directories gets distinct selection keys", () => {
  const a = skillRowKey("demo", "C:\\\\slots\\\\one");
  const b = skillRowKey("demo", "C:\\\\slots\\\\two");
  assert.notEqual(a, b);
  assert.deepEqual(parseSkillRowKey(a), { name: "demo", slotPath: "C:\\\\slots\\\\one" });
  assert.deepEqual(parseSkillRowKey(b), { name: "demo", slotPath: "C:\\\\slots\\\\two" });
});

test("row install targets the clicked skill, not a previously selected one", () => {
  const selected = { name: "alpha", slotPath: "C:\\\\slots\\\\a" };
  const clicked = { name: "beta", slotPath: "C:\\\\slots\\\\b" };
  const target = skillInstallTarget(clicked, selected.slotPath);
  assert.deepEqual(target, { slotPath: "C:\\\\slots\\\\b", skillName: "beta" });
  assert.notEqual(target?.skillName, selected.name);
});

test("row click install ignores the previously selected skill even when fallback is that slot", () => {
  const selected = { name: "alpha", slotPath: "C:\\\\slots\\\\a" };
  const clicked = { name: "beta", slotPath: "C:\\\\slots\\\\b" };
  const target = installTargetForClickedRow(clicked, selected, selected.slotPath);
  assert.deepEqual(target, { slotPath: "C:\\\\slots\\\\b", skillName: "beta" });
  assert.notEqual(target?.skillName, selected.name);
  assert.notEqual(target?.slotPath, selected.slotPath);
});

test("row install falls back to the open slot when the row has no slotPath", () => {
  assert.deepEqual(skillInstallTarget({ name: "beta" }, "C:\\\\slots\\\\open"), {
    slotPath: "C:\\\\slots\\\\open",
    skillName: "beta",
  });
  assert.equal(skillInstallTarget({ name: "beta" }, null), null);
});

test("SkillsPage row install click handler uses the clicked row, not selectedSkill", () => {
  const page = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../SkillsPage.tsx"),
    "utf8",
  );
  const start = page.indexOf("async function installClickedSkill");
  const end = page.indexOf("async function overwriteSelected");
  assert.ok(start >= 0 && end > start, "installClickedSkill should sit above overwriteSelected");
  const clickFn = page.slice(start, end);
  assert.match(clickFn, /installTargetForClickedRow\(\s*skill/);
  assert.match(clickFn, /installSkillAt\(target\.skillName, target\.slotPath/);
  assert.doesNotMatch(clickFn, /installTargetForClickedRow\(\s*selectedSkill/);
  assert.doesNotMatch(clickFn, /installSkillAt\(\s*selectedSkill/);
});

test("single-skill reveal path is the skill folder, not only the slot root", () => {
  assert.equal(
    skillFolderPath("C:\\\\slots\\\\one", "demo"),
    "C:\\\\slots\\\\one\\demo",
  );
  assert.deepEqual(
    libraryInstallReveal([{ skillName: "demo", slotPath: "C:\\\\slots\\\\one" }]),
    {
      path: "C:\\\\slots\\\\one\\demo",
      lead: "可以打开刚才安装的技能目录。",
    },
  );
});

test("multi-skill library install reveal opens a labeled slot root", () => {
  const reveal = libraryInstallReveal([
    { skillName: "alpha", slotPath: "C:\\\\slots\\\\one" },
    { skillName: "beta", slotPath: "C:\\\\slots\\\\one" },
  ]);
  assert.equal(reveal?.path, "C:\\\\slots\\\\one");
  assert.match(reveal?.lead ?? "", /技能根目录/);
});

test("clicking the open skill row matches that drawer skill", () => {
  assert.equal(
    sameOpenSkillRow({ name: "demo", slotPath: "C:\\slots\\one" }, { name: "demo" }),
    true,
  );
  assert.equal(
    sameOpenSkillRow(
      { name: "demo", slotPath: "C:\\slots\\one" },
      { name: "demo", slotPath: "C:\\slots\\two" },
    ),
    false,
  );
  assert.equal(sameOpenSkillRow({ name: "demo" }, { name: "other" }), false);
});

test("global search subtitle includes the directory when one Agent has the same skill twice", () => {
  assert.equal(
    globalSearchSkillWhere("Cursor", 2, "…/slots/one"),
    "Cursor · …/slots/one",
  );
  assert.equal(
    globalSearchSkillWhere("Cursor", 1, "…/slots/one"),
    "Cursor",
  );
});
