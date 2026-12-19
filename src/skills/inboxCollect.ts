import type { SkillPage, StatusFilter } from "./types";

export type SkillInboxRow = {
  key: string;
  name: string;
  agentId: string;
  agentName: string;
  slotPath: string;
  source: string;
};

const TODO_SOURCES = new Set(["notInstalled", "modified", "localOnly", "upgradable"]);

export function collectSkillInboxRows(
  page: SkillPage | null,
  filter: StatusFilter | "all",
): SkillInboxRow[] {
  const rows: SkillInboxRow[] = [];
  for (const agent of page?.agents ?? []) {
    for (const slot of agent.slots) {
      for (const group of slot.groups) {
        if (filter === "all") {
          if (!TODO_SOURCES.has(group.source)) {
            continue;
          }
        } else if (group.source !== filter) {
          continue;
        }
        for (const skill of group.skills) {
          if (group.source === "localOnly" && skill.ignored) {
            continue;
          }
          rows.push({
            key: `${agent.id}\0${slot.path}\0${skill.name}`,
            name: skill.name,
            agentId: agent.id,
            agentName: agent.displayName,
            slotPath: slot.path,
            source: group.source,
          });
        }
      }
    }
  }
  rows.sort((a, b) => a.name.localeCompare(b.name) || a.agentName.localeCompare(b.agentName));
  return rows;
}
