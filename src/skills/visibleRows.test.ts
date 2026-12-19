import assert from "node:assert/strict";
import { test } from "node:test";
import { agentSkillVisible, libraryRowVisible } from "./visibleRows.ts";

const none = { has: () => false };

test("library Ctrl+A filter respects scope/purpose, not only name and status", () => {
  const project = {
    name: "proj-skill",
    description: "",
    summarySource: "consistent",
    scope: "project",
  };
  const global = {
    name: "global-skill",
    description: "",
    summarySource: "consistent",
    scope: "global",
  };
  assert.equal(libraryRowVisible(project, "", "all", "project", none), true);
  assert.equal(libraryRowVisible(global, "", "all", "project", none), false);
  assert.equal(libraryRowVisible(project, "", "all", "all", none), true);
});

test("agent visible filter also applies scope", () => {
  const skill = {
    name: "demo",
    description: "",
    inLibrary: true,
    scope: "temp",
  };
  assert.equal(agentSkillVisible(skill, "consistent", "", "all", "temp", none), true);
  assert.equal(agentSkillVisible(skill, "consistent", "", "all", "project", none), false);
});
