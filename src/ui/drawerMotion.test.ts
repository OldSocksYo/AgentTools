import assert from "node:assert/strict";
import { test } from "node:test";
import { DRAWER_MOTION_MS, drawerMotionMs } from "./useDrawerMotion.ts";

test("reduced motion skips the drawer slide", () => {
  assert.equal(drawerMotionMs(true), 0);
  assert.equal(drawerMotionMs(false), DRAWER_MOTION_MS);
  assert.ok(DRAWER_MOTION_MS >= 300);
});
