import type { McpStatusFilter } from "./types";

export function sourceLabel(source: string): string {
  if (source === "localOnly") {
    return "未入库";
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
  if (source === "libraryOnly") {
    return "仅在库中";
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
  { id: "localOnly", label: "未入库" },
  { id: "ignored", label: "已忽略" },
  { id: "notInstalled", label: "未安装" },
];

/** Library-row chip from expected client ids. Hidden when unset. */
export function expectedScopeChip(
  expectedIds: string[],
  resolveName: (id: string) => string,
): { label: string; tone: string; title: string } | null {
  if (expectedIds.length === 0) {
    return null;
  }
  const names = expectedIds.map(resolveName);
  const label =
    names.length <= 2 ? names.join(" · ") : `${names[0]} 等${names.length}个`;
  return {
    label,
    tone: names.length === 1 ? "scope-agent" : "scope-multi",
    title: `安装目标：${names.join("、")}`,
  };
}

/** List-row status word. Always shown so status is readable without color. */
export function sourceStatusChip(
  source: string,
): { label: string; tone: string } {
  return {
    label: sourceLabel(source),
    tone: sourceTone(source),
  };
}

export function primaryActionLabel(source: string): string | null {
  switch (source) {
    case "notInstalled":
      return "安装";
    case "localOnly":
      return "收入库";
    case "modified":
      return "差异";
    default:
      return null;
  }
}
