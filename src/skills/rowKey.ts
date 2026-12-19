/** True when the clicked list row is the skill already shown in the drawer. */
export function sameOpenSkillRow(
  selected: { name: string; slotPath?: string | null } | null,
  clicked: { name: string; slotPath?: string | null },
): boolean {
  if (!selected || selected.name !== clicked.name) {
    return false;
  }
  if (!clicked.slotPath || !selected.slotPath) {
    return true;
  }
  return selected.slotPath === clicked.slotPath;
}

/** Agent-list identity: same skill name in two directories is two rows. */
export function skillRowKey(name: string, slotPath?: string | null): string {
  return slotPath ? `${name}\0${slotPath}` : name;
}

export function parseSkillRowKey(key: string): { name: string; slotPath: string | null } {
  const split = key.indexOf("\0");
  if (split < 0) {
    return { name: key, slotPath: null };
  }
  return { name: key.slice(0, split), slotPath: key.slice(split + 1) };
}

/** Install args for the clicked row, never a previously selected skill. */
export function skillInstallTarget(
  skill: { name: string; slotPath?: string },
  fallbackSlotPath: string | null,
): { slotPath: string; skillName: string } | null {
  const slotPath = skill.slotPath ?? fallbackSlotPath;
  if (!slotPath || !skill.name) {
    return null;
  }
  return { slotPath, skillName: skill.name };
}

/**
 * Row-click install target. `previouslySelected` is accepted so the click
 * handler can pass the drawer skill; the decision ignores it on purpose.
 */
export function installTargetForClickedRow(
  clicked: { name: string; slotPath?: string },
  previouslySelected: { name: string; slotPath?: string } | null,
  fallbackSlotPath: string | null,
): { slotPath: string; skillName: string } | null {
  void previouslySelected;
  return skillInstallTarget(clicked, fallbackSlotPath);
}

/** Directory of one installed skill: slot root plus the skill folder name. */
export function skillFolderPath(slotPath: string, skillName: string): string {
  const sep = slotPath.includes("\\") ? "\\" : "/";
  const root =
    slotPath.endsWith("\\") || slotPath.endsWith("/")
      ? slotPath.slice(0, -1)
      : slotPath;
  return `${root}${sep}${skillName}`;
}

export type InstalledSkillSlot = { skillName: string; slotPath: string };

/** After library/agent install: one skill opens its folder; many open a labeled slot root. */
export function libraryInstallReveal(
  installed: InstalledSkillSlot[],
): { path: string; lead: string } | null {
  if (installed.length === 0) {
    return null;
  }
  const skillNames = new Set(installed.map((item) => item.skillName));
  const first = installed[0];
  if (skillNames.size === 1) {
    return {
      path: skillFolderPath(first.slotPath, first.skillName),
      lead: "可以打开刚才安装的技能目录。",
    };
  }
  return {
    path: first.slotPath,
    lead: "安装了多个 skill，可以打开其中一个改动过的技能根目录。",
  };
}

/** Global-search subtitle: include the directory when one Agent has the same name twice. */
export function globalSearchSkillWhere(
  agentDisplayName: string,
  sameNameSlotCount: number,
  shortSlot: string,
): string {
  if (sameNameSlotCount > 1) {
    return `${agentDisplayName} · ${shortSlot}`;
  }
  return agentDisplayName;
}
