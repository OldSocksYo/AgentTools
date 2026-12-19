import { pickSummarySource } from "./labels";
import type { AgentScan, LibrarySkillRow, SkillEntry, SkillPage, SlotScan } from "./types";

function findInSlot(slot: SlotScan, name: string): { skill: SkillEntry; source: string } | null {
  for (const group of slot.groups) {
    const skill = group.skills.find((s) => s.name === name);
    if (skill) {
      return { skill, source: group.source };
    }
  }
  return null;
}

/** Worst / highest-priority status across every slot of one agent. */
function agentStatusAcrossSlots(agent: AgentScan, name: string): string | null {
  const sources: string[] = [];
  for (const slot of agent.slots) {
    const hit = findInSlot(slot, name);
    if (hit) {
      sources.push(hit.source);
    }
  }
  if (sources.length === 0) {
    return null;
  }
  return pickSummarySource(sources);
}

/** First slot where this skill is marked modified, if any. */
export function findModifiedSlot(
  page: SkillPage,
  skillName: string,
): { agent: AgentScan; slotPath: string } | null {
  for (const agent of page.agents) {
    for (const slot of agent.slots) {
      const hit = findInSlot(slot, skillName);
      if (hit?.source === "modified") {
        return { agent, slotPath: slot.path };
      }
    }
  }
  return null;
}

export type InstallSlotCandidate = {
  agentId: string;
  displayName: string;
  slotPath: string;
};

/** Writable slots where this library skill is notInstalled. */
export function writableNotInstalledSlots(
  agents: AgentScan[],
  skillName: string,
): InstallSlotCandidate[] {
  const out: InstallSlotCandidate[] = [];
  for (const agent of agents) {
    for (const slot of agent.slots) {
      if (!slot.writable) {
        continue;
      }
      const hit = findInSlot(slot, skillName);
      if (hit?.source === "notInstalled") {
        out.push({
          agentId: agent.id,
          displayName: agent.displayName,
          slotPath: slot.path,
        });
      }
    }
  }
  return out;
}

/** Union of writable notInstalled slots across several library skills. */
export function unionWritableNotInstalledSlots(
  agents: AgentScan[],
  skillNames: string[],
): InstallSlotCandidate[] {
  const byPath = new Map<string, InstallSlotCandidate>();
  for (const name of skillNames) {
    for (const candidate of writableNotInstalledSlots(agents, name)) {
      byPath.set(candidate.slotPath, candidate);
    }
  }
  return Array.from(byPath.values());
}

/** Prefer the backend library inventory; fall back to assembling from Agent scans. */
export function buildLibraryRows(page: SkillPage): LibrarySkillRow[] {
  if (Array.isArray(page.librarySkills)) {
    return page.librarySkills
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name));
  }
  const byName = new Map<string, LibrarySkillRow>();

  for (const agent of page.agents) {
    for (const slot of agent.slots) {
      for (const group of slot.groups) {
        for (const skill of group.skills) {
          if (!skill.inLibrary && group.source !== "notInstalled") {
            continue;
          }
          let row = byName.get(skill.name);
          if (!row) {
            row = {
              name: skill.name,
              description: skill.description || undefined,
              expectedAgents: skill.expectedAgents,
              expectedMachines: skill.expectedMachines,
              alsoReadCollision: skill.alsoReadCollision,
              scope: skill.scope || "global",
              scopeProject: skill.scopeProject || "",
              scopeNote: skill.scopeNote || "",
              scopeExpires: skill.scopeExpires || "",
              agentStatuses: {},
              summarySource: group.source,
            };
            byName.set(skill.name, row);
          } else {
            if (!row.description && skill.description) {
              row.description = skill.description;
            }
            row.expectedAgents = skill.expectedAgents;
            row.expectedMachines = skill.expectedMachines;
            row.alsoReadCollision = row.alsoReadCollision || skill.alsoReadCollision;
            row.scope = skill.scope || row.scope || "global";
            row.scopeProject = skill.scopeProject || row.scopeProject || "";
            row.scopeNote = skill.scopeNote || row.scopeNote || "";
            row.scopeExpires = skill.scopeExpires || row.scopeExpires || "";
          }
        }
      }
    }
  }

  for (const row of byName.values()) {
    for (const agent of page.agents) {
      const status = agentStatusAcrossSlots(agent, row.name);
      if (status) {
        row.agentStatuses[agent.id] = status;
      }
    }
    row.summarySource = pickSummarySource(Object.values(row.agentStatuses));
  }

  return Array.from(byName.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export function libraryEntryAsSkill(row: LibrarySkillRow): SkillEntry {
  return {
    name: row.name,
    description: row.description || "",
    alsoReadCollision: row.alsoReadCollision,
    inLibrary: true,
    expectedAgents: row.expectedAgents,
    expectedMachines: row.expectedMachines,
    scope: row.scope || "global",
    scopeProject: row.scopeProject || "",
    scopeNote: row.scopeNote || "",
    scopeExpires: row.scopeExpires || "",
  };
}
