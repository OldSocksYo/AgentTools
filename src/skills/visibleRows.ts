import { matchesNameQuery } from "../ui/nameQuery.ts";
import type { LibrarySkillRow, ScopeFilter, SkillEntry, StatusFilter } from "./types.ts";

function scopeOf(scope: string | undefined): string {
  if (scope === "project" || scope === "temp") {
    return scope;
  }
  return "global";
}

function matchesScope(scope: string | undefined, filter: ScopeFilter): boolean {
  return filter === "all" || scopeOf(scope) === filter;
}

export function libraryRowVisible(
  row: Pick<LibrarySkillRow, "name" | "description" | "summarySource" | "scope">,
  nameQuery: string,
  statusFilter: StatusFilter,
  scopeFilter: ScopeFilter,
  duplicateNames: { has(name: string): boolean },
  multiInstallNames: { has(name: string): boolean } = { has: () => false },
): boolean {
  if (!matchesNameQuery(row.name, row.description ?? "", nameQuery)) {
    return false;
  }
  if (!matchesScope(row.scope, scopeFilter)) {
    return false;
  }
  if (statusFilter === "all") {
    return true;
  }
  if (statusFilter === "duplicate") {
    return duplicateNames.has(row.name);
  }
  if (statusFilter === "multiInstall") {
    return multiInstallNames.has(row.name);
  }
  return row.summarySource === statusFilter;
}

export function agentSkillVisible(
  skill: Pick<SkillEntry, "name" | "description" | "ignored" | "inLibrary" | "scope">,
  source: string,
  nameQuery: string,
  statusFilter: StatusFilter,
  scopeFilter: ScopeFilter,
  duplicateNames: { has(name: string): boolean },
  multiInstallNames: { has(name: string): boolean } = { has: () => false },
): boolean {
  if (!matchesNameQuery(skill.name, skill.description ?? "", nameQuery)) {
    return false;
  }
  if (scopeFilter !== "all") {
    if (!skill.inLibrary || !matchesScope(skill.scope, scopeFilter)) {
      return false;
    }
  }
  const ignored = Boolean(skill.ignored);
  if (statusFilter === "ignored") {
    return ignored;
  }
  if (statusFilter === "all") {
    return true;
  }
  if (statusFilter === "duplicate") {
    return source !== "notInstalled" && duplicateNames.has(skill.name);
  }
  if (statusFilter === "multiInstall") {
    return source !== "notInstalled" && multiInstallNames.has(skill.name);
  }
  if (statusFilter === "localOnly") {
    return source === "localOnly" && !ignored;
  }
  return source === statusFilter;
}
