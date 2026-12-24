import assert from "node:assert/strict";
import { test } from "node:test";
import { shortPath, shortPaths } from "./shortPath.ts";

test("shortPath keeps last two segments by default", () => {
  assert.equal(
    shortPath("C:/Users/yong/stores/u111/files/skills"),
    "…/files/skills",
  );
});

test("shortPaths grows tails until labels differ", () => {
  const a = "C:/stores/u111/files/skills";
  const b = "C:/stores/u222/files/skills";
  const labels = shortPaths([a, b]);
  assert.equal(labels.get(a), "…/u111/files/skills");
  assert.equal(labels.get(b), "…/u222/files/skills");
  assert.notEqual(labels.get(a), labels.get(b));
});

test("shortPaths leaves already-distinct two-segment tails alone", () => {
  const a = "C:/home/.agents/skills";
  const b = "C:/home/.claude/skills";
  const labels = shortPaths([a, b]);
  assert.equal(labels.get(a), "…/.agents/skills");
  assert.equal(labels.get(b), "…/.claude/skills");
});

test("shortPath returns the original when short enough", () => {
  assert.equal(shortPath("D:/skills"), "D:/skills");
});
