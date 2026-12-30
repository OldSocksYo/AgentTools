import type { ScopeFilter, SkillEntry, SkillScope, StatusFilter } from "./types";

export function sourceLabel(source: string): string {
  if (source === "external") {
    return "npx 安装";
  }
  if (source === "upgradable") {
    return "可升级";
  }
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
    case "libraryOnly":
      return "neutral";
    default:
      return "neutral";
  }
}

/** Dropdown filters. */
export const STATUS_FILTER_OPTIONS: { id: StatusFilter; label: string }[] = [
  { id: "all", label: "全部状态" },
  { id: "consistent", label: "一致" },
  { id: "modified", label: "有改动" },
  { id: "localOnly", label: "未入库" },
  { id: "ignored", label: "已忽略" },
  { id: "external", label: "npx 安装" },
  { id: "upgradable", label: "可升级" },
  { id: "duplicate", label: "重复" },
  { id: "multiInstall", label: "多处安装" },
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
): { label: string; tone: string; title: string } | null {
  if (expectedIds.length === 0) {
    return null;
  }
  if (expectedIds.includes("general")) {
    const others = expectedIds
      .filter((id) => id !== "general")
      .map(resolveName);
    return {
      label: "通用",
      tone: "scope-general",
      title: others.length
        ? `安装目标含通用 Agent；另：${others.join("、")}`
        : "安装目标：通用 Agent",
    };
  }
  const names = expectedIds.map(resolveName);
  const label =
    names.length <= 2 ? names.join(" · ") : `${names[0]} 等${names.length}个`;
  return {
    label,
    tone: "scope-agent",
    title: `安装目标：${names.join("、")}`,
  };
}

export const SCOPE_FILTER_OPTIONS: { id: ScopeFilter; label: string }[] = [
  { id: "all", label: "全部标记" },
  { id: "global", label: "通用" },
  { id: "project", label: "项目" },
  { id: "temp", label: "临时" },
];

function normalizeScope(scope: string | undefined | null): SkillScope {
  if (scope === "project" || scope === "temp") {
    return scope;
  }
  return "global";
}

/** Use-scope chip from library skill-meta (hidden for plain global). */
export function useScopeChip(skill: {
  scope?: string;
  scopeProject?: string;
  scopeNote?: string;
  scopeExpires?: string;
}): { label: string; tone: string; title: string } | null {
  const scope = normalizeScope(skill.scope);
  if (scope === "global") {
    return null;
  }
  if (scope === "project") {
    const project = (skill.scopeProject || "").trim();
    return {
      label: project ? `项目·${project}` : "项目",
      tone: "use-project",
      title: [
        project ? `项目：${project}` : "项目专用",
        skill.scopeNote?.trim() || "",
      ]
        .filter(Boolean)
        .join(" · "),
    };
  }
  const expires = (skill.scopeExpires || "").trim();
  return {
    label: expires ? `临时·至${expires}` : "临时",
    tone: "use-temp",
    title: [
      "临时使用",
      expires ? `到期 ${expires}` : "",
      skill.scopeNote?.trim() || "",
    ]
      .filter(Boolean)
      .join(" · "),
  };
}

export function skillMatchesScopeFilter(
  skill: Pick<SkillEntry, "scope"> | { scope?: string },
  filter: ScopeFilter,
): boolean {
  if (filter === "all") {
    return true;
  }
  return normalizeScope(skill.scope) === filter;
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

/** Primary row action label for a status. */
export function primaryActionLabel(source: string): string | null {
  switch (source) {
    case "notInstalled":
      return "安装";
    case "localOnly":
      return "收入库";
    case "modified":
      return "差异";
    case "upgradable":
      return "升级";
    default:
      return null;
  }
}
