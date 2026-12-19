import assert from "node:assert/strict";
import { test } from "node:test";
import { collectMcpInboxRows } from "./inboxCollect.ts";
import type { McpPage } from "./types.ts";

const page: McpPage = {
  clients: [
    {
      id: "cursor",
      displayName: "Cursor",
      configPath: "C:\\\\mcp.json",
      writable: true,
      format: "json",
      groups: [
        {
          source: "consistent",
          servers: [
            {
              name: "aligned",
              inLibrary: true,
              expectedAgents: [],
              expectedMachines: [],
              maskedDefinition: "{}",
            },
          ],
        },
        {
          source: "localOnly",
          servers: [
            {
              name: "local",
              inLibrary: false,
              expectedAgents: [],
              expectedMachines: [],
              maskedDefinition: "{}",
            },
          ],
        },
      ],
    },
  ],
  presetOffers: [],
  libraryServers: [],
};

test("MCP 全部待办 omits already-aligned servers", () => {
  const rows = collectMcpInboxRows(page, "all");
  assert.deepEqual(
    rows.map((row) => row.name),
    ["local"],
  );
});
