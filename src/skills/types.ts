export type SkillScope = "global" | "project" | "temp";

export type SkillEntry = {
  name: string;
  description?: string;
  alsoReadCollision: boolean;
  inLibrary: boolean;
  expectedAgents: string[];
  expectedMachines: string[];
  scope: SkillScope | string;
  scopeProject: string;
  scopeNote: string;
  scopeExpires: string;
  /** Library favorite from skill-meta.toml. */
  starred?: boolean;
  /** SKILL.md mtime as Unix milliseconds. */
  modifiedAtMs?: number;
  /** Local profile: do not offer this local-only skill for import. */
  ignored?: boolean;
  /** Present when the Agent 「全部」 view expands the same name across directories. */
  slotPath?: string;
};

export type SkillGroup = {
  source: string;
  skills: SkillEntry[];
};

export type SlotScan = {
  path: string;
  writable: boolean;
  groups: SkillGroup[];
  lockRepair: SkillLockRepairPlan | null;
};

export type DirTemplateScan = {
  template: string;
  writable: boolean;
  matches: string[];
  error: string | null;
};

export type AgentScan = {
  id: string;
  displayName: string;
  slots: SlotScan[];
  alsoReadsAgentIds?: string[];
  alsoReadsNote: string | null;
  dirTemplates?: DirTemplateScan[];
};

export type PresetOffer = {
  id: string;
  displayName: string;
  slotPath: string;
  writable: boolean;
  alsoReadsAgentIds: string[];
  slotExists: boolean;
};

export type SkillLockRepairPlan = {
  agentId: string;
  cliAgent: string;
  source: string;
  skillNames: string[];
};

export type SkillLockRepairResult = {
  agentId: string;
  cliAgent: string;
  source: string;
  repaired: string[];
  stillMissing: string[];
  warnings: string[];
  message: string;
};

export type SkillPage = {
  agents: AgentScan[];
  presetOffers: PresetOffer[];
  librarySkills?: LibrarySkillRow[];
  skillDirError?: string | null;
};

export type SelectedSkill = {
  skill: SkillEntry;
  source: string;
  /** When opened from library view, which agent/slot backs slot actions. */
  agentId?: string;
  slotPath?: string;
};

export type SkillDiffSides = {
  relativePath: string;
  libraryText: string;
  slotText: string;
};

export type SkillPreviewData = {
  origin: string;
  skillName: string;
  dirPath: string;
  markdown: string;
  truncated: boolean;
};

export type CopySkillsResult = {
  copied: string[];
  needsConfirm: string[];
};

export type PendingTransferTarget = {
  slotPath: string;
  label: string;
};

export type PendingTransfer = {
  mode: "copy" | "migrate";
  targetSlot: string;
  targetLabel: string;
  skillNames: string[];
  needsConfirm: string[];
  /** Targets not yet copied; source is deleted only after these finish (migrate). */
  remainingTargets: PendingTransferTarget[];
};

export type DeleteSkillsPreview = {
  lastCopyWithoutLibrary: string[];
  external: string[];
  inLibrary: string[];
  warnings: string[];
};

export type PendingDelete = {
  skillNames: string[];
  preview: DeleteSkillsPreview;
  alsoDeleteLibrary: boolean;
};

export type DeleteLibrarySkillsPreview = {
  stillOnSlots: string[];
  warnings: string[];
};

export type PendingLibraryDelete = {
  skillNames: string[];
  preview: DeleteLibrarySkillsPreview;
};

/** Writable slot that can receive a copy/migrate (keyed by slotPath, not agent id). */
export type OtherAgentTarget = {
  agent: AgentScan;
  slotPath: string;
};

export type SidebarView = "library" | { agentId: string; slotPath: string | null };

export type StatusFilter =
  | "all"
  | "consistent"
  | "notInstalled"
  | "modified"
  | "localOnly"
  | "ignored"
  | "external"
  | "upgradable"
  | "duplicate"
  | "multiInstall";

export type ScopeFilter = "all" | SkillScope;

export type DuplicateLocation = {
  agentId: string;
  agentDisplayName: string;
  slotPath: string;
  skillName: string;
  writable: boolean;
  inLibrary: boolean;
};

export type DuplicateGroup = {
  kind: string;
  key: string;
  locations: DuplicateLocation[];
};

export type DedupeRemoval = {
  slotPath: string;
  skillName: string;
};

export type DedupeKeepChoice = {
  skillName: string;
  slotPath: string;
};

export type DedupeCleanupPreview = {
  skillNames: string[];
  keepSlots: string[];
  keeps: DedupeKeepChoice[];
  remove: DedupeRemoval[];
  warnings: string[];
  deletePreviews: DeleteSkillsPreview[];
};

export type SkillUpdateCheck = {
  upgradable: string[];
  warnings: string[];
  message: string;
  /** Library∩lock entries written into skill-lock-entries.json during check. */
  lockEntriesCaptured?: number;
};

export type SkillUpgradeResult = {
  upgraded: string[];
  warnings: string[];
  message: string;
  librarySameNames: string[];
};

export type PendingDedupe = {
  skillNames: string[];
  groups: DuplicateGroup[];
  keepBySkill: Record<string, string>;
  preview: DedupeCleanupPreview;
  skippedCount?: number;
};

export type PendingUpgradeAdopt = {
  skillNames: string[];
  slotPath: string;
};

export type PendingLockRepair = {
  agentId: string;
  slotPath: string;
  agentLabel: string;
  cliAgent: string;
  source: string;
  skillNames: string[];
};

export type ImportAllLocalItem = {
  skillName: string;
  sourceAgentId: string;
  sourceAgentDisplayName: string;
  sourceSlotPath: string;
  presentAgentIds: string[];
  presentAgentDisplayNames: string[];
};

export type ImportAllLocalPreview = {
  toImport: ImportAllLocalItem[];
  skippedInLibrary: string[];
};

export type ImportAllLocalResult = {
  imported: string[];
  skippedInLibrary: string[];
  warnings: string[];
};

export type LibrarySkillRow = {
  name: string;
  description?: string;
  expectedAgents: string[];
  expectedMachines: string[];
  alsoReadCollision: boolean;
  scope: SkillScope | string;
  scopeProject: string;
  scopeNote: string;
  scopeExpires: string;
  /** Library favorite from skill-meta.toml. */
  starred?: boolean;
  /** Library SKILL.md mtime as Unix milliseconds. */
  modifiedAtMs?: number;
  /** agentId → source label key (consistent / notInstalled / …) */
  agentStatuses: Record<string, string>;
  /** Highest-priority status across agents for filtering/summary. */
  summarySource: string;
};

export type CustomForm = {
  displayName: string;
  slotPath: string;
  writable: boolean;
  alsoReads: string[];
};

export const emptyCustom = (): CustomForm => ({
  displayName: "",
  slotPath: "",
  writable: true,
  alsoReads: [],
});
