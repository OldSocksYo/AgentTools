import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveConflictRevealPath } from "./conflictPath.ts";

test("relative git conflict path is resolved against the library root", () => {
  assert.equal(
    resolveConflictRevealPath("D:\\lib", "skills/clash/SKILL.md"),
    "D:\\lib\\skills\\clash\\SKILL.md",
  );
});

test("already absolute conflict paths stay unchanged", () => {
  assert.equal(
    resolveConflictRevealPath("D:\\lib", "D:\\lib\\skills\\clash\\SKILL.md"),
    "D:\\lib\\skills\\clash\\SKILL.md",
  );
});
