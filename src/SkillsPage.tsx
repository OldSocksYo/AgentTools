import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { machinesForScope, type InstallScope } from "./ui/InstallScopeField";
import {
  pickSaveSkillZip,
  pickSkillLockFile,
  pickSkillZipFile,
} from "./pickPath";
import {
  buildLibraryRows,
  findModifiedSlot,
  libraryEntryAsSkill,
  writableNotInstalledSlots,
} from "./skills/library";
import InboxBar, { skillInboxItems } from "./skills/InboxBar";
import CrossInbox, { collectSkillInboxRows } from "./skills/CrossInbox";
import FillMachineDialog, { type FillTarget } from "./skills/FillMachineDialog";
import ConfirmActionDialog from "./ui/ConfirmActionDialog";
import SkillDetailPane from "./skills/SkillDetailPane";
import SkillListPane, { duplicateMarkText } from "./skills/SkillListPane";
import SkillSidebar from "./skills/SkillSidebar";
import {
  DeleteConfirmDialog,
  DedupeConfirmDialog,
  LibraryDeleteConfirmDialog,
  LockRepairConfirmDialog,
  TransferOverwriteDialog,
  UpgradeAdoptDialog,
} from "./skills/ActionConfirmDialogs";
import { sourceLabel } from "./skills/labels";
import { formatInvokeError } from "./formatError";
import {
  installTargetForClickedRow,
  parseSkillRowKey,
  sameOpenSkillRow,
  skillFolderPath,
  skillInstallTarget,
  skillRowKey,
} from "./skills/rowKey";
import { agentSkillVisible, libraryRowVisible } from "./skills/visibleRows";
import BatchSyncDialog from "./ui/BatchSyncDialog";
import RowMoreMenu, { type RowMenuItem } from "./ui/RowMoreMenu";
import { shortPaths } from "./ui/shortPath";
import useDrawerDismiss from "./ui/useDrawerDismiss";
import useDrawerMotion from "./ui/useDrawerMotion";
import useEscape from "./ui/useEscape";
import useListKeys from "./ui/useListKeys";
import ExpectedInstallDialog from "./skills/ExpectedInstallDialog";
import ImportAllLocalDialog from "./skills/ImportAllLocalDialog";
import ImportBatchDialog from "./skills/ImportBatchDialog";
import LibraryInstallDialog from "./skills/LibraryInstallDialog";
import SkillMetaDialog from "./skills/SkillMetaDialog";
import TransferTargetDialog from "./skills/TransferTargetDialog";
import type {
  AgentScan,
  CopySkillsResult,
  DedupeCleanupPreview,
  DeleteLibrarySkillsPreview,
  DeleteSkillsPreview,
  DuplicateGroup,
  LibrarySkillRow,
  OtherAgentTarget,
  PendingDedupe,
  PendingDelete,
  PendingLibraryDelete,
  PresetOffer,
  PendingLockRepair,
  PendingTransfer,
  PendingUpgradeAdopt,
  ScopeFilter,
  SelectedSkill,
  SidebarView,
  SkillDiffSides,
  SkillEntry,
  SkillGroup,
  SkillPage,
  SlotScan,
  ImportAllLocalPreview,
  ImportAllLocalResult,
  SkillLockRepairResult,
  SkillPreviewData,
  SkillScope,
  SkillUpdateCheck,
  SkillUpgradeResult,
  StatusFilter,
} from "./skills/types";

type PendingTargetPick = {
  mode: "copy" | "migrate";
  skillNames: string[];
};

function findSkill(
  page: SkillPage,
  agentId: string,
  slotPath: string,
  skillName: string,
): SelectedSkill | null {
  const agent = page.agents.find((a) => a.id === agentId);
  const slot = agent?.slots.find((s) => s.path === slotPath) ?? agent?.slots[0];
  if (!slot) {
    return null;
  }
  for (const group of slot.groups) {
    const skill = group.skills.find((s) => s.name === skillName);
    if (skill) {
      return { skill, source: group.source, agentId, slotPath: slot.path };
    }
  }
  return null;
}

