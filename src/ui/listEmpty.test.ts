import assert from "node:assert/strict";
import { test } from "node:test";
import { listEmptyCopy, listEmptyKind } from "./listEmpty.ts";

test("loading never uses empty-library copy", () => {
  const kind = listEmptyKind({
    loading: true,
    itemCount: 0,
    visibleCount: 0,
    registeredCount: 0,
    kind: "skill-library",
  });
  assert.equal(kind, "loading");
  assert.equal(listEmptyCopy(kind)?.title, "读取中…");
});

test("empty library distinguishes no agents vs empty library", () => {
  assert.equal(
    listEmptyKind({
      loading: false,
      itemCount: 0,
      visibleCount: 0,
      registeredCount: 0,
      kind: "skill-library",
    }),
    "no-agents",
  );
  assert.equal(
    listEmptyKind({
      loading: false,
      itemCount: 0,
      visibleCount: 0,
      registeredCount: 2,
      kind: "skill-library",
    }),
    "empty-library",
  );
});
