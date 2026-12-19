import assert from "node:assert/strict";
import { test } from "node:test";
import { remainingCopyTargetIds } from "./copyTargets.ts";

test("copy continues remaining targets after the conflicted client", () => {
  assert.deepEqual(remainingCopyTargetIds(["a", "b", "c"], "a"), ["b", "c"]);
  assert.deepEqual(remainingCopyTargetIds(["a", "b", "c"], "b"), ["c"]);
  assert.deepEqual(remainingCopyTargetIds(["a", "b", "c"], "c"), []);
});