export default function SkillsPage({
  onError,
  onProgress,
  focusSearchNonce = 0,
  scanEpoch = 0,
  machineName = "",
  active = true,
  libraryPath = "",
  onOpenSettings,
  settingsMenu,
  onInboxCount,
  focusHit = null,
  focusHitNonce = 0,
}: {
  onError: (message: string | null, tone?: "error" | "warn" | "info") => void;
  onProgress?: (label: string | null) => void;
  focusSearchNonce?: number;
  /** Increments after open and after the library folder changes. 0 waits for open. */
  scanEpoch?: number;
  machineName?: string;
  active?: boolean;
  libraryPath?: string;
  onOpenSettings?: (tab?: "machine" | "appearance" | "sync" | "agent") => void;
  settingsMenu?: ReactNode;
  onInboxCount?: (count: number) => void;
  focusHit?: {
    name: string;
    where: string;
    agentId?: string;
    slotPath?: string;
  } | null;
  focusHitNonce?: number;
}) {
  const [page, setPage] = useState<SkillPage | null>(null);
  const [view, setView] = useState<SidebarView>("library");
  const [nameQuery, setNameQuery] = useState("");
  const nameFilterRef = useRef<HTMLInputElement | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const inboxFilterRef = useRef<StatusFilter | null>(null);
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>("all");
  const [starredOnly, setStarredOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const busyEpochRef = useRef(0);
  const scanRequestIdRef = useRef(0);
  const [selectedSkill, setSelectedSkill] = useState<SelectedSkill | null>(null);
  const [preview, setPreview] = useState<SkillPreviewData | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [diffFiles, setDiffFiles] = useState<string[]>([]);
  const [selectedDiffPath, setSelectedDiffPath] = useState<string | null>(null);
  const [diffSides, setDiffSides] = useState<SkillDiffSides | null>(null);
  const [checkedSkills, setCheckedSkills] = useState<Record<string, boolean>>({});
  const [pendingTargetPick, setPendingTargetPick] = useState<PendingTargetPick | null>(
    null,
  );
  const [pendingImportNames, setPendingImportNames] = useState<string[] | null>(null);
  const [pendingBatchSync, setPendingBatchSync] = useState<
    "overwrite" | "adopt" | null
  >(null);
  const [pendingImportAll, setPendingImportAll] =
    useState<ImportAllLocalPreview | null>(null);
  const [pendingLibraryInstallNames, setPendingLibraryInstallNames] = useState<
    string[] | null
  >(null);
  const [pendingLibraryExpected, setPendingLibraryExpected] =
    useState<LibrarySkillRow | null>(null);
  const [pendingLibraryMeta, setPendingLibraryMeta] =
    useState<LibrarySkillRow | null>(null);
  const [pendingTransfer, setPendingTransfer] = useState<PendingTransfer | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [pendingLibraryDelete, setPendingLibraryDelete] =
    useState<PendingLibraryDelete | null>(null);
  const [pendingDedupe, setPendingDedupe] = useState<PendingDedupe | null>(null);
  const [pendingUpgradeAdopt, setPendingUpgradeAdopt] =
    useState<PendingUpgradeAdopt | null>(null);
  const [pendingLockRepair, setPendingLockRepair] =
    useState<PendingLockRepair | null>(null);
  const [pendingFill, setPendingFill] = useState<string[] | null>(null);
  const [pendingSingleSync, setPendingSingleSync] = useState<
    "overwrite" | "adopt" | null
  >(null);
  const [crossInbox, setCrossInbox] = useState<StatusFilter | null>(null);
  const [pendingCreateName, setPendingCreateName] = useState<string | null>(null);
  const [diffPreview, setDiffPreview] = useState(false);
  const [lockRepairBusyMode, setLockRepairBusyMode] = useState<"merge" | "cli" | null>(
    null,
  );
  const [upgradableNames, setUpgradableNames] = useState<string[]>([]);
  const [upgradePromptHidden, setUpgradePromptHidden] = useState(false);
  const [duplicateGroups, setDuplicateGroups] = useState<DuplicateGroup[]>([]);
  const [cliWarnings, setCliWarnings] = useState<string[]>([]);
  const [cliMessage, setCliMessage] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [copyDiffSkill, setCopyDiffSkill] = useState<string | null>(null);
  const [copyDiffFiles, setCopyDiffFiles] = useState<string[]>([]);
  const [copyDiffPath, setCopyDiffPath] = useState<string | null>(null);
  const [copyDiffSides, setCopyDiffSides] = useState<SkillDiffSides | null>(null);
  const appliedFocusNonceRef = useRef(0);
  const pendingLibraryOpenRef = useRef<string | null>(null);
  const pendingOpenRef = useRef<{
    agentId: string;
    slotPath: string;
    name: string;
    showDiff?: boolean;
  } | null>(null);
  const pendingInboxActionRef = useRef<{
    source: string;
    name: string;
    slotPath: string;
    agentId: string;
  } | null>(null);
  const pageRef = useRef(page);
  pageRef.current = page;
  const nameQueryRef = useRef(nameQuery);
  nameQueryRef.current = nameQuery;
  const refreshRef = useRef<
    ((query: string) => Promise<SkillPage | undefined>) | null
  >(null);

  const refresh = useCallback(
    async (_query: string, upgradable: string[] = upgradableNames) => {
      const requestId = ++scanRequestIdRef.current;
      const result =
        upgradable.length > 0
          ? await invoke<SkillPage>("scan_skills_with_upgradable", {
              nameQuery: "",
              upgradableNames: upgradable,
            })
          : await invoke<SkillPage>("scan_skills", { nameQuery: "" });
      if (requestId !== scanRequestIdRef.current) {
        return result;
      }
      setPage(result);
      return result;
    },
    [onError, upgradableNames],
  );
  refreshRef.current = refresh;

  function beginBusy(label = "处理中…"): number | null {
    if (busyRef.current) {
      return null;
    }
    const id = ++busyEpochRef.current;
    busyRef.current = true;
    setBusy(true);
    onProgress?.(label);
    return id;
  }

  function endBusy(id: number) {
    if (id !== busyEpochRef.current) {
      return;
    }
    busyRef.current = false;
    setBusy(false);
    onProgress?.(null);
  }

  function cancelBusy() {
    if (!busyRef.current) {
      return;
    }
    busyEpochRef.current += 1;
    busyRef.current = false;
    setBusy(false);
    onProgress?.(null);
  }

  async function registerOffer(offer: PresetOffer) {
    const busyId = beginBusy("登记中…");
    if (busyId == null) {
      return;
    }
    try {
      await invoke("register_agent", {
        registration: {
          id: offer.id,
          displayName: offer.displayName,
          slotPath: offer.slotPath,
          writable: offer.writable,
        },
      });
      await refresh(nameQuery);
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy(busyId);
    }
  }

  const refreshDuplicates = useCallback(async () => {
    try {
      const groups = await invoke<DuplicateGroup[]>("find_skill_duplicates");
      setDuplicateGroups(
        groups.filter((g) => g.kind === "name" || g.kind === "multiInstall"),
      );
    } catch {
      setDuplicateGroups([]);
    }
  }, []);

  useEffect(() => {
    if (scanEpoch <= 0) {
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        await refreshRef.current?.(nameQueryRef.current);
        if (!cancelled) {
          await refreshDuplicates();
        }
      } catch (e) {
        if (!cancelled) {
          onError(e instanceof Error ? e.message : String(e));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [onError, refreshDuplicates, scanEpoch]);

  useEffect(() => {
    if (focusSearchNonce <= 0 || !active) {
      return;
    }
    nameFilterRef.current?.focus();
    nameFilterRef.current?.select();
  }, [active, focusSearchNonce]);

  // Leaving the workspace (e.g. open Settings) must not leave buttons stuck
  // disabled while a long CLI call such as check updates is still running.
  useEffect(() => {
    if (!active) {
      cancelBusy();
    }
  }, [active]);

  useEffect(() => {
    onInboxCount?.(
      skillInboxItems(page).reduce((sum, item) => sum + item.count, 0),
    );
  }, [onInboxCount, page]);

  useEffect(() => {
    if (!focusHit || focusHitNonce <= 0 || !page) {
      return;
    }
    if (appliedFocusNonceRef.current === focusHitNonce) {
      return;
    }
    appliedFocusNonceRef.current = focusHitNonce;
    setCrossInbox(null);
    if (!focusHit.agentId) {
      const row = buildLibraryRows(page).find((item) => item.name === focusHit.name);
      if (view === "library") {
        if (row) {
          openLibrarySkill(row);
        }
        return;
      }
      pendingLibraryOpenRef.current = focusHit.name;
      setView("library");
      return;
    }
    const agent = page.agents.find((item) => item.id === focusHit.agentId);
    if (!agent) {
      return;
    }
    pendingOpenRef.current = {
      agentId: focusHit.agentId,
      slotPath: focusHit.slotPath ?? agent.slots[0]?.path ?? "",
      name: focusHit.name,
    };
    selectAgent(agent, focusHit.slotPath ?? agent.slots[0]?.path ?? null);
  }, [focusHit, focusHitNonce, page]);

  const selectedAgent =
    view === "library"
      ? null
      : (page?.agents.find((agent) => agent.id === view.agentId) ?? null);

  const selectedSlot =
    view === "library" || !selectedAgent
      ? null
      : view.slotPath
        ? (selectedAgent.slots.find((slot) => slot.path === view.slotPath) ?? null)
        : selectedAgent.slots.length === 1
          ? selectedAgent.slots[0]
          : null;

  // Keep agent view slot path valid when scan refreshes.
  useEffect(() => {
    if (view === "library" || !selectedAgent) {
      return;
    }
    if (selectedAgent.slots.length === 0) {
      if (view.slotPath !== null) {
        setView({ agentId: selectedAgent.id, slotPath: null });
      }
      return;
    }
    if (selectedAgent.slots.length === 1) {
      const only = selectedAgent.slots[0].path;
      if (view.slotPath !== only) {
        setView({ agentId: selectedAgent.id, slotPath: only });
      }
      return;
    }
    if (
      view.slotPath &&
      !selectedAgent.slots.some((slot) => slot.path === view.slotPath)
    ) {
      setView({ agentId: selectedAgent.id, slotPath: null });
    }
  }, [selectedAgent, view]);

  const listed = useMemo(() => {
    if (view === "library" || !selectedAgent) {
      return { groups: [] as SkillGroup[], slotByName: new Map<string, string>() };
    }
    const slots = view.slotPath
      ? selectedAgent.slots.filter((slot) => slot.path === view.slotPath)
      : selectedAgent.slots;
    if (slots.length <= 1) {
      const slot = slots[0];
      const slotByName = new Map<string, string>();
      const groups: SkillGroup[] = [];
      if (slot) {
        for (const group of slot.groups) {
          const skills = group.skills.map((skill) => {
            slotByName.set(skill.name, slot.path);
            return { ...skill, slotPath: slot.path };
          });
          groups.push({ source: group.source, skills });
        }
      }
      return { groups, slotByName };
    }
    const groups: SkillGroup[] = [];
    const slotByName = new Map<string, string>();
    const nameCount = new Map<string, number>();
    // Expected install is per-Agent: one「未安装」row, install into first writable dir.
    const notInstalledSlotByName = new Map<string, string>();
    for (const slot of slots) {
      for (const group of slot.groups) {
        for (const skill of group.skills) {
          nameCount.set(skill.name, (nameCount.get(skill.name) ?? 0) + 1);
          if (group.source === "notInstalled") {
            const prev = notInstalledSlotByName.get(skill.name);
            if (!prev) {
              notInstalledSlotByName.set(skill.name, slot.path);
            } else {
              const prevWritable =
                slots.find((item) => item.path === prev)?.writable ?? false;
              if (!prevWritable && slot.writable) {
                notInstalledSlotByName.set(skill.name, slot.path);
              }
            }
          }
        }
      }
    }
    const pathLabels = shortPaths(slots.map((slot) => slot.path));
    for (const slot of slots) {
      for (const group of slot.groups) {
        for (const skill of group.skills) {
          if (group.source === "notInstalled") {
            if (notInstalledSlotByName.get(skill.name) !== slot.path) {
              continue;
            }
          }
          const collide =
            group.source !== "notInstalled" &&
            (nameCount.get(skill.name) ?? 0) > 1;
          const display = {
            ...skill,
            slotPath: slot.path,
            description:
              group.source === "notInstalled"
                ? (skill.description ?? "")
                : [skill.description, pathLabels.get(slot.path) ?? slot.path]
                    .filter(Boolean)
                    .join(" · "),
          };
          let bucket = groups.find((item) => item.source === group.source);
          if (!bucket) {
            bucket = { source: group.source, skills: [] };
            groups.push(bucket);
          }
          bucket.skills.push(display);
          if (
            group.source === "notInstalled" ||
            (!collide && (!slotByName.has(skill.name) || slot.writable))
          ) {
            slotByName.set(skill.name, slot.path);
          }
        }
      }
    }
    return { groups, slotByName };
  }, [selectedAgent, view]);

  function pathFor(name: string): string | null {
    return listed.slotByName.get(name) ?? null;
  }

  async function revealSkillDirectory(name: string, slotPathArg?: string) {
    const slotPath = slotPathArg ?? pathFor(name);
    if (!slotPath) {
      onError("没有可打开的目录");
      return;
    }
    const dir = skillFolderPath(slotPath, name);
    try {
      await invoke("reveal_path", { path: dir });
      onError(null);
    } catch (e) {
      onError(formatInvokeError(e));
    }
  }

  function namesFromKeys(keys: string[]): string[] {
    return [...new Set(keys.map((key) => parseSkillRowKey(key).name))];
  }

  function sharedSlotPath(keys: string[]): string | null {
    const paths = new Set<string>();
    for (const key of keys) {
      const parsed = parseSkillRowKey(key);
      const path = parsed.slotPath ?? pathFor(parsed.name);
      if (path) {
        paths.add(path);
      }
    }
    if (paths.size === 1) {
      return [...paths][0];
    }
    if (paths.size > 1) {
      onError("这些 skill 不在同一个目录，请先选中具体目录再一起操作");
    }
    return null;
  }

  function slotForPath(path: string | null): SlotScan | null {
    if (!path || !selectedAgent) {
      return null;
    }
    return selectedAgent.slots.find((slot) => slot.path === path) ?? null;
  }

  const listSlot: SlotScan | null =
    view === "library"
      ? null
      : (selectedSlot ??
        (selectedAgent && selectedAgent.slots.length > 0
          ? {
              path: "",
              writable: selectedAgent.slots.some((slot) => slot.writable),
              groups: listed.groups,
              lockRepair: null,
            }
          : null));

  const detailSlot =
    view !== "library" && selectedSkill?.slotPath
      ? (selectedAgent?.slots.find((slot) => slot.path === selectedSkill.slotPath) ??
        null)
      : selectedSlot;

  useEffect(() => {
    const pending = pendingOpenRef.current;
    pendingOpenRef.current = null;
    setCheckedSkills({});
    setCliWarnings([]);
    setCliMessage(null);
    setPendingTargetPick(null);
    setPendingImportNames(null);
    setPendingImportAll(null);
    setPendingTransfer(null);
    setPendingDelete(null);
    setPendingLibraryDelete(null);
    setPendingDedupe(null);
    setPendingUpgradeAdopt(null);
    setPendingLockRepair(null);
    setLockRepairBusyMode(null);
    setCopyDiffSkill(null);
    setCopyDiffFiles([]);
    setCopyDiffPath(null);
    setCopyDiffSides(null);
    setStatusFilter(inboxFilterRef.current ?? "all");
    inboxFilterRef.current = null;
    setScopeFilter("all");
    setPendingLibraryMeta(null);
    setPendingLibraryInstallNames(null);
    setPendingLibraryExpected(null);
    const pendingLibrary = pendingLibraryOpenRef.current;
    pendingLibraryOpenRef.current = null;
    if (pendingLibrary && view === "library") {
      const current = pageRef.current;
      const row = current
        ? buildLibraryRows(current).find((item) => item.name === pendingLibrary)
        : null;
      if (row) {
        openLibrarySkill(row);
      }
      return;
    }
    if (pending) {
      const current = pageRef.current;
      setSelectedSkill(
        current
          ? findSkill(current, pending.agentId, pending.slotPath, pending.name)
          : null,
      );
      if (pending.showDiff) {
        setDiffPreview(true);
      }
      const inboxAction = pendingInboxActionRef.current;
      pendingInboxActionRef.current = null;
      if (inboxAction) {
        if (inboxAction.source === "localOnly") {
          setPendingImportNames([skillRowKey(inboxAction.name, inboxAction.slotPath)]);
        } else if (inboxAction.source === "upgradable") {
          void runUpgrade([inboxAction.name]);
        }
      }
      return;
    }
    setSelectedSkill(null);
  }, [view]);

  const otherTargets: OtherAgentTarget[] = useMemo(
    () =>
      (page?.agents ?? []).flatMap((agent) =>
        agent.slots
          .filter((slot) => slot.writable)
          .map((slot) => ({ agent, slotPath: slot.path })),
      ),
    [page],
  );

  function transferTargetsExcluding(sourceSlot: string | null): OtherAgentTarget[] {
    if (!sourceSlot) {
      return otherTargets;
    }
    return otherTargets.filter((target) => target.slotPath !== sourceSlot);
  }

  const transferPathLabels = useMemo(
    () => shortPaths(otherTargets.map((target) => target.slotPath)),
    [otherTargets],
  );

  function transferTargetLabel(target: OtherAgentTarget): string {
    return `${target.agent.displayName} · ${transferPathLabels.get(target.slotPath) ?? target.slotPath}`;
  }

  useEffect(() => {
    const sourceSlot = copyDiffSkill
      ? (pendingTransfer?.skillNames
          .map((key) => parseSkillRowKey(key))
          .find((item) => item.name === copyDiffSkill)?.slotPath ??
        listed.slotByName.get(copyDiffSkill) ??
        null)
      : null;
    if (!pendingTransfer || !copyDiffSkill || !sourceSlot) {
      setCopyDiffFiles([]);
      setCopyDiffPath(null);
      setCopyDiffSides(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const files = await invoke<string[]>("list_skill_copy_diff_files", {
          sourceSlot,
          targetSlot: pendingTransfer.targetSlot,
          skillName: copyDiffSkill,
        });
        if (cancelled) {
          return;
        }
        setCopyDiffFiles(files);
        setCopyDiffPath(null);
        setCopyDiffSides(null);
        onError(null);
      } catch (e) {
        if (!cancelled) {
          setCopyDiffFiles([]);
          setCopyDiffPath(null);
          setCopyDiffSides(null);
          onError(e instanceof Error ? e.message : String(e));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pendingTransfer, copyDiffSkill, listed, onError]);

  useEffect(() => {
    if (!selectedSkill) {
      setPreview(null);
      setPreviewError(null);
      setPreviewLoading(false);
      return;
    }
    let cancelled = false;
    setPreviewLoading(true);
    setPreviewError(null);
    const slotPath =
      view === "library"
        ? null
        : (selectedSkill.slotPath ?? selectedSlot?.path ?? null);
    void (async () => {
      try {
        const result = await invoke<SkillPreviewData>("read_skill_preview", {
          skillName: selectedSkill.skill.name,
          slotPath,
        });
        if (!cancelled) {
          setPreview(result);
          setPreviewLoading(false);
        }
      } catch (e) {
        if (!cancelled) {
          setPreview(null);
          setPreviewError(e instanceof Error ? e.message : String(e));
          setPreviewLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedSkill, selectedSlot?.path, view]);

  useEffect(() => {
    const slotPath = selectedSkill?.slotPath ?? null;
    // Library「查看差异」also carries slotPath + source=modified without leaving 技能库.
    if (!selectedSkill || selectedSkill.source !== "modified" || !slotPath) {
      setDiffFiles([]);
      setSelectedDiffPath(null);
      setDiffSides(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const files = await invoke<string[]>("list_skill_diff_files", {
          slotPath,
          skillName: selectedSkill.skill.name,
        });
        if (cancelled) {
          return;
        }
        setDiffFiles(files);
        const first = files[0];
        if (first) {
          const sides = await invoke<SkillDiffSides>("read_skill_diff_file", {
            slotPath,
            skillName: selectedSkill.skill.name,
            relativePath: first,
          });
          if (cancelled) {
            return;
          }
          setSelectedDiffPath(first);
          setDiffSides(sides);
        } else {
          setSelectedDiffPath(null);
          setDiffSides(null);
        }
        onError(null);
      } catch (e) {
        if (!cancelled) {
          setDiffFiles([]);
          setSelectedDiffPath(null);
          setDiffSides(null);
          onError(e instanceof Error ? e.message : String(e));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedSkill, view, onError]);

  const libraryRows = useMemo(
    () => (page ? buildLibraryRows(page) : []),
    [page],
  );

  function openSkill(skill: SkillEntry, source: string, showDiff = false) {
    cancelDrawerClose();
    setSelectedSkill({
      skill,
      source,
      agentId: selectedAgent?.id,
      slotPath: skill.slotPath ?? pathFor(skill.name) ?? selectedSlot?.path,
    });
    setSelectedDiffPath(null);
    setDiffSides(null);
    setDiffPreview(showDiff);
  }

  function openLibrarySkill(row: LibrarySkillRow) {
    cancelDrawerClose();
    setSelectedSkill({
      skill: libraryEntryAsSkill(row),
      source: row.summarySource,
    });
    setSelectedDiffPath(null);
    setDiffSides(null);
    setDiffPreview(false);
  }

  function toggleLibrarySkill(row: LibrarySkillRow) {
    if (sameOpenSkillRow(selectedSkill?.skill ?? null, row)) {
      closeDrawer();
      return;
    }
    openLibrarySkill(row);
  }

  function toggleSkill(skill: SkillEntry, source: string) {
    if (sameOpenSkillRow(selectedSkill?.skill ?? null, skill)) {
      closeDrawer();
      return;
    }
    openSkill(skill, source);
  }

  async function openDiffFile(relativePath: string) {
    const slotPath = selectedSkill?.slotPath ?? null;
    if (!selectedSkill || !slotPath) {
      return;
    }
    try {
      const sides = await invoke<SkillDiffSides>("read_skill_diff_file", {
        slotPath,
        skillName: selectedSkill.skill.name,
        relativePath,
      });
      setSelectedDiffPath(relativePath);
      setDiffSides(sides);
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  }

  function selectAgent(agent: AgentScan, slotPath?: string | null) {
    setView({
      agentId: agent.id,
      slotPath:
        slotPath === undefined
          ? agent.slots.length > 1
            ? null
            : (agent.slots[0]?.path ?? null)
          : slotPath,
    });
  }

  const finishCloseDrawer = useCallback(() => {
    setSelectedSkill(null);
    setSelectedDiffPath(null);
    setDiffSides(null);
    setDiffFiles([]);
    setDiffPreview(false);
  }, []);
  const {
    entered: drawerEntered,
    exiting: drawerExiting,
    startClose: closeDrawer,
    cancelClose: cancelDrawerClose,
  } = useDrawerMotion(selectedSkill !== null && !crossInbox, finishCloseDrawer);

  function applyFilter(query: string) {
    setNameQuery(query);
  }

  async function saveLibraryMeta(
    row: LibrarySkillRow,
    input: {
      scope: SkillScope;
      project: string;
      note: string;
      expires: string;
    },
  ) {
    const busyId = beginBusy();
    if (busyId == null) {
      return;
    }
    try {
      await invoke("set_skill_meta", {
        skillName: row.name,
        scope: input.scope,
        project: input.project,
        note: input.note,
        expires: input.expires,
      });
      setPendingLibraryMeta(null);
      const result = await refresh(nameQuery);
      if (view === "library" && selectedSkill?.skill.name === row.name) {
        const rows = buildLibraryRows(result);
        const next = rows.find((r) => r.name === row.name) ?? null;
        if (next) {
          openLibrarySkill(next);
        } else {
          setSelectedSkill(null);
        }
      }
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy(busyId);
    }
  }

  async function toggleSkillStarred(skillName: string, starred: boolean) {
    const busyId = beginBusy();
    if (busyId == null) {
      return;
    }
    try {
      await invoke("set_skill_starred", { skillName, starred });
      await refresh(nameQuery);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy(busyId);
    }
  }

  async function setInstallScope(skillName: string, agentIds: string[], scope: InstallScope) {
    const busyId = beginBusy();
    if (busyId == null) {
      return;
    }
    try {
      await invoke("set_expected_install", {
        skillName,
        agentIds,
        machines: machinesForScope(scope, machineName),
      });
      await refresh(nameQuery);
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy(busyId);
    }
  }

  async function saveLibraryExpected(
    row: LibrarySkillRow,
    agentIds: string[],
    machinesText: string,
  ) {
    const busyId = beginBusy();
    if (busyId == null) {
      return;
    }
    const machines = machinesText
      .split(/[,，]/)
      .map((m) => m.trim())
      .filter((m) => m.length > 0);
    try {
      await invoke("set_expected_install", {
        skillName: row.name,
        agentIds,
        machines,
      });
      setPendingLibraryExpected(null);
      const result = await refresh(nameQuery);
      if (view === "library" && selectedSkill?.skill.name === row.name) {
        const rows = buildLibraryRows(result);
        const next = rows.find((r) => r.name === row.name) ?? null;
        if (next) {
          openLibrarySkill(next);
        } else {
          setSelectedSkill(null);
        }
      } else if (selectedSkill?.skill.name === row.name) {
        const refreshed = findSkill(
          result,
          selectedAgent?.id ?? "",
          selectedSkill.slotPath ?? selectedSlot?.path ?? "",
          selectedSkill.skill.name,
        );
        if (refreshed) {
          setSelectedSkill(refreshed);
        } else {
          setSelectedSkill(null);
        }
      }
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy(busyId);
    }
  }

  async function installSkillAt(
    skillName: string,
    slotPath: string,
    agentId?: string,
  ) {
    const busyId = beginBusy(`正在安装「${skillName}」…`);
    if (busyId == null) {
      return;
    }
    try {
      await invoke("install_skill", {
        slotPath,
        skillName,
      });
      const result = await refresh(nameQuery);
      if (view === "library") {
        const rows = buildLibraryRows(result);
        const row = rows.find((r) => r.name === skillName) ?? null;
        if (row) {
          openLibrarySkill(row);
        }
      } else if (agentId ?? selectedAgent?.id) {
        const refreshed = findSkill(
          result,
          agentId ?? selectedAgent?.id ?? "",
          slotPath,
          skillName,
        );
        if (refreshed) {
          setSelectedSkill(refreshed);
        }
      }
      onError(`已把「${skillName}」安装到当前目录`, "info");
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy(busyId);
    }
  }

  async function installSelected(slotPath?: string, agentId?: string) {
    const target = selectedSkill
      ? skillInstallTarget(
          {
            name: selectedSkill.skill.name,
            slotPath: slotPath ?? selectedSkill.slotPath,
          },
          selectedSlot?.path ?? null,
        )
      : null;
    if (!target) {
      return;
    }
    await installSkillAt(target.skillName, target.slotPath, agentId);
  }

  async function installClickedSkill(skill: SkillEntry) {
    const target = installTargetForClickedRow(
      skill,
      selectedSkill
        ? { name: selectedSkill.skill.name, slotPath: selectedSkill.slotPath }
        : null,
      selectedSlot?.path ?? pathFor(skill.name),
    );
    if (!target) {
      onError("没有可安装的目录");
      return;
    }
    openSkill(skill, "notInstalled");
    await installSkillAt(target.skillName, target.slotPath, selectedAgent?.id);
  }

  async function overwriteSelected() {
    const slotPath = selectedSkill?.slotPath ?? null;
    if (!selectedSkill || !slotPath) {
      return;
    }
    if (pendingSingleSync !== "overwrite") {
      setPendingSingleSync("overwrite");
      return;
    }
    const busyId = beginBusy();
    if (busyId == null) {
      return;
    }
    try {
      await invoke("overwrite_from_library", {
        slotPath,
        skillName: selectedSkill.skill.name,
      });
      const result = await refresh(nameQuery);
      const refreshed = findSkill(
        result,
        selectedAgent?.id ?? "",
        slotPath,
        selectedSkill.skill.name,
      );
      if (refreshed) {
        setSelectedSkill(refreshed);
      }
      setPendingSingleSync(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy(busyId);
    }
  }

  async function adoptSelected() {
    const slotPath = selectedSkill?.slotPath ?? null;
    if (!selectedSkill || !slotPath) {
      return;
    }
    if (pendingSingleSync !== "adopt") {
      setPendingSingleSync("adopt");
      return;
    }
    const busyId = beginBusy();
    if (busyId == null) {
      return;
    }
    try {
      await invoke("adopt_from_slot", {
        slotPath,
        skillName: selectedSkill.skill.name,
      });
      const result = await refresh(nameQuery);
      const refreshed = findSkill(
        result,
        selectedAgent?.id ?? "",
        slotPath,
        selectedSkill.skill.name,
      );
      if (refreshed) {
        setSelectedSkill(refreshed);
      }
      setPendingSingleSync(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy(busyId);
    }
  }

  const libraryDuplicateMarks = useMemo(() => {
    const marks = new Map<string, string>();
    for (const group of duplicateGroups) {
      if (group.kind !== "name") {
        continue;
      }
      marks.set(group.key, duplicateMarkText(group, new Set()));
    }
    return marks;
  }, [duplicateGroups]);

  const libraryMultiInstallMarks = useMemo(() => {
    const marks = new Map<string, string>();
    for (const group of duplicateGroups) {
      if (group.kind !== "multiInstall") {
        continue;
      }
      marks.set(group.key, duplicateMarkText(group, new Set()));
    }
    return marks;
  }, [duplicateGroups]);

  const agentDuplicateMarks = useMemo(() => {
    const marks = new Map<string, string>();
    if (view === "library" || !selectedAgent) {
      return marks;
    }
    const slots = view.slotPath
      ? selectedAgent.slots.filter((slot) => slot.path === view.slotPath)
      : selectedAgent.slots;
    const paths = new Set(slots.map((slot) => slot.path));
    for (const group of duplicateGroups) {
      if (group.kind !== "name") {
        continue;
      }
      if (!group.locations.some((loc) => paths.has(loc.slotPath))) {
        continue;
      }
      marks.set(group.key, duplicateMarkText(group, paths));
    }
    return marks;
  }, [duplicateGroups, selectedAgent, view]);

  const agentMultiInstallMarks = useMemo(() => {
    const marks = new Map<string, string>();
    if (view === "library" || !selectedAgent) {
      return marks;
    }
    const slots = view.slotPath
      ? selectedAgent.slots.filter((slot) => slot.path === view.slotPath)
      : selectedAgent.slots;
    const paths = new Set(slots.map((slot) => slot.path));
    for (const group of duplicateGroups) {
      if (group.kind !== "multiInstall") {
        continue;
      }
      if (!group.locations.some((loc) => paths.has(loc.slotPath))) {
        continue;
      }
      marks.set(group.key, duplicateMarkText(group, paths));
    }
    return marks;
  }, [duplicateGroups, selectedAgent, view]);

  const filteredVisibleNames = useMemo(() => {
    const names = new Set<string>();
    for (const group of listed.groups) {
      for (const skill of group.skills) {
        if (
          !agentSkillVisible(
            skill,
            group.source,
            nameQuery,
            statusFilter,
            scopeFilter,
            agentDuplicateMarks,
            agentMultiInstallMarks,
          )
        ) {
          continue;
        }
        names.add(skillRowKey(skill.name, skill.slotPath));
      }
    }
    return names;
  }, [
    agentDuplicateMarks,
    agentMultiInstallMarks,
    listed,
    statusFilter,
    scopeFilter,
    nameQuery,
  ]);

  const checkedKeys = Object.entries(checkedSkills)
    .filter(([key, checked]) => checked && filteredVisibleNames.has(key))
    .map(([key]) => key);

  function clearCliResult() {
    setCliWarnings([]);
    setCliMessage(null);
  }

  function toggleChecked(name: string, checked: boolean) {
    setCheckedSkills((prev) => ({ ...prev, [name]: checked }));
    setPendingDelete(null);
  }

  function toggleAllChecked(names: string[], checked: boolean) {
    setCheckedSkills((prev) => {
      const next = { ...prev };
      for (const name of names) {
        next[name] = checked;
      }
      return next;
    });
    setPendingDelete(null);
  }

  function openTransferPick(mode: "copy" | "migrate", skillNames: string[]) {
    if (skillNames.length === 0) {
      return;
    }
    const sourceSlot = sharedSlotPath(skillNames);
    if (!sourceSlot) {
      return;
    }
    if (transferTargetsExcluding(sourceSlot).length === 0) {
      onError("没有可写入的其他目录");
      return;
    }
    setPendingDelete(null);
    setPendingTransfer(null);
    setPendingLockRepair(null);
    setPendingTargetPick({ mode, skillNames });
    onError(null);
  }

  async function beginDelete(skillNames: string[]) {
    const slotPath = sharedSlotPath(skillNames);
    const slot = slotForPath(slotPath);
    if (skillNames.length === 0 || !slotPath || !slot?.writable) {
      return;
    }
    const busyId = beginBusy();
    if (busyId == null) {
      return;
    }
    try {
      const preview = await invoke<DeleteSkillsPreview>("preview_delete_slot_skills", {
        slotPath,
        skillNames: namesFromKeys(skillNames),
      });
      setPendingDelete({
        skillNames,
        preview,
        alsoDeleteLibrary: false,
      });
      setPendingLibraryDelete(null);
      setPendingTransfer(null);
      setPendingTargetPick(null);
      setPendingLockRepair(null);
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy(busyId);
    }
  }

  async function confirmDelete() {
    if (!pendingDelete) {
      return;
    }
    const busyId = beginBusy();
    if (busyId == null) {
      return;
    }
    const slotPath = sharedSlotPath(pendingDelete.skillNames);
    if (!slotPath) {
      endBusy(busyId);
      return;
    }
    const deleteNames = namesFromKeys(pendingDelete.skillNames);
    const singleName = deleteNames.length === 1 ? deleteNames[0] : null;
    const alsoDeleteLibrary =
      pendingDelete.alsoDeleteLibrary &&
      singleName !== null &&
      pendingDelete.preview.inLibrary.includes(singleName);
    try {
      await invoke("delete_slot_skills", {
        slotPath,
        skillNames: deleteNames,
        alsoDeleteLibrary,
      });
      setPendingDelete(null);
      setCheckedSkills({});
      setSelectedSkill(null);
      await refresh(nameQuery);
      await refreshDuplicates();
      onError("已从这台电脑上的目录删除", "info");
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy(busyId);
    }
  }

  async function beginLibraryDelete(skillNames: string[]) {
    if (skillNames.length === 0) {
      return;
    }
    const busyId = beginBusy();
    if (busyId == null) {
      return;
    }
    try {
      const preview = await invoke<DeleteLibrarySkillsPreview>(
        "preview_delete_library_skills",
        { skillNames },
      );
      setPendingLibraryDelete({ skillNames, preview });
      setPendingDelete(null);
      setPendingTransfer(null);
      setPendingTargetPick(null);
      setPendingLockRepair(null);
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy(busyId);
    }
  }

  async function confirmLibraryDelete() {
    if (!pendingLibraryDelete) {
      return;
    }
    const busyId = beginBusy();
    if (busyId == null) {
      return;
    }
    try {
      await invoke("delete_library_skills", {
        skillNames: pendingLibraryDelete.skillNames,
      });
      setPendingLibraryDelete(null);
      setCheckedSkills({});
      setSelectedSkill(null);
      await refresh(nameQuery);
      await refreshDuplicates();
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy(busyId);
    }
  }

  async function openCopyDiffFile(relativePath: string) {
    const sourceSlot = copyDiffSkill
      ? (pendingTransfer?.skillNames
          .map((key) => parseSkillRowKey(key))
          .find((item) => item.name === copyDiffSkill)?.slotPath ??
        pathFor(copyDiffSkill))
      : null;
    if (!pendingTransfer || !copyDiffSkill || !sourceSlot) {
      return;
    }
    try {
      const sides = await invoke<SkillDiffSides>("read_skill_copy_diff_file", {
        sourceSlot,
        targetSlot: pendingTransfer.targetSlot,
        skillName: copyDiffSkill,
        relativePath,
      });
      setCopyDiffPath(relativePath);
      setCopyDiffSides(sides);
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  }

  async function runTransferToTargets(
    mode: "copy" | "migrate",
    skillNames: string[],
    targetSlotPaths: string[],
  ) {
    const sourceSlot = sharedSlotPath(skillNames);
    if (!sourceSlot || skillNames.length === 0 || targetSlotPaths.length === 0) {
      return;
    }
    const busyId = beginBusy();
    if (busyId == null) {
      return;
    }
    const eligible = transferTargetsExcluding(sourceSlot);
    const targets = targetSlotPaths
      .map((path) => eligible.find((t) => t.slotPath === path))
      .filter((t): t is OtherAgentTarget => t != null);
    if (targets.length === 0) {
      endBusy(busyId);
      onError("请先选择目标目录");
      return;
    }
    setPendingTargetPick(null);
    try {
      for (let i = 0; i < targets.length; i += 1) {
        const target = targets[i];
        const result = await invoke<CopySkillsResult>("copy_skills", {
          sourceSlot,
          skillNames: namesFromKeys(skillNames),
          targetSlot: target.slotPath,
        });
        if (result.needsConfirm.length > 0) {
          setPendingTransfer({
            mode,
            targetSlot: target.slotPath,
            targetLabel: transferTargetLabel(target),
            skillNames,
            needsConfirm: result.needsConfirm,
            remainingTargets: targets.slice(i + 1).map((t) => ({
              slotPath: t.slotPath,
              label: transferTargetLabel(t),
            })),
          });
          setCopyDiffSkill(result.needsConfirm[0] ?? null);
          setCopyDiffPath(null);
          setCopyDiffSides(null);
          onError(null);
          return;
        }
      }
      if (mode === "migrate") {
        await invoke("delete_slot_skills", {
          slotPath: sourceSlot,
          skillNames: namesFromKeys(skillNames),
          alsoDeleteLibrary: false,
        });
      }
      setPendingTransfer(null);
      setCheckedSkills({});
      await refresh(nameQuery);
      await refreshDuplicates();
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy(busyId);
    }
  }

  async function confirmCopyOverwrite() {
    if (!pendingTransfer) {
      return;
    }
    const busyId = beginBusy();
    if (busyId == null) {
      return;
    }
    const sourceSlot = sharedSlotPath(pendingTransfer.skillNames);
    if (!sourceSlot) {
      endBusy(busyId);
      return;
    }
    try {
      const overwriteNames =
        pendingTransfer.mode === "migrate"
          ? namesFromKeys(pendingTransfer.skillNames)
          : pendingTransfer.needsConfirm;
      await invoke("copy_skills_overwrite", {
        sourceSlot,
        skillNames: overwriteNames,
        targetSlot: pendingTransfer.targetSlot,
      });

      const remaining = pendingTransfer.remainingTargets;
      for (let i = 0; i < remaining.length; i += 1) {
        const target = remaining[i];
        const result = await invoke<CopySkillsResult>("copy_skills", {
          sourceSlot,
          skillNames: namesFromKeys(pendingTransfer.skillNames),
          targetSlot: target.slotPath,
        });
        if (result.needsConfirm.length > 0) {
          setPendingTransfer({
            mode: pendingTransfer.mode,
            targetSlot: target.slotPath,
            targetLabel: target.label,
            skillNames: pendingTransfer.skillNames,
            needsConfirm: result.needsConfirm,
            remainingTargets: remaining.slice(i + 1),
          });
          setCopyDiffSkill(result.needsConfirm[0] ?? null);
          setCopyDiffPath(null);
          setCopyDiffSides(null);
          onError(null);
          return;
        }
      }

      if (pendingTransfer.mode === "migrate") {
        await invoke("delete_slot_skills", {
          slotPath: sourceSlot,
          skillNames: namesFromKeys(pendingTransfer.skillNames),
          alsoDeleteLibrary: false,
        });
      }

      setPendingTransfer(null);
      setCopyDiffSkill(null);
      setCheckedSkills({});
      await refresh(nameQuery);
      await refreshDuplicates();
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy(busyId);
    }
  }

  function openLibraryInstall(names: string[]) {
    const installable = names.filter(
      (name) =>
        writableNotInstalledSlots(page?.agents ?? [], name).length > 0,
    );
    if (installable.length === 0) {
      onError("没有可以安装的 Agent");
      return;
    }
    setPendingLockRepair(null);
    setPendingLibraryInstallNames(installable);
    onError(null);
  }

  async function confirmLibraryInstall(skillNames: string[], slotPaths: string[]) {
    if (skillNames.length === 0 || slotPaths.length === 0) {
      return;
    }
    const busyLabel =
      skillNames.length === 1
        ? `正在安装「${skillNames[0]}」…`
        : `正在安装 ${skillNames.length} 个 skill…`;
    const busyId = beginBusy(busyLabel);
    if (busyId == null) {
      return;
    }
    try {
      const agents = page?.agents ?? [];
      const installed: { skillName: string; slotPath: string }[] = [];
      for (const skillName of skillNames) {
        const applicable = writableNotInstalledSlots(agents, skillName)
          .map((candidate) => candidate.slotPath)
          .filter((path) => slotPaths.includes(path));
        if (applicable.length === 0) {
          continue;
        }
        await invoke("install_skill_to_slots", {
          skillName,
          slotPaths: applicable,
        });
        for (const slotPath of applicable) {
          installed.push({ skillName, slotPath });
        }
      }
      if (installed.length === 0) {
        throw new Error("这些 skill 在所选 Agent 里都已经装过，或不适用");
      }
      setPendingLibraryInstallNames(null);
      setCheckedSkills({});
      const result = await refresh(nameQuery);
      if (
        view === "library" &&
        selectedSkill &&
        skillNames.includes(selectedSkill.skill.name)
      ) {
        const rows = buildLibraryRows(result);
        const next =
          rows.find((r) => r.name === selectedSkill.skill.name) ?? null;
        if (next) {
          openLibrarySkill(next);
        }
      }
      onError(
        installed.length === 1
          ? `已安装「${installed[0].skillName}」`
          : `已安装 ${installed.length} 处`,
        "info",
      );
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy(busyId);
    }
  }

  function openLibraryDiff(row: LibrarySkillRow) {
    if (!page) {
      onError("没有可查看差异的 Agent");
      return;
    }
    const hit = findModifiedSlot(page, row.name);
    if (!hit) {
      onError("没有可查看差异的 Agent");
      return;
    }
    // Stay on 技能库 — switching to Agent remounts the list (jitter) and used to
    // forget showDiff, so the first click opened content instead of the diff drawer.
    cancelDrawerClose();
    const entry = libraryEntryAsSkill(row);
    setSelectedSkill({
      skill: { ...entry, slotPath: hit.slotPath },
      source: "modified",
      agentId: hit.agent.id,
      slotPath: hit.slotPath,
    });
    setSelectedDiffPath(null);
    setDiffSides(null);
    setDiffPreview(true);
  }

  function sourceOfChecked(key: string): string | null {
    const parsed = parseSkillRowKey(key);
    for (const group of listed.groups) {
      if (
        group.skills.some(
          (s) =>
            s.name === parsed.name &&
            (!parsed.slotPath || !s.slotPath || s.slotPath === parsed.slotPath),
        )
      ) {
        return group.source;
      }
    }
    return null;
  }

  const checkedUpgradable = checkedKeys
    .filter((key) => sourceOfChecked(key) === "upgradable")
    .map((key) => parseSkillRowKey(key).name);
  const slotUpgradableNames = useMemo(() => {
    const names: string[] = [];
    for (const group of listed.groups) {
      if (group.source !== "upgradable") {
        continue;
      }
      for (const skill of group.skills) {
        names.push(skill.name);
      }
    }
    return names;
  }, [listed]);
  const selectedLockRepair = selectedSlot?.lockRepair ?? null;
  const missingLockNames = useMemo(
    () => new Set(selectedLockRepair?.skillNames ?? []),
    [selectedLockRepair?.skillNames],
  );
  const canRepairLock = missingLockNames.size > 0;
  const checkedDuplicates = [
    ...new Set(
      checkedKeys
        .map((key) => parseSkillRowKey(key).name)
        .filter((name) => agentDuplicateMarks.has(name)),
    ),
  ];
  const checkedLocalOnly = checkedKeys.filter((key) => {
    if (sourceOfChecked(key) !== "localOnly") {
      return false;
    }
    const parsed = parseSkillRowKey(key);
    for (const group of listed.groups) {
      const skill = group.skills.find(
        (item) =>
          item.name === parsed.name &&
          (!parsed.slotPath || item.slotPath === parsed.slotPath),
      );
      if (skill) {
        return !skill.ignored;
      }
    }
    return false;
  });
  const checkedModified = checkedKeys.filter(
    (key) => sourceOfChecked(key) === "modified",
  );
  const allCheckedModified =
    checkedKeys.length > 0 && checkedModified.length === checkedKeys.length;

  function openImportNames(skillNames: string[]) {
    if (skillNames.length === 0) {
      onError("请勾选「未入库」的 skill 再收入库");
      return;
    }
    setPendingDelete(null);
    setPendingImportAll(null);
    setPendingTransfer(null);
    setPendingTargetPick(null);
    setPendingLockRepair(null);
    setPendingImportNames(skillNames);
    onError(null);
  }

  function openImportBatch() {
    openImportNames(checkedLocalOnly);
  }

  async function beginImportAllLocal() {
    const busyId = beginBusy("正在扫描本机 skill…");
    if (busyId == null) {
      return;
    }
    try {
      const preview = await invoke<ImportAllLocalPreview>(
        "preview_import_all_local_skills",
      );
      setPendingImportAll(preview);
      setPendingImportNames(null);
      setPendingDelete(null);
      setPendingDedupe(null);
      setPendingLockRepair(null);
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy(busyId);
    }
  }

  async function confirmImportAllLocal(machines: string[]) {
    if (!pendingImportAll) {
      return;
    }
    const busyId = beginBusy("正在收入库…");
    if (busyId == null) {
      return;
    }
    try {
      const result = await invoke<ImportAllLocalResult>("import_all_local_skills", {
        machines,
      });
      setPendingImportAll(null);
      await refresh(nameQuery);
      await refreshDuplicates();
      if (result.warnings.length > 0) {
        onError(
          `已收入 ${result.imported.length} 个，跳过已在库 ${result.skippedInLibrary.length} 个。部分失败：${result.warnings.join("；")}`,
          "warn",
        );
      } else if (result.imported.length === 0) {
        onError("没有新的 skill 需要收入库。", "info");
      } else {
        onError(
          `已收入 ${result.imported.length} 个；跳过已在库 ${result.skippedInLibrary.length} 个。`,
          "info",
        );
      }
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy(busyId);
    }
  }

  async function confirmImportBatch(agentIds: string[], machines: string[]) {
    const slotPath = pendingImportNames ? sharedSlotPath(pendingImportNames) : null;
    if (!pendingImportNames || pendingImportNames.length === 0) {
      return;
    }
    if (!slotPath) {
      onError("没有可收入库的目录");
      return;
    }
    const busyId = beginBusy(`正在收入库（${pendingImportNames.length} 个）…`);
    if (busyId == null) {
      return;
    }
    if (agentIds.length === 0) {
      endBusy(busyId);
      onError("请至少勾选一个 Agent");
      return;
    }
    try {
      await invoke("import_skills", {
        slotPath,
        skillNames: namesFromKeys(pendingImportNames),
        agentIds,
        machines,
      });
      setPendingImportNames(null);
      setCheckedSkills({});
      setSelectedSkill(null);
      await refresh(nameQuery);
      await refreshDuplicates();
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy(busyId);
    }
  }

  function defaultKeepBySkill(groups: DuplicateGroup[]): Record<string, string> {
    const keepBySkill: Record<string, string> = {};
    for (const group of groups) {
      const writable = group.locations.filter((loc) => loc.writable);
      const preferred =
        writable.find((loc) => loc.agentId === "general") ?? writable[0];
      if (preferred) {
        keepBySkill[group.key] = preferred.slotPath;
      }
    }
    return keepBySkill;
  }

  async function beginDedupe(skillNames?: string[]) {
    const targets =
      skillNames && skillNames.length > 0 ? skillNames : checkedDuplicates;
    if (targets.length === 0) {
      onError("没有可清理的重复项");
      return;
    }
    const busyId = beginBusy("正在分析重复…");
    if (busyId == null) {
      return;
    }
    try {
      let groups = duplicateGroups.filter(
        (group) => group.kind === "name" && targets.includes(group.key),
      );
      if (groups.length === 0) {
        const all = await invoke<DuplicateGroup[]>("find_skill_duplicates");
        groups = all.filter(
          (group) => group.kind === "name" && targets.includes(group.key),
        );
        setDuplicateGroups(
          all.filter(
            (group) => group.kind === "name" || group.kind === "multiInstall",
          ),
        );
      }
      if (groups.length === 0) {
        onError("所选 skill 不是加载集内的可清理重复");
        return;
      }
      const names = groups.map((group) => group.key);
      const keepBySkill = defaultKeepBySkill(groups);
      const keepChoices = Object.entries(keepBySkill).map(([skillName, slotPath]) => ({
        skillName,
        slotPath,
      }));
      const preview = await invoke<DedupeCleanupPreview>("preview_dedupe_cleanup", {
        skillNames: names,
        keepChoices,
      });
      setPendingDedupe({
        skillNames: names,
        groups,
        keepBySkill,
        preview,
        skippedCount: targets.filter((name) => !names.includes(name)).length,
      });
      setPendingDelete(null);
      setPendingTransfer(null);
      setPendingLockRepair(null);
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy(busyId);
    }
  }

  async function applyDedupeKeep(nextKeep: Record<string, string>) {
    if (!pendingDedupe || busy) {
      return;
    }
    const keepChoices = Object.entries(nextKeep).map(([skillName, slotPath]) => ({
      skillName,
      slotPath,
    }));
    try {
      const preview = await invoke<DedupeCleanupPreview>("preview_dedupe_cleanup", {
        skillNames: pendingDedupe.skillNames,
        keepChoices,
      });
      setPendingDedupe({ ...pendingDedupe, keepBySkill: nextKeep, preview });
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  }

  async function confirmDedupe() {
    if (!pendingDedupe) {
      return;
    }
    const busyId = beginBusy("正在去重清理…");
    if (busyId == null) {
      return;
    }
    try {
      const keepChoices = Object.entries(pendingDedupe.keepBySkill).map(
        ([skillName, slotPath]) => ({ skillName, slotPath }),
      );
      await invoke("cleanup_duplicates", {
        skillNames: pendingDedupe.skillNames,
        keepChoices,
      });
      setPendingDedupe(null);
      setCheckedSkills({});
      setSelectedSkill(null);
      await refresh(nameQuery);
      await refreshDuplicates();
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy(busyId);
    }
  }

  async function runCheckUpdates(selectedNames?: string[]) {
    const busyId = beginBusy("正在检查更新…");
    if (busyId == null) {
      return;
    }
    try {
      const result = await invoke<SkillUpdateCheck>("check_skill_updates");
      const selection =
        selectedNames && selectedNames.length > 0
          ? new Set(selectedNames)
          : null;
      const next = selection
        ? result.upgradable.filter((name) => selection.has(name))
        : result.upgradable;
      setUpgradePromptHidden(false);
      setUpgradableNames(next);
      setCliWarnings(result.warnings);
      setCliMessage(result.message);
      const pageResult = await refresh(nameQuery, next);
      if (selection && selection.size === 1 && selectedAgent) {
        const only = [...selection][0];
        const slotPath = pathFor(only);
        const refreshed = slotPath
          ? findSkill(pageResult, selectedAgent.id, slotPath, only)
          : null;
        if (refreshed) {
          setSelectedSkill(refreshed);
        }
      }
      if (next.length === 0) {
        onError(
          selection ? "所选 skill 已是最新版。" : "全部已是最新版。",
          "info",
        );
      } else {
        onError(`发现 ${next.length} 个可升级。`, "info");
      }
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy(busyId);
    }
  }

  function runRepairLock(skillNames?: string[]) {
    const plan = selectedSlot?.lockRepair ?? null;
    const agentId = selectedAgent?.id;
    const slotPath = selectedSlot?.path;
    if (
      !plan ||
      !agentId ||
      !slotPath ||
      plan.skillNames.length === 0 ||
      busyRef.current
    ) {
      return;
    }
    const targets =
      skillNames && skillNames.length > 0
        ? skillNames.filter((name) => plan.skillNames.includes(name))
        : [...plan.skillNames];
    if (targets.length === 0) {
      return;
    }
    // Snapshot before confirm so a second click can't reuse stale counts.
    setPendingDelete(null);
    setPendingTransfer(null);
    setPendingDedupe(null);
    setPendingImportAll(null);
    setPendingImportNames(null);
    setPendingTargetPick(null);
    setPendingUpgradeAdopt(null);
    setPendingLockRepair({
      agentId,
      slotPath,
      agentLabel: selectedAgent?.displayName ?? agentId,
      cliAgent: plan.cliAgent,
      source: plan.source,
      skillNames: targets,
    });
    onError(null);
  }

  async function finishLockRepair(
    result: SkillLockRepairResult,
    targets: string[],
    source: string,
    via: "merge" | "cli",
    slotPath: string,
  ) {
    setCliWarnings(result.warnings);
    setCliMessage(result.message);
    const next = await refresh(nameQuery);
    await refreshDuplicates();
    const nextPlan =
      next.agents
        .find((a) => a.id === result.agentId)
        ?.slots.find((slot) => slot.path === slotPath)?.lockRepair ?? null;
    const stillMissing =
      result.stillMissing.length > 0
        ? result.stillMissing
        : (nextPlan?.skillNames ?? []).filter((name) => targets.includes(name));
    if (stillMissing.length > 0) {
      onError(
        via === "merge"
          ? `已合并 ${result.repaired.length} 个；仍有 ${stillMissing.length} 个未入锁：${stillMissing.join("、")}。对端没有这些条目时，可改用 CLI 按名安装，或标为未解决/只在本机。`
          : `已处理 ${result.repaired.length} 个；仍有 ${stillMissing.length} 个未入锁：${stillMissing.join("、")}。当前 CLI 发现集可能仍不含它们，或需从对端合并锁。来源推断为 ${source}。`,
        "warn",
      );
    } else {
      onError(
        via === "merge"
          ? `已从对端合并 ${result.repaired.length} 个锁条目。`
          : `已用 CLI 补全 ${result.repaired.length} 个，锁已对齐。`,
        "info",
      );
    }
  }

  async function confirmMergeLockFromPeer() {
    if (!pendingLockRepair) {
      return;
    }
    const peerPath = await pickSkillLockFile("选择对端 .skill-lock.json / skills-lock.json");
    if (!peerPath) {
      return;
    }
    const { agentId, slotPath, agentLabel, source, skillNames: targets } =
      pendingLockRepair;
    const count = targets.length;
    const busyId = beginBusy(`正在合并对端锁（${agentLabel} · ${count} 个）…`);
    if (busyId == null) {
      return;
    }
    setLockRepairBusyMode("merge");
    try {
      const result = await invoke<SkillLockRepairResult>("merge_skill_lock_from_peer", {
        agentId,
        slotPath,
        peerLockPath: peerPath,
        skillNames: targets,
      });
      await finishLockRepair(result, targets, source, "merge", slotPath);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setPendingLockRepair(null);
      setLockRepairBusyMode(null);
      endBusy(busyId);
    }
  }

  async function confirmRepairLockViaCli() {
    if (!pendingLockRepair) {
      return;
    }
    const { agentId, slotPath, agentLabel, source, skillNames: targets } =
      pendingLockRepair;
    const count = targets.length;
    const busyId = beginBusy(`正在用 CLI 按名安装（${agentLabel} · ${count} 个）…`);
    if (busyId == null) {
      return;
    }
    setLockRepairBusyMode("cli");
    try {
      const result = await invoke<SkillLockRepairResult>("repair_skill_lock", {
        agentId,
        slotPath,
        skillNames: targets,
      });
      await finishLockRepair(result, targets, source, "cli", slotPath);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setPendingLockRepair(null);
      setLockRepairBusyMode(null);
      endBusy(busyId);
    }
  }

  async function runUpgrade(names: string[]) {
    if (names.length === 0) {
      return;
    }
    const busyId = beginBusy(`正在升级（${names.length} 个）…`);
    if (busyId == null) {
      return;
    }
    try {
      const result = await invoke<SkillUpgradeResult>("upgrade_skills", {
        skillNames: names,
      });
      setCliWarnings(result.warnings);
      setCliMessage(result.message);
      const remaining = upgradableNames.filter((n) => !names.includes(n));
      setUpgradableNames(remaining);
      await refresh(nameQuery, remaining);
      await refreshDuplicates();
      if (result.librarySameNames.length > 0) {
        const slotPath = sharedSlotPath(result.librarySameNames);
        if (slotPath) {
          setPendingUpgradeAdopt({
            skillNames: result.librarySameNames,
            slotPath,
          });
        }
      }
      setCheckedSkills({});
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy(busyId);
    }
  }

  async function confirmUpgradeAdopt() {
    if (!pendingUpgradeAdopt) {
      return;
    }
    const busyId = beginBusy();
    if (busyId == null) {
      return;
    }
    try {
      await invoke("adopt_skills", {
        slotPath: pendingUpgradeAdopt.slotPath,
        skillNames: pendingUpgradeAdopt.skillNames,
      });
      setPendingUpgradeAdopt(null);
      await refresh(nameQuery);
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy(busyId);
    }
  }

  const drawerOpen = selectedSkill !== null;
  const detailContextLabel =
    view === "library"
      ? "库"
      : (page?.agents.find((agent) => agent.id === selectedSkill?.agentId)
          ?.displayName ?? "Agent");
  const detailStatusLabel = selectedSkill
    ? sourceLabel(selectedSkill.source)
    : "";
  const contextTitle =
    view === "library"
      ? "技能库"
      : (page?.agents.find((agent) => agent.id === view.agentId)?.displayName ??
        "Agent");
  const inboxItems = skillInboxItems(page);
  const fillCount = inboxItems.find((item) => item.id === "notInstalled")?.count ?? 0;

  function openInbox(id: StatusFilter) {
    setCrossInbox(id);
  }

  async function openLibraryDir() {
    if (!libraryPath) {
      onError("还没有库路径");
      return;
    }
    try {
      await invoke("reveal_path", { path: libraryPath });
    } catch (e) {
      onError(formatInvokeError(e));
    }
  }

  async function importSkillZip() {
    const path = await pickSkillZipFile("选择 skill zip");
    if (!path) {
      return;
    }
    const busyId = beginBusy("正在导入 zip…");
    if (busyId == null) {
      return;
    }
    try {
      const names = await invoke<string[]>("import_skill_zip", { zipPath: path });
      await refresh(nameQuery);
      onError(
        names.length === 1
          ? `已把「${names[0]}」保存到技能库`
          : `已把 ${names.length} 个 skill 保存到技能库`,
        "info",
      );
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy(busyId);
    }
  }

  async function exportSkillZip(skillNames: string[]) {
    if (skillNames.length === 0) {
      onError("库里还没有 skill 可导出");
      return;
    }
    const defaultName =
      skillNames.length === 1 ? `${skillNames[0]}.zip` : "skills.zip";
    const path = await pickSaveSkillZip("导出 skill zip", defaultName);
    if (!path) {
      return;
    }
    const busyId = beginBusy("正在导出 zip…");
    if (busyId == null) {
      return;
    }
    try {
      const count = await invoke<number>("export_skill_zip", {
        skillNames,
        zipPath: path,
      });
      onError(
        count === 1
          ? `已导出「${skillNames[0]}」`
          : `已导出 ${count} 个 skill`,
        "info",
      );
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy(busyId);
    }
  }

  async function confirmCreateBlank() {
    const name = (pendingCreateName ?? "").trim();
    if (!name) {
      return;
    }
    const busyId = beginBusy("正在新建…");
    if (busyId == null) {
      return;
    }
    try {
      await invoke("create_blank_skill", { skillName: name });
      setPendingCreateName(null);
      await refresh(nameQuery);
      onError(`已在技能库新建「${name}」`, "info");
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy(busyId);
    }
  }

  async function fillThisMachine() {
    const agents = page?.agents ?? [];
    const names = new Set<string>();
    for (const agent of agents) {
      for (const slot of agent.slots) {
        for (const group of slot.groups) {
          if (group.source !== "notInstalled") {
            continue;
          }
          for (const skill of group.skills) {
            names.add(skill.name);
          }
        }
      }
    }
    const skillNames = [...names].filter(
      (name) => writableNotInstalledSlots(agents, name).length > 0,
    );
    if (skillNames.length === 0) {
      onError("没有可以安装的 Agent");
      return;
    }
    setPendingFill(skillNames);
  }

  async function confirmFillThisMachine(targets: FillTarget[]) {
    if (targets.length === 0) {
      return;
    }
    const bySkill = new Map<string, string[]>();
    for (const target of targets) {
      const list = bySkill.get(target.skillName) ?? [];
      list.push(target.slotPath);
      bySkill.set(target.skillName, list);
    }
    const busyLabel =
      bySkill.size === 1
        ? `正在安装「${[...bySkill.keys()][0]}」…`
        : `正在补齐 ${bySkill.size} 个 skill…`;
    const busyId = beginBusy(busyLabel);
    if (busyId == null) {
      return;
    }
    try {
      for (const [skillName, slotPaths] of bySkill) {
        await invoke("install_skill_to_slots", {
          skillName,
          slotPaths,
        });
      }
      setPendingFill(null);
      setCheckedSkills({});
      await refresh(nameQuery);
      onError("已安装到勾选的 Agent", "info");
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy(busyId);
    }
  }

  async function setSkillsIgnored(names: string[], ignored: boolean) {
    if (!selectedAgent || names.length === 0) {
      return;
    }
    const busyId = beginBusy(ignored ? "正在忽略…" : "正在取消忽略…");
    if (busyId == null) {
      return;
    }
    try {
      await invoke("set_skills_ignored", {
        agentId: selectedAgent.id,
        skillNames: names,
        ignored,
      });
      await refresh(nameQuery);
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy(busyId);
    }
  }

  async function confirmBatchSync() {
    if (!pendingBatchSync) {
      return;
    }
    const busyId = beginBusy(pendingBatchSync === "overwrite" ? "正在用库覆盖…" : "正在写回库…");
    if (busyId == null) {
      return;
    }
    const keys = checkedModified;
    try {
      for (const key of keys) {
        const parsed = parseSkillRowKey(key);
        const slotPath = parsed.slotPath ?? pathFor(parsed.name);
        const name = parsed.name;
        if (!slotPath) {
          continue;
        }
        if (pendingBatchSync === "overwrite") {
          await invoke("overwrite_from_library", {
            slotPath,
            skillName: name,
          });
        } else {
          await invoke("adopt_from_slot", {
            slotPath,
            skillName: name,
          });
        }
      }
      setPendingBatchSync(null);
      setCheckedSkills({});
      await refresh(nameQuery);
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy(busyId);
    }
  }

  const dialogOpen = Boolean(
    pendingTargetPick ||
      pendingImportNames ||
      pendingImportAll ||
      pendingBatchSync ||
      pendingLibraryInstallNames ||
      pendingLibraryExpected ||
      pendingLibraryMeta ||
      pendingTransfer ||
      pendingDelete ||
      pendingLibraryDelete ||
      pendingDedupe ||
      pendingUpgradeAdopt ||
      pendingLockRepair ||
      pendingFill ||
      pendingSingleSync ||
      pendingCreateName !== null,
  );

  useEscape(dialogOpen && !busy, () => {
    setPendingTargetPick(null);
    setPendingImportNames(null);
    setPendingImportAll(null);
    setPendingBatchSync(null);
    setPendingLibraryInstallNames(null);
    setPendingLibraryExpected(null);
    setPendingLibraryMeta(null);
    setPendingTransfer(null);
    setPendingDelete(null);
    setPendingLibraryDelete(null);
    setPendingDedupe(null);
    setPendingUpgradeAdopt(null);
    setPendingLockRepair(null);
    setLockRepairBusyMode(null);
    setCopyDiffSkill(null);
    setPendingSingleSync(null);
    setPendingFill(null);
    setPendingCreateName(null);
  });
  useEscape(drawerOpen && !dialogOpen, closeDrawer);
  useDrawerDismiss(drawerOpen && !dialogOpen && !crossInbox, closeDrawer);

  const selectedLibraryRow =
    view === "library" && selectedSkill
      ? (libraryRows.find((row) => row.name === selectedSkill.skill.name) ?? null)
      : null;
  const libraryInstallable =
    selectedLibraryRow != null &&
    writableNotInstalledSlots(page?.agents ?? [], selectedLibraryRow.name).length > 0;

  useListKeys({
    enabled: active && !dialogOpen && !crossInbox,
    names: [],
    selectedName:
      view === "library"
        ? (selectedSkill?.skill.name ?? null)
        : selectedSkill
          ? skillRowKey(selectedSkill.skill.name, selectedSkill.slotPath)
          : null,
    onSelect: (name) => {
      if (view === "library") {
        const row = libraryRows.find((item) => item.name === name);
        if (row) {
          openLibrarySkill(row);
        }
        return;
      }
      const parsed = parseSkillRowKey(name);
      for (const group of listed.groups) {
        const skill = group.skills.find(
          (item) =>
            item.name === parsed.name &&
            (!parsed.slotPath || item.slotPath === parsed.slotPath),
        );
        if (skill) {
          openSkill(skill, group.source);
          return;
        }
      }
    },
    onOpen: (name) => {
      if (view === "library") {
        const row = libraryRows.find((item) => item.name === name);
        if (row) {
          openLibrarySkill(row);
        }
        return;
      }
      const parsed = parseSkillRowKey(name);
      for (const group of listed.groups) {
        const skill = group.skills.find(
          (item) =>
            item.name === parsed.name &&
            (!parsed.slotPath || item.slotPath === parsed.slotPath),
        );
        if (skill) {
          openSkill(skill, group.source);
          return;
        }
      }
    },
    onSelectAll: () => {
      if (view === "library") {
        const names = libraryRows
          .filter((row) =>
            libraryRowVisible(
              row,
              nameQuery,
              statusFilter,
              scopeFilter,
              libraryDuplicateMarks,
              libraryMultiInstallMarks,
            ),
          )
          .map((row) => row.name);
        toggleAllChecked(names, true);
        return;
      }
      toggleAllChecked([...filteredVisibleNames], true);
    },
  });

  return (
    <>
    {page?.skillDirError ? (
      <p className="error" role="alert">
        {page.skillDirError}
      </p>
    ) : null}
    <InboxBar
      items={inboxItems}
      active={crossInbox ?? statusFilter}
      fillCount={fillCount}
      busy={busy}
      mounted={active}
      onPick={(id) => openInbox(id as StatusFilter)}
      onFill={() => void fillThisMachine()}
      inboxOpen={crossInbox !== null}
      onOpenInbox={() => {
        if (crossInbox) {
          setCrossInbox(null);
          return;
        }
        closeDrawer();
        setCrossInbox("all" as StatusFilter);
      }}
    />
    <div
      className={[
        "skills-page",
        drawerOpen && !crossInbox ? "with-detail" : "",
        drawerEntered ? "drawer-entered" : "",
        drawerExiting ? "drawer-exiting" : "",
        drawerOpen && diffPreview && !crossInbox ? "with-compare" : "",
        sidebarOpen ? "sidebar-open" : "",
        crossInbox ? "inbox-open" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {crossInbox ? (
        <div className="cross-inbox-panel">
          <div className="cross-inbox-head">
            <h2>这台电脑的待办</h2>
            <button type="button" className="btn secondary compact" onClick={() => setCrossInbox(null)}>
              返回列表
            </button>
          </div>
          <CrossInbox
            rows={collectSkillInboxRows(page, crossInbox)}
            busy={busy}
            onOpen={(row) => {
              const agent = page?.agents.find((item) => item.id === row.agentId);
              if (agent) {
                pendingOpenRef.current = {
                  agentId: row.agentId,
                  slotPath: row.slotPath,
                  name: row.name,
                };
                selectAgent(agent, row.slotPath);
              }
              setCrossInbox(null);
            }}
            onPrimary={(row) => {
              const agent = page?.agents.find((item) => item.id === row.agentId);
              if (!agent) {
                return;
              }
              pendingOpenRef.current = {
                agentId: row.agentId,
                slotPath: row.slotPath,
                name: row.name,
                showDiff: row.source === "modified",
              };
              pendingInboxActionRef.current = {
                source: row.source,
                name: row.name,
                slotPath: row.slotPath,
                agentId: row.agentId,
              };
              selectAgent(agent, row.slotPath);
              setCrossInbox(null);
              if (row.source === "notInstalled") {
                pendingInboxActionRef.current = null;
                void installSkillAt(row.name, row.slotPath, row.agentId);
              }
            }}
          />
        </div>
      ) : (
      <>
      <SkillSidebar
        page={page}
        view={view}
        libraryCount={libraryRows.length}
        libraryNotInstalled={
          libraryRows.filter((row) => row.summarySource === "notInstalled").length
        }
        loading={page === null}
        busy={busy}
        onSelectLibrary={() => setView("library")}
        onSelectAgent={selectAgent}
        onRegisterOffer={(offer) => void registerOffer(offer)}
        onAddAgent={() => onOpenSettings?.("agent")}
        footer={settingsMenu}
      />

      {view === "library" ? (
        <SkillListPane
          mode="library"
          contextTitle={contextTitle}
          rows={libraryRows}
          agents={page?.agents ?? []}
          selectedName={selectedSkill?.skill.name ?? null}
          onOpen={toggleLibrarySkill}
          busy={busy}
          checkedSkills={checkedSkills}
          onToggleChecked={toggleChecked}
          onToggleAllChecked={toggleAllChecked}
          onInstallRow={(row) => openLibraryInstall([row.name])}
          onInstallNames={openLibraryInstall}
          onDeleteNames={(names) => void beginLibraryDelete(names)}
          onExpectedRow={(row) => {
            setPendingLockRepair(null);
            setPendingLibraryExpected(row);
            onError(null);
          }}
          onMetaRow={(row) => {
            setPendingLockRepair(null);
            setPendingLibraryMeta(row);
            onError(null);
          }}
          onDiffRow={openLibraryDiff}
          onCheckAllUpdates={() => void runCheckUpdates()}
          onCreateBlank={() => setPendingCreateName("")}
          onImportZip={() => void importSkillZip()}
          onExportZip={(names) => void exportSkillZip(names)}
          onOpenLibrary={() => void openLibraryDir()}
          onImportAllLocal={() => void beginImportAllLocal()}
          nameQuery={nameQuery}
          onNameQuery={(q) => void applyFilter(q)}
          nameFilterRef={nameFilterRef}
          statusFilter={statusFilter}
          onStatusFilter={setStatusFilter}
          scopeFilter={scopeFilter}
          onScopeFilter={setScopeFilter}
          starredOnly={starredOnly}
          onStarredOnly={setStarredOnly}
          onToggleStarred={(name, starred) => void toggleSkillStarred(name, starred)}
          machineReady={machineName.trim().length > 0}
          machineName={machineName}
          onSetInstallScope={(name, agentIds, scope) => void setInstallScope(name, agentIds, scope)}
          duplicateMarks={libraryDuplicateMarks}
          multiInstallMarks={libraryMultiInstallMarks}
          onToggleSidebar={() => setSidebarOpen((open) => !open)}
          loading={page === null}
          registeredCount={page?.agents.length ?? 0}
          cliWarnings={cliWarnings}
          cliMessage={cliMessage}
          onDismissCliResult={clearCliResult}
          onEmptyAction={() => {
            if ((page?.agents.length ?? 0) === 0) {
              onOpenSettings?.();
              return;
            }
            setPendingCreateName("");
          }}
        />
      ) : (
        <SkillListPane
          mode="agent"
          contextTitle={contextTitle}
          slot={listSlot}
          agentSlots={selectedAgent?.slots ?? []}
          onSelectSlot={(path) => {
            if (selectedAgent) {
              selectAgent(selectedAgent, path || null);
            }
          }}
          groups={listed.groups}
          selectedSkill={selectedSkill}
          checkedSkills={checkedSkills}
          onToggleChecked={toggleChecked}
          onToggleAllChecked={toggleAllChecked}
          onOpenSkill={toggleSkill}
          onInstallSkill={(skill) => {
            void installClickedSkill(skill);
          }}
          onDiffSkill={(skill, source) => {
            openSkill(skill, source, true);
          }}
          busy={busy}
          canTransfer={
            transferTargetsExcluding(selectedSlot?.path ?? null).length > 0
          }
          canImport={checkedLocalOnly.length > 0}
          onImport={openImportBatch}
          onImportNames={openImportNames}
          onImportAllLocal={() => void beginImportAllLocal()}
          onCopyNames={(names) => openTransferPick("copy", names)}
          onMigrateNames={(names) => openTransferPick("migrate", names)}
          onDeleteNames={(names) => void beginDelete(names)}
          onIgnoreNames={(names) => void setSkillsIgnored(names, true)}
          onUnignoreNames={(names) => void setSkillsIgnored(names, false)}
          onOpenDirectory={(name, slotPath) => void revealSkillDirectory(name, slotPath)}
          canOverwrite={allCheckedModified}
          canAdopt={allCheckedModified}
          onOverwrite={() => setPendingBatchSync("overwrite")}
          onAdopt={() => setPendingBatchSync("adopt")}
          nameQuery={nameQuery}
          onNameQuery={(q) => void applyFilter(q)}
          nameFilterRef={nameFilterRef}
          statusFilter={statusFilter}
          onStatusFilter={setStatusFilter}
          scopeFilter={scopeFilter}
          onScopeFilter={setScopeFilter}
          starredOnly={starredOnly}
          onStarredOnly={setStarredOnly}
          onToggleStarred={(name, starred) => void toggleSkillStarred(name, starred)}
          machineReady={machineName.trim().length > 0}
          machineName={machineName}
          onSetInstallScope={(name, agentIds, scope) => void setInstallScope(name, agentIds, scope)}
          duplicateMarks={agentDuplicateMarks}
          multiInstallMarks={agentMultiInstallMarks}
          loading={page === null}
          registeredCount={page?.agents.length ?? 0}
          onDedupe={(names) => void beginDedupe(names)}
          onCheckAllUpdates={() => void runCheckUpdates()}
          canRepairLock={canRepairLock}
          onRepairLock={() => void runRepairLock()}
          missingLockNames={missingLockNames}
          onRepairLockNames={(names) => void runRepairLock(names)}
          canUpgrade={checkedUpgradable.length > 0}
          onUpgrade={() => void runUpgrade(checkedUpgradable)}
          upgradableNames={slotUpgradableNames}
          onUpgradeNames={(names) => void runUpgrade(names)}
          onToggleSidebar={() => setSidebarOpen((open) => !open)}
          upgradePromptHidden={upgradePromptHidden}
          onDismissUpgradePrompt={() => setUpgradePromptHidden(true)}
          cliWarnings={cliWarnings}
          cliMessage={cliMessage}
          onDismissCliResult={clearCliResult}
          emptyHint={
            selectedAgent
              ? (selectedAgent.alsoReadsNote ?? "这个 Agent 还没有技能目录。")
              : undefined
          }
        />
      )}
      </>
      )}

      {pendingFill ? (
        <FillMachineDialog
          skillNames={pendingFill}
          agents={page?.agents ?? []}
          libraryRows={libraryRows}
          machineName={machineName}
          busy={busy}
          onCancel={() => {
            if (!busy) {
              setPendingFill(null);
            }
          }}
          onConfirm={(targets) => void confirmFillThisMachine(targets)}
        />
      ) : null}

      {pendingSingleSync ? (
        <ConfirmActionDialog
          titleId="skill-single-sync-title"
          title={
            pendingSingleSync === "overwrite"
              ? "用技能库的版本替换这台电脑上的副本"
              : "用这台电脑上的副本替换技能库"
          }
          lead={
            pendingSingleSync === "overwrite"
              ? `将改写「${selectedSkill?.skill.name ?? ""}」在这个 Agent 上的文件。`
              : `将改写技能库里「${selectedSkill?.skill.name ?? ""}」的正文。`
          }
          stays={
            pendingSingleSync === "overwrite"
              ? "技能库里的正文保持不变。"
              : "这个 Agent 上的文件保持不变。"
          }
          busy={busy}
          confirmLabel={pendingSingleSync === "overwrite" ? "替换这台电脑上的副本" : "写回技能库"}
          onCancel={() => {
            if (!busy) {
              setPendingSingleSync(null);
            }
          }}
          onConfirm={() =>
            pendingSingleSync === "overwrite"
              ? void overwriteSelected()
              : void adoptSelected()
          }
        />
      ) : null}

      {pendingCreateName !== null ? (
        <div className="modal-backdrop" role="presentation">
          <div className="modal-card" role="dialog" aria-modal="true" aria-labelledby="create-skill-title">
            <h3 id="create-skill-title" className="modal-title">
              新建 skill
            </h3>
            <p className="modal-lead">会在技能库里新建一份 SKILL.md，不会安装到 Agent。</p>
            <label className="webdav-field">
              <span>名称</span>
              <input
                value={pendingCreateName}
                onChange={(event) => setPendingCreateName(event.target.value)}
                autoFocus
              />
            </label>
            <div className="modal-actions">
              <button type="button" className="btn secondary" onClick={() => setPendingCreateName(null)}>
                取消
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={busy || !pendingCreateName.trim()}
                onClick={() => void confirmCreateBlank()}
              >
                新建
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {pendingBatchSync ? (
        <BatchSyncDialog
          titleId="skill-batch-sync-title"
          title={
            pendingBatchSync === "overwrite"
              ? `用技能库的版本替换这台电脑上的副本 · ${checkedModified.length} 个`
              : `写回技能库 · ${checkedModified.length} 个`
          }
          lead={
            pendingBatchSync === "overwrite"
              ? "将改写这个 Agent 上的文件，技能库里的正文保持不变。"
              : "将改写技能库里的正文，这个 Agent 上的文件保持不变。"
          }
          busy={busy}
          confirmLabel={
            pendingBatchSync === "overwrite"
              ? "替换这台电脑上的副本"
              : "写回技能库"
          }
          onCancel={() => {
            if (!busy) {
              setPendingBatchSync(null);
            }
          }}
          onConfirm={() => void confirmBatchSync()}
        />
      ) : null}

      {pendingImportNames ? (
        <ImportBatchDialog
          skillNames={namesFromKeys(pendingImportNames)}
          agents={page?.agents ?? []}
          defaultAgentId={selectedAgent?.id ?? null}
          machineName={machineName}
          busy={busy}
          onCancel={() => {
            if (!busy) {
              setPendingImportNames(null);
            }
          }}
          onConfirm={(ids, machines) => void confirmImportBatch(ids, machines)}
        />
      ) : null}

      {pendingImportAll ? (
        <ImportAllLocalDialog
          preview={pendingImportAll}
          machineName={machineName}
          busy={busy}
          onCancel={() => {
            if (!busy) {
              setPendingImportAll(null);
            }
          }}
          onConfirm={(machines) => void confirmImportAllLocal(machines)}
        />
      ) : null}

      {pendingLibraryInstallNames ? (
        <LibraryInstallDialog
          skillNames={pendingLibraryInstallNames}
          agents={page?.agents ?? []}
          busy={busy}
          onCancel={() => {
            if (!busy) {
              setPendingLibraryInstallNames(null);
            }
          }}
          onConfirm={(paths) =>
            void confirmLibraryInstall(pendingLibraryInstallNames, paths)
          }
        />
      ) : null}

      {pendingLibraryExpected ? (
        <ExpectedInstallDialog
          row={pendingLibraryExpected}
          agents={page?.agents ?? []}
          machineName={machineName}
          busy={busy}
          onCancel={() => {
            if (!busy) {
              setPendingLibraryExpected(null);
            }
          }}
          onConfirm={(ids, machinesText) =>
            void saveLibraryExpected(pendingLibraryExpected, ids, machinesText)
          }
        />
      ) : null}

      {pendingLibraryMeta ? (
        <SkillMetaDialog
          row={pendingLibraryMeta}
          busy={busy}
          onCancel={() => {
            if (!busy) {
              setPendingLibraryMeta(null);
            }
          }}
          onConfirm={(input) => void saveLibraryMeta(pendingLibraryMeta, input)}
        />
      ) : null}

      {pendingTargetPick ? (
        <TransferTargetDialog
          mode={pendingTargetPick.mode}
          skillNames={namesFromKeys(pendingTargetPick.skillNames)}
          targets={transferTargetsExcluding(
            sharedSlotPath(pendingTargetPick.skillNames),
          )}
          busy={busy}
          onCancel={() => {
            if (!busy) {
              setPendingTargetPick(null);
            }
          }}
          onConfirm={(slotPaths) =>
            void runTransferToTargets(
              pendingTargetPick.mode,
              pendingTargetPick.skillNames,
              slotPaths,
            )
          }
        />
      ) : null}

      {pendingDelete ? (
        <DeleteConfirmDialog
          pendingDelete={{
            ...pendingDelete,
            skillNames: namesFromKeys(pendingDelete.skillNames),
          }}
          busy={busy}
          onConfirm={() => void confirmDelete()}
          onCancel={() => {
            if (!busy) {
              setPendingDelete(null);
            }
          }}
          onToggleAlsoDeleteLibrary={(checked) =>
            setPendingDelete((prev) =>
              prev ? { ...prev, alsoDeleteLibrary: checked } : prev,
            )
          }
        />
      ) : null}

      {pendingLibraryDelete ? (
        <LibraryDeleteConfirmDialog
          pending={pendingLibraryDelete}
          busy={busy}
          onConfirm={() => void confirmLibraryDelete()}
          onCancel={() => {
            if (!busy) {
              setPendingLibraryDelete(null);
            }
          }}
        />
      ) : null}

      {pendingTransfer ? (
        <TransferOverwriteDialog
          pendingTransfer={pendingTransfer}
          busy={busy}
          copyDiffSkill={copyDiffSkill}
          onSelectCopyDiffSkill={(name) => {
            setCopyDiffSkill(name);
            setCopyDiffPath(null);
            setCopyDiffSides(null);
          }}
          copyDiffFiles={copyDiffFiles}
          copyDiffPath={copyDiffPath}
          copyDiffSides={copyDiffSides}
          onOpenCopyDiffFile={(path) => void openCopyDiffFile(path)}
          onConfirm={() => void confirmCopyOverwrite()}
          onCancel={() => {
            if (!busy) {
              setPendingTransfer(null);
              setCopyDiffSkill(null);
            }
          }}
        />
      ) : null}

      {pendingDedupe ? (
        <DedupeConfirmDialog
          pending={pendingDedupe}
          busy={busy}
          onApplyKeep={(keepBySkill) => void applyDedupeKeep(keepBySkill)}
          onConfirm={() => void confirmDedupe()}
          onCancel={() => {
            if (!busy) {
              setPendingDedupe(null);
            }
          }}
        />
      ) : null}

      {pendingUpgradeAdopt ? (
        <UpgradeAdoptDialog
          pending={pendingUpgradeAdopt}
          busy={busy}
          onConfirm={() => void confirmUpgradeAdopt()}
          onSkip={() => {
            if (!busy) {
              setPendingUpgradeAdopt(null);
            }
          }}
        />
      ) : null}

      {pendingLockRepair ? (
        <LockRepairConfirmDialog
          pending={pendingLockRepair}
          busy={busy}
          busyMode={lockRepairBusyMode}
          onMergePeer={() => void confirmMergeLockFromPeer()}
          onInstallCli={() => void confirmRepairLockViaCli()}
          onCancel={() => {
            if (!busy) {
              setPendingLockRepair(null);
              setLockRepairBusyMode(null);
            }
          }}
        />
      ) : null}

      {drawerOpen && !crossInbox ? (
        <button
          type="button"
          className="inspector-overlay-scrim"
          aria-label="关闭详情"
          onClick={closeDrawer}
        />
      ) : null}
      {drawerOpen && selectedSkill && !crossInbox ? (
        <aside
          className="skills-detail-column"
          role="complementary"
          aria-label={selectedSkill.skill.name}
        >
          <div className="drawer-header">
            <div className="drawer-title-row">
              <div>
                <h2 className="drawer-title">{selectedSkill.skill.name}</h2>
                <p className="drawer-status">
                  {detailContextLabel}
                  {detailStatusLabel ? ` · ${detailStatusLabel}` : ""}
                </p>
              </div>
              <div className="drawer-title-actions">
                {view === "library" && libraryInstallable && selectedLibraryRow ? (
                  <button
                    type="button"
                    className="btn primary compact"
                    disabled={busy}
                    onClick={() => openLibraryInstall([selectedLibraryRow.name])}
                  >
                    安装
                  </button>
                ) : null}
                {view !== "library" &&
                selectedSkill.source === "notInstalled" &&
                detailSlot?.writable ? (
                  <button
                    type="button"
                    className="btn primary compact"
                    disabled={busy}
                    onClick={() => void installSelected()}
                  >
                    安装
                  </button>
                ) : null}
                {view !== "library" && selectedSkill.source === "localOnly" ? (
                  <button
                    type="button"
                    className="btn primary compact"
                    disabled={busy}
                    onClick={() =>
                      openImportNames([
                        skillRowKey(
                          selectedSkill.skill.name,
                          selectedSkill.slotPath,
                        ),
                      ])
                    }
                  >
                    保存到技能库
                  </button>
                ) : null}
                {view !== "library" && selectedSkill.source === "modified" ? (
                  <button
                    type="button"
                    className="btn primary compact"
                    disabled={busy || !detailSlot?.writable}
                    title={`用库里的正文覆盖${detailContextLabel}，库不动`}
                    onClick={() => void overwriteSelected()}
                  >
                    用技能库替换
                  </button>
                ) : null}
                {view !== "library" && selectedSkill.source === "upgradable" ? (
                  <button
                    type="button"
                    className="btn primary compact"
                    disabled={busy}
                    onClick={() => void runUpgrade([selectedSkill.skill.name])}
                  >
                    升级
                  </button>
                ) : null}
                {view !== "library" && selectedSkill.source === "modified" ? (
                  <RowMoreMenu
                    items={
                      [
                        {
                          id: "adopt",
                          label: "写回技能库",
                          onSelect: () => void adoptSelected(),
                          disabled: busy,
                        },
                      ] satisfies RowMenuItem[]
                    }
                    disabled={busy}
                  />
                ) : null}
                <button
                  type="button"
                  className="drawer-close"
                  title="Esc"
                  onClick={closeDrawer}
                >
                  关闭
                </button>
              </div>
            </div>
          </div>
          <SkillDetailPane
            viewMode={view === "library" ? "library" : "agent"}
            agentLabel={detailContextLabel}
            selectedSkill={selectedSkill}
            selectedSlot={detailSlot}
            preview={preview}
            previewLoading={previewLoading}
            previewError={previewError}
            busy={busy}
            diffFiles={diffFiles}
            selectedDiffPath={selectedDiffPath}
            diffSides={diffSides}
            onOpenDiffFile={(path) => void openDiffFile(path)}
            onInstall={() => void installSelected()}
            onOverwrite={() => void overwriteSelected()}
            onAdopt={() => void adoptSelected()}
            onUpgrade={() => {
              void runUpgrade([selectedSkill.skill.name]);
            }}
            libraryRow={selectedLibraryRow}
            agents={page?.agents ?? []}
            duplicateMark={
              view === "library"
                ? (libraryDuplicateMarks.get(selectedSkill.skill.name) ??
                  libraryMultiInstallMarks.get(selectedSkill.skill.name))
                : (agentDuplicateMarks.get(selectedSkill.skill.name) ??
                  agentMultiInstallMarks.get(selectedSkill.skill.name))
            }
            showDiff={diffPreview}
            onToggleDiff={() => setDiffPreview((value) => !value)}
          />
        </aside>
      ) : null}

    </div>
    </>
  );
}
