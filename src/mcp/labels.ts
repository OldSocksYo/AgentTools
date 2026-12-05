import type { McpStatusFilter } from "./types";

export function sourceLabel(source: string): string {
  if (source === "localOnly") {
    return "只在本机";
  }
  if (source === "notInstalled") {
    return "未安装";
  }
  if (source === "consistent") {
    return "一致";
  }
  if (source === "modified") {
    return "有改动";
  }
  return source;
}

export function sourceTone(source: string): string {
  switch (source) {
    case "consistent":
      return "ok";
    case "notInstalled":
      return "miss";
    case "modified":
      return "warn";
    case "localOnly":
      return "local";
    default:
      return "neutral";
  }
}

export const MCP_STATUS_FILTER_OPTIONS: { id: McpStatusFilter; label: string }[] = [
  { id: "all", label: "全部状态" },
  { id: "consistent", label: "一致" },
  { id: "modified", label: "有改动" },
  { id: "localOnly", label: "只在本机" },
  { id: "notInstalled", label: "未安装" },
];

/** Library-row chip from expected client ids. */
export function expectedScopeChip(
  expectedIds: string[],
  resolveName: (id: string) => string,
): { label: string; tone: string; title: string } {
  if (expectedIds.length === 0) {
    return {
      label: "未设期望",
      tone: "neutral",
      title: "还没有勾选期望安装的客户端",
    };
  }
  const names = expectedIds.map(resolveName);
  const label =
    names.length <= 2 ? names.join(" · ") : `${names[0]} 等${names.length}个`;
  return {
    label,
    tone: names.length === 1 ? "scope-agent" : "scope-multi",
    title: `期望安装：${names.join("、")}`,
  };
}
