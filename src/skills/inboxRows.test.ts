import assert from "node:assert/strict";
import { test } from "node:test";
import { collectSkillInboxRows } from "./inboxCollect.ts";
import type { SkillPage } from "./types.ts";

const page: SkillPage = {
  agents: [
    {
      id: "cursor",
      displayName: "Cursor",
      alsoReadsNote: null,
      slots: [
        {
          path: "C:\\\\skills",
          writable: true,
          lockRepair: null,
          groups: [
            {
              source: "consistent",
              skills: [
                {
                  name: "aligned",
                  alsoReadCollision: false,
                  inLibrary: true,
                  expectedAgents: [],
                  expectedMachines: [],
                  scope: "global",
                  scopeProject: "",
                  scopeNote: "",
                  scopeExpires: "",
                },
              ],
            },
            {
              source: "modified",
              skills: [
                {
                  name: "changed",
                  alsoReadCollision: false,
                  inLibrary: true,
                  expectedAgents: [],
                  expectedMachines: [],
                  scope: "global",
                  scopeProject: "",
                  scopeNote: "",
                  scopeExpires: "",
                },
              ],
            },
          ],
        },
      ],
    },
  ],
  presetOffers: [],
};

test("全部待办 omits already-aligned skills", () => {
  const rows = collectSkillInboxRows(page, "all");
  assert.deepEqual(
    rows.map((row) => row.name),
    ["changed"],
  );
});
