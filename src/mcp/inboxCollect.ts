import type { McpPage, McpStatusFilter } from "./types";

export type McpInboxRow = {
  key: string;
  name: string;
  clientId: string;
  clientName: string;
  source: string;
  secretsMissing: boolean;
};

const TODO_SOURCES = new Set(["notInstalled", "modified", "localOnly"]);

export function collectMcpInboxRows(
  page: McpPage | null,
  filter: McpStatusFilter | "all",
): McpInboxRow[] {
  const rows: McpInboxRow[] = [];
  for (const client of page?.clients ?? []) {
    for (const group of client.groups) {
      for (const server of group.servers) {
        if (filter === "secretsMissing") {
          if (!server.secretsMissing) {
            continue;
          }
        } else if (filter === "ignored") {
          if (!server.ignored) {
            continue;
          }
        } else if (filter === "localOnly") {
          if (group.source !== "localOnly" || server.ignored) {
            continue;
          }
        } else if (filter === "all") {
          if (server.ignored && group.source === "localOnly") {
            continue;
          }
          if (!server.secretsMissing && !TODO_SOURCES.has(group.source)) {
            continue;
          }
        } else if (group.source !== filter) {
          continue;
        }
        rows.push({
          key: `${client.id}\0${server.name}`,
          name: server.name,
          clientId: client.id,
          clientName: client.displayName,
          source: group.source,
          secretsMissing: Boolean(server.secretsMissing),
        });
      }
    }
  }
  rows.sort((a, b) => a.name.localeCompare(b.name) || a.clientName.localeCompare(b.clientName));
  return rows;
}

export function mcpInboxItems(
  page: McpPage | null,
): { id: McpStatusFilter; label: string; count: number }[] {
  const ids: { id: McpStatusFilter; label: string }[] = [
    { id: "notInstalled", label: "未安装" },
    { id: "modified", label: "有改动" },
    { id: "localOnly", label: "未入库" },
    { id: "secretsMissing", label: "缺密钥" },
  ];
  return ids
    .map((item) => ({ ...item, count: collectMcpInboxRows(page, item.id).length }))
    .filter((item) => item.count > 0);
}
