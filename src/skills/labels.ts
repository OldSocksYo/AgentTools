import type { StatusFilter } from "./types";

export function sourceLabel(source: string): string {
  if (source === "external") {
    return "工具安装";
  }
  if (source === "upgradable") {
    return "可升级";
  }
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

/** CSS modifier for status chips / dots. */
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
    case "external":
      return "ext";
    case "upgradable":
      return "upgrade";
    default:
      return "neutral";
  }
}

/** Dropdown filters (未安装走右上角入口). */
export const STATUS_FILTER_OPTIONS: { id: StatusFilter; label: string }[] = [
  { id: "all", label: "全部状态" },
  { id: "consistent", label: "一致" },
  { id: "modified", label: "有改动" },
  { id: "localOnly", label: "只在本机" },
  { id: "external", label: "工具安装" },
  { id: "upgradable", label: "可升级" },
  { id: "duplicate", label: "重复" },
  { id: "notInstalled", label: "未安装" },
];

/** Priority when summarizing a library skill across agents. */
const SUMMARY_PRIORITY = [
  "upgradable",
  "modified",
  "notInstalled",
  "localOnly",
  "external",
  "consistent",
];

export function pickSummarySource(sources: string[]): string {
  for (const key of SUMMARY_PRIORITY) {
    if (sources.includes(key)) {
      return key;
    }
  }
  return sources[0] ?? "consistent";
}

/** Library-row chip: 通用 Agent vs specific agents from expected install. */
export function expectedScopeChip(
  expectedIds: string[],
  resolveName: (id: string) => string,
): { label: string; tone: string; title: string } {
  if (expectedIds.length === 0) {
    return {
      label: "未设期望",
      tone: "neutral",
      title: "还没有勾选期望安装的目标",
    };
  }
  if (expectedIds.includes("general")) {
    const others = expectedIds
      .filter((id) => id !== "general")
      .map(resolveName);
    return {
      label: "通用",
      tone: "scope-general",
      title: others.length
        ? `通用 Agent；另期望：${others.join("、")}`
        : "期望安装到通用 Agent（还会读取通用的 Agent 会看到这份）",
    };
  }
  const names = expectedIds.map(resolveName);
  const label =
    names.length <= 2 ? names.join(" · ") : `${names[0]} 等${names.length}个`;
  return {
    label,
    tone: "scope-agent",
    title: `期望安装：${names.join("、")}`,
  };
}
