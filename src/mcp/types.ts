export type McpEntry = {
  name: string;
  inLibrary: boolean;
  expectedAgents: string[];
  expectedMachines: string[];
  maskedDefinition: string;
  /** Library lists a secret, and this machine's credential store does not have it. */
  secretsMissing?: boolean;
  /** Local profile: do not offer this local-only server for import. */
  ignored?: boolean;
};

export type McpGroup = {
  source: string;
  servers: McpEntry[];
};

export type McpClientScan = {
  id: string;
  displayName: string;
  configPath: string;
  writable: boolean;
  format: string;
  groups: McpGroup[];
};

export type McpPresetOffer = {
  id: string;
  displayName: string;
  configPath: string;
  format: string;
  writable: boolean;
  configExists: boolean;
};

export type McpLibraryRow = {
  name: string;
  expectedAgents: string[];
  expectedMachines: string[];
  clientStatuses: Record<string, string>;
  summarySource: string;
  maskedDefinition: string;
  /** Library lists a secret, and this machine's credential store does not have it. */
  secretsMissing?: boolean;
};

export type McpPage = {
  clients: McpClientScan[];
  presetOffers: McpPresetOffer[];
  libraryServers: McpLibraryRow[];
};

export type SelectedMcp = {
  entry: McpEntry;
  source: string;
  clientId?: string;
};

export type McpDiffSides = {
  libraryText: string;
  clientText: string;
};

export type CopyMcpResult = {
  copied: string[];
  needsConfirm: string[];
};

export type DeleteLibraryMcpPreview = {
  stillOnClients: string[];
  warnings: string[];
};

export type PendingLibraryMcpDelete = {
  serverNames: string[];
  preview: DeleteLibraryMcpPreview;
};

export type DeleteMcpPreview = {
  lastCopyWithoutLibrary: string[];
  warnings: string[];
};

export type PendingMcpTransfer = {
  mode: "copy" | "migrate";
  targetClientId: string;
  targetLabel: string;
  serverNames: string[];
  needsConfirm: string[];
  /** Target client ids not yet copied (after the current confirm target). Migrate only. */
  remainingTargetIds: string[];
};

export type PendingMcpDelete = {
  serverNames: string[];
  preview: DeleteMcpPreview;
  alsoDeleteLibrary: boolean;
  /** True when a single selected server has library body text. */
  inLibrary: boolean;
};

export type OtherMcpTarget = {
  client: McpClientScan;
};

export type McpSidebarView = "library" | { clientId: string };

export type McpStatusFilter =
  | "all"
  | "consistent"
  | "notInstalled"
  | "modified"
  | "localOnly"
  | "ignored"
  | "secretsMissing";

export type McpCustomForm = {
  displayName: string;
  configPath: string;
  format: "json" | "toml";
  writable: boolean;
};

export const emptyMcpCustom = (): McpCustomForm => ({
  displayName: "",
  configPath: "",
  format: "json",
  writable: true,
});

export function guessMcpFormat(path: string): "json" | "toml" {
  return path.trim().toLowerCase().endsWith(".toml") ? "toml" : "json";
}
