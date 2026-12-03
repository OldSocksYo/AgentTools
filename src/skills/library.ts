import { pickSummarySource } from "./labels";
import type { AgentScan, LibrarySkillRow, SkillEntry, SkillPage, SlotScan } from "./types";

function firstSlot(agent: AgentScan): SlotScan | null {
  return agent.slots[0] ?? null;
}

function findInSlot(slot: SlotScan, name: string): { skill: SkillEntry; source: string } | null {
  for (const group of slot.groups) {
    const skill = group.skills.find((s) => s.name === name);
    if (skill) {
      return { skill, source: group.source };
    }
  }
  return null;
}

/** Aggregate library skills and per-agent status from a normal scan. */
export function buildLibraryRows(page: SkillPage): LibrarySkillRow[] {
  const byName = new Map<string, LibrarySkillRow>();

  for (const agent of page.agents) {
    const slot = firstSlot(agent);
    if (!slot) {
      continue;
    }
    for (const group of slot.groups) {
      for (const skill of group.skills) {
        if (!skill.inLibrary && group.source !== "notInstalled") {
          continue;
        }
        let row = byName.get(skill.name);
        if (!row) {
          row = {
            name: skill.name,
            expectedAgents: skill.expectedAgents,
            expectedMachines: skill.expectedMachines,
            alsoReadCollision: skill.alsoReadCollision,
            agentStatuses: {},
            summarySource: group.source,
          };
          byName.set(skill.name, row);
        } else {
          row.expectedAgents = skill.expectedAgents;
          row.expectedMachines = skill.expectedMachines;
          row.alsoReadCollision = row.alsoReadCollision || skill.alsoReadCollision;
        }
        row.agentStatuses[agent.id] = group.source;
      }
    }
  }

  // Fill missing agents (skill in library but not listed for this agent scan groups).
  for (const row of byName.values()) {
    for (const agent of page.agents) {
      if (row.agentStatuses[agent.id]) {
        continue;
      }
      const slot = firstSlot(agent);
      if (!slot) {
        continue;
      }
      const hit = findInSlot(slot, row.name);
      if (hit) {
        row.agentStatuses[agent.id] = hit.source;
      }
    }
    row.summarySource = pickSummarySource(Object.values(row.agentStatuses));
  }

  return Array.from(byName.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export function libraryEntryAsSkill(row: LibrarySkillRow): SkillEntry {
  return {
    name: row.name,
    alsoReadCollision: row.alsoReadCollision,
    inLibrary: true,
    expectedAgents: row.expectedAgents,
    expectedMachines: row.expectedMachines,
  };
}
