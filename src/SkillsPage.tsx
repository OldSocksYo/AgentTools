import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { machinesForScope, type InstallScope } from "./ui/InstallScopeField";
import { pickSkillLockFile } from "./pickPath";
import {
  buildLibraryRows,
  findModifiedSlot,
  libraryEntryAsSkill,
  writableNotInstalledSlots,
} from "./skills/library";
import InboxBar, { skillInboxItems } from "./skills/InboxBar";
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
import { matchesNameQuery } from "./ui/nameQuery";
import BatchSyncDialog from "./ui/BatchSyncDialog";
import RowMoreMenu, { type RowMenuItem } from "./ui/RowMoreMenu";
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

function agentSlotWithSource(
  page: SkillPage | null,
  source: string,
): { agent: AgentScan; slotPath: string } | null {
  for (const agent of page?.agents ?? []) {
    for (const slot of agent.slots) {
      for (const group of slot.groups) {
        if (group.source === source && group.skills.length > 0) {
          return { agent, slotPath: slot.path };
        }
      }
    }
  }
  return null;
}

function firstWritableSlot(agent: AgentScan): string | null {
  const writable = agent.slots.find((slot) => slot.writable);
  return writable?.path ?? null;
}

// shortcut: 同名只留更需要处理的那一份，另一份要切到具体目录才看得到。
const SLOT_SOURCE_RANK: Record<string, number> = {
  modified: 0,
  localOnly: 1,
  upgradable: 2,
  external: 3,
  consistent: 4,
  notInstalled: 5,
};

function mergeAgentSlots(slots: SlotScan[]): {
  groups: SkillGroup[];
  slotByName: Map<string, string>;
} {
  const chosen = new Map<
    string,
    { skill: SkillEntry; source: string; path: string; writable: boolean; rank: number }
  >();
  for (const slot of slots) {
    for (const group of slot.groups) {
      const rank = SLOT_SOURCE_RANK[group.source] ?? 9;
      for (const skill of group.skills) {
        const prev = chosen.get(skill.name);
        if (
          !prev ||
          rank < prev.rank ||
          (rank === prev.rank && slot.writable && !prev.writable)
        ) {
          chosen.set(skill.name, {
            skill,
            source: group.source,
            path: slot.path,
            writable: slot.writable,
            rank,
          });
        }
      }
    }
  }
  const groups: SkillGroup[] = [];
  const slotByName = new Map<string, string>();
  for (const [name, row] of chosen) {
    slotByName.set(name, row.path);
    let group = groups.find((item) => item.source === row.source);
    if (!group) {
      group = { source: row.source, skills: [] };
      groups.push(group);
    }
    group.skills.push(row.skill);
  }
  return { groups, slotByName };
}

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
}: {
  onError: (message: string | null, tone?: "error" | "warn" | "info") => void;
  onProgress?: (label: string | null) => void;
  focusSearchNonce?: number;
  /** Increments after open and after the library folder changes. 0 waits for open. */
  scanEpoch?: number;
  machineName?: string;
}) {
  const [page, setPage] = useState<SkillPage | null>(null);
  const [view, setView] = useState<SidebarView>("library");
  const [nameQuery, setNameQuery] = useState("");
  const nameFilterRef = useRef<HTMLInputElement | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const inboxFilterRef = useRef<StatusFilter | null>(null);
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>("all");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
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
  const pendingOpenRef = useRef<{
    agentId: string;
    slotPath: string;
    name: string;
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
      onError(null);
      return result;
    },
    [onError, upgradableNames],
  );
  refreshRef.current = refresh;

  function beginBusy(label = "处理中…"): boolean {
    if (busyRef.current) {
      return false;
    }
    busyRef.current = true;
    setBusy(true);
    onProgress?.(label);
    return true;
  }

  function endBusy() {
    busyRef.current = false;
    setBusy(false);
    onProgress?.(null);
  }

  async function registerOffer(offer: PresetOffer) {
    if (!beginBusy("登记中…")) {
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
      endBusy();
    }
  }

  const refreshDuplicates = useCallback(async () => {
    try {
      const groups = await invoke<DuplicateGroup[]>("find_skill_duplicates");
      const nameGroups = groups.filter((g) => g.kind === "name");
      setDuplicateGroups(nameGroups);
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
    if (focusSearchNonce <= 0) {
      return;
    }
    nameFilterRef.current?.focus();
    nameFilterRef.current?.select();
  }, [focusSearchNonce]);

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
      if (slot) {
        for (const group of slot.groups) {
          for (const skill of group.skills) {
            slotByName.set(skill.name, slot.path);
          }
        }
      }
      return { groups: slot?.groups ?? [], slotByName };
    }
    return mergeAgentSlots(slots);
  }, [selectedAgent, view]);

  function pathFor(name: string): string | null {
    return listed.slotByName.get(name) ?? null;
  }

  async function revealSkillDirectory(name: string) {
    const slotPath = pathFor(name);
    if (!slotPath) {
      onError("没有可打开的目录");
      return;
    }
    const sep = slotPath.includes("\\") ? "\\" : "/";
    const dir = slotPath.endsWith("\\") || slotPath.endsWith("/")
      ? `${slotPath}${name}`
      : `${slotPath}${sep}${name}`;
    try {
      await invoke("reveal_path", { path: dir });
      onError(null);
    } catch (e) {
      onError(formatInvokeError(e));
    }
  }

  function sharedSlotPath(names: string[]): string | null {
    const paths = new Set<string>();
    for (const name of names) {
      const path = pathFor(name);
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
    if (pending) {
      const current = pageRef.current;
      setSelectedSkill(
        current
          ? findSkill(current, pending.agentId, pending.slotPath, pending.name)
          : null,
      );
      return;
    }
    setSelectedSkill(null);
  }, [view]);

  const otherTargets: OtherAgentTarget[] = useMemo(
    () =>
      (page?.agents ?? [])
        .filter((agent) => agent.id !== selectedAgent?.id)
        .flatMap((agent) => {
          const slotPath = firstWritableSlot(agent);
          return slotPath ? [{ agent, slotPath }] : [];
        }),
    [page, selectedAgent?.id],
  );

  useEffect(() => {
    const sourceSlot = copyDiffSkill
      ? (listed.slotByName.get(copyDiffSkill) ?? null)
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
    if (
      !selectedSkill ||
      selectedSkill.source !== "modified" ||
      view === "library" ||
      !slotPath
    ) {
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

  function openSkill(skill: SkillEntry, source: string) {
    setSelectedSkill({
      skill,
      source,
      agentId: selectedAgent?.id,
      slotPath: pathFor(skill.name) ?? selectedSlot?.path,
    });
    setSelectedDiffPath(null);
    setDiffSides(null);
  }

  function openLibrarySkill(row: LibrarySkillRow) {
    setSelectedSkill({
      skill: libraryEntryAsSkill(row),
      source: row.summarySource,
    });
    setSelectedDiffPath(null);
    setDiffSides(null);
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

  function closeDrawer() {
    setSelectedSkill(null);
    setSelectedDiffPath(null);
    setDiffSides(null);
    setDiffFiles([]);
  }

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
    if (!beginBusy()) {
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
      endBusy();
    }
  }

  async function setInstallScope(skillName: string, agentIds: string[], scope: InstallScope) {
    if (!beginBusy()) {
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
      endBusy();
    }
  }

  async function saveLibraryExpected(
    row: LibrarySkillRow,
    agentIds: string[],
    machinesText: string,
  ) {
    if (!beginBusy()) {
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
      endBusy();
    }
  }

  async function installSelected(slotPath?: string, agentId?: string) {
    const path = slotPath ?? selectedSkill?.slotPath ?? selectedSlot?.path;
    const aid = agentId ?? selectedAgent?.id;
    if (!selectedSkill || !path || !beginBusy()) {
      return;
    }
    try {
      await invoke("install_skill", {
        slotPath: path,
        skillName: selectedSkill.skill.name,
      });
      const result = await refresh(nameQuery);
      if (view === "library") {
        const rows = buildLibraryRows(result);
        const row = rows.find((r) => r.name === selectedSkill.skill.name) ?? null;
        if (row) {
          openLibrarySkill(row);
        }
      } else if (aid) {
        const refreshed = findSkill(result, aid, path, selectedSkill.skill.name);
        if (refreshed) {
          setSelectedSkill(refreshed);
        }
      }
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy();
    }
  }

  async function overwriteSelected() {
    const slotPath = selectedSkill?.slotPath ?? null;
    if (!selectedSkill || !slotPath || !beginBusy()) {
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
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy();
    }
  }

  async function adoptSelected() {
    const slotPath = selectedSkill?.slotPath ?? null;
    if (!selectedSkill || !slotPath || !beginBusy()) {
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
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy();
    }
  }

  const libraryDuplicateMarks = useMemo(() => {
    const marks = new Map<string, string>();
    for (const group of duplicateGroups) {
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
          !matchesNameQuery(skill.name, skill.description ?? "", nameQuery)
        ) {
          continue;
        }
        const ignored = Boolean(skill.ignored);
        if (statusFilter === "ignored") {
          if (ignored) {
            names.add(skill.name);
          }
        } else if (statusFilter === "all") {
          names.add(skill.name);
        } else if (statusFilter === "duplicate") {
          if (
            group.source !== "notInstalled" &&
            agentDuplicateMarks.has(skill.name)
          ) {
            names.add(skill.name);
          }
        } else if (statusFilter === "localOnly") {
          if (group.source === "localOnly" && !ignored) {
            names.add(skill.name);
          }
        } else if (group.source === statusFilter) {
          names.add(skill.name);
        }
      }
    }
    return names;
  }, [agentDuplicateMarks, listed, statusFilter, nameQuery]);

  const checkedNames = Object.entries(checkedSkills)
    .filter(([name, checked]) => checked && filteredVisibleNames.has(name))
    .map(([name]) => name);

  function toggleChecked(name: string, checked: boolean) {
    setCheckedSkills((prev) => ({ ...prev, [name]: checked }));
    setCliMessage(null);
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
    setCliMessage(null);
    setPendingDelete(null);
  }

  function openTransferPick(mode: "copy" | "migrate", skillNames: string[]) {
    if (skillNames.length === 0) {
      return;
    }
    if (otherTargets.length === 0) {
      onError("没有可写入的其他 Agent");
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
    if (skillNames.length === 0 || !slotPath || !slot?.writable || !beginBusy()) {
      return;
    }
    try {
      const preview = await invoke<DeleteSkillsPreview>("preview_delete_slot_skills", {
        slotPath,
        skillNames,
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
      endBusy();
    }
  }

  async function confirmDelete() {
    if (!pendingDelete || !beginBusy()) {
      return;
    }
    const slotPath = sharedSlotPath(pendingDelete.skillNames);
    if (!slotPath) {
      endBusy();
      return;
    }
    const singleName =
      pendingDelete.skillNames.length === 1 ? pendingDelete.skillNames[0] : null;
    const alsoDeleteLibrary =
      pendingDelete.alsoDeleteLibrary &&
      singleName !== null &&
      pendingDelete.preview.inLibrary.includes(singleName);
    try {
      await invoke("delete_slot_skills", {
        slotPath,
        skillNames: pendingDelete.skillNames,
        alsoDeleteLibrary,
      });
      setPendingDelete(null);
      setCheckedSkills({});
      setSelectedSkill(null);
      await refresh(nameQuery);
      await refreshDuplicates();
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy();
    }
  }

  async function beginLibraryDelete(skillNames: string[]) {
    if (skillNames.length === 0 || !beginBusy()) {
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
      endBusy();
    }
  }

  async function confirmLibraryDelete() {
    if (!pendingLibraryDelete || !beginBusy()) {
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
      endBusy();
    }
  }

  async function openCopyDiffFile(relativePath: string) {
    const sourceSlot = copyDiffSkill ? pathFor(copyDiffSkill) : null;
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
    targetAgentIds: string[],
  ) {
    const sourceSlot = sharedSlotPath(skillNames);
    if (
      !sourceSlot ||
      skillNames.length === 0 ||
      targetAgentIds.length === 0 ||
      !beginBusy()
    ) {
      return;
    }
    const targets = otherTargets.filter((t) => targetAgentIds.includes(t.agent.id));
    if (targets.length === 0) {
      endBusy();
      onError("请先选择目标 Agent");
      return;
    }
    setPendingTargetPick(null);
    try {
      for (let i = 0; i < targets.length; i += 1) {
        const target = targets[i];
        const result = await invoke<CopySkillsResult>("copy_skills", {
          sourceSlot,
          skillNames,
          targetSlot: target.slotPath,
        });
        if (result.needsConfirm.length > 0) {
          setPendingTransfer({
            mode,
            targetSlot: target.slotPath,
            targetLabel: target.agent.displayName,
            skillNames,
            needsConfirm: result.needsConfirm,
            remainingTargets: targets.slice(i + 1).map((t) => ({
              slotPath: t.slotPath,
              label: t.agent.displayName,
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
          skillNames,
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
      endBusy();
    }
  }

  async function confirmCopyOverwrite() {
    if (!pendingTransfer || !beginBusy()) {
      return;
    }
    const sourceSlot = sharedSlotPath(pendingTransfer.skillNames);
    if (!sourceSlot) {
      endBusy();
      return;
    }
    try {
      const overwriteNames =
        pendingTransfer.mode === "migrate"
          ? pendingTransfer.skillNames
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
          skillNames: pendingTransfer.skillNames,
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
          skillNames: pendingTransfer.skillNames,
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
      endBusy();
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
    if (!beginBusy(busyLabel)) {
      return;
    }
    try {
      const agents = page?.agents ?? [];
      let installed = 0;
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
        installed += 1;
      }
      if (installed === 0) {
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
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy();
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
    pendingOpenRef.current = {
      agentId: hit.agent.id,
      slotPath: hit.slotPath,
      name: row.name,
    };
    setView({ agentId: hit.agent.id, slotPath: hit.slotPath });
  }

  function sourceOfChecked(name: string): string | null {
    for (const group of listed.groups) {
      if (group.skills.some((s) => s.name === name)) {
        return group.source;
      }
    }
    return null;
  }

  const checkedUpgradable = checkedNames.filter(
    (name) => sourceOfChecked(name) === "upgradable",
  );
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
  const checkedDuplicates = checkedNames.filter((name) =>
    agentDuplicateMarks.has(name),
  );
  const checkedLocalOnly = checkedNames.filter((name) => {
    if (sourceOfChecked(name) !== "localOnly") {
      return false;
    }
    for (const group of listed.groups) {
      const skill = group.skills.find((item) => item.name === name);
      if (skill) {
        return !skill.ignored;
      }
    }
    return false;
  });
  const checkedModified = checkedNames.filter(
    (name) => sourceOfChecked(name) === "modified",
  );
  const allCheckedModified =
    checkedNames.length > 0 && checkedModified.length === checkedNames.length;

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
    if (!beginBusy("正在扫描本机 skill…")) {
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
      endBusy();
    }
  }

  async function confirmImportAllLocal(machines: string[]) {
    if (!pendingImportAll || !beginBusy("正在收入库…")) {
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
      endBusy();
    }
  }

  async function confirmImportBatch(agentIds: string[], machines: string[]) {
    const slotPath = pendingImportNames ? sharedSlotPath(pendingImportNames) : null;
    if (
      !slotPath ||
      !pendingImportNames ||
      pendingImportNames.length === 0 ||
      !beginBusy(`正在收入库（${pendingImportNames.length} 个）…`)
    ) {
      return;
    }
    if (agentIds.length === 0) {
      endBusy();
      onError("请至少勾选一个 Agent");
      return;
    }
    try {
      await invoke("import_skills", {
        slotPath,
        skillNames: pendingImportNames,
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
      endBusy();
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
    if (!beginBusy("正在分析重复…")) {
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
        setDuplicateGroups(all.filter((group) => group.kind === "name"));
      }
      if (groups.length === 0) {
        onError("所选 skill 不是多个 Agent 里的同名重复");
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
      setPendingDedupe({ skillNames: names, groups, keepBySkill, preview });
      setPendingDelete(null);
      setPendingTransfer(null);
      setPendingLockRepair(null);
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy();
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
    if (!pendingDedupe || !beginBusy("正在去重清理…")) {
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
      endBusy();
    }
  }

  async function runCheckUpdates(selectedNames?: string[]) {
    if (!beginBusy("正在检查更新…")) {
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
      endBusy();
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
    if (!beginBusy(`正在合并对端锁（${agentLabel} · ${count} 个）…`)) {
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
      endBusy();
    }
  }

  async function confirmRepairLockViaCli() {
    if (!pendingLockRepair) {
      return;
    }
    const { agentId, slotPath, agentLabel, source, skillNames: targets } =
      pendingLockRepair;
    const count = targets.length;
    if (!beginBusy(`正在用 CLI 按名安装（${agentLabel} · ${count} 个）…`)) {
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
      endBusy();
    }
  }

  async function runUpgrade(names: string[]) {
    if (names.length === 0 || !beginBusy(`正在升级（${names.length} 个）…`)) {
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
      endBusy();
    }
  }

  async function confirmUpgradeAdopt() {
    if (!pendingUpgradeAdopt || !beginBusy()) {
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
      endBusy();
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
    const next = statusFilter === id ? "all" : id;
    if (next === "all") {
      setStatusFilter("all");
      return;
    }
    const inLibrary = libraryRows.some((row) => row.summarySource === id);
    if (inLibrary) {
      if (view !== "library") {
        inboxFilterRef.current = next;
        setView("library");
        return;
      }
      setStatusFilter(next);
      return;
    }
    const hit = agentSlotWithSource(page, id);
    if (
      hit &&
      (view === "library" ||
        view.agentId !== hit.agent.id ||
        view.slotPath !== hit.slotPath)
    ) {
      inboxFilterRef.current = next;
      selectAgent(hit.agent, hit.slotPath);
      return;
    }
    setStatusFilter(next);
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
    const busyLabel =
      skillNames.length === 1
        ? `正在安装「${skillNames[0]}」…`
        : `正在补齐 ${skillNames.length} 个 skill…`;
    if (!beginBusy(busyLabel)) {
      return;
    }
    try {
      let installed = 0;
      for (const skillName of skillNames) {
        const applicable = writableNotInstalledSlots(agents, skillName).map(
          (candidate) => candidate.slotPath,
        );
        if (applicable.length === 0) {
          continue;
        }
        await invoke("install_skill_to_slots", {
          skillName,
          slotPaths: applicable,
        });
        installed += 1;
      }
      if (installed === 0) {
        throw new Error("这些 skill 在所选 Agent 里都已经装过，或不适用");
      }
      setCheckedSkills({});
      await refresh(nameQuery);
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy();
    }
  }

  async function setSkillsIgnored(names: string[], ignored: boolean) {
    if (!selectedAgent || names.length === 0 || !beginBusy(ignored ? "正在忽略…" : "正在取消忽略…")) {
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
      endBusy();
    }
  }

  async function confirmBatchSync() {
    if (!pendingBatchSync || !beginBusy(pendingBatchSync === "overwrite" ? "正在用库覆盖…" : "正在写回库…")) {
      return;
    }
    const names = checkedNames.filter((name) => sourceOfChecked(name) === "modified");
    try {
      for (const name of names) {
        const slotPath = pathFor(name);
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
      endBusy();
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
      pendingLockRepair,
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
  });
  useEscape(drawerOpen && !dialogOpen, closeDrawer);

  const selectedLibraryRow =
    view === "library" && selectedSkill
      ? (libraryRows.find((row) => row.name === selectedSkill.skill.name) ?? null)
      : null;
  const libraryInstallable =
    selectedLibraryRow != null &&
    writableNotInstalledSlots(page?.agents ?? [], selectedLibraryRow.name).length > 0;

  useListKeys({
    enabled: !dialogOpen,
    names: [],
    selectedName: selectedSkill?.skill.name ?? null,
    onSelect: (name) => {
      if (view === "library") {
        const row = libraryRows.find((item) => item.name === name);
        if (row) {
          openLibrarySkill(row);
        }
        return;
      }
      for (const group of listed.groups) {
        const skill = group.skills.find((item) => item.name === name);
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
      for (const group of listed.groups) {
        const skill = group.skills.find((item) => item.name === name);
        if (skill) {
          openSkill(skill, group.source);
          return;
        }
      }
    },
    onSelectAll: () => {
      if (view === "library") {
        toggleAllChecked(
          libraryRows.map((row) => row.name),
          true,
        );
        return;
      }
      const names: string[] = [];
      for (const group of listed.groups) {
        for (const skill of group.skills) {
          if (group.source !== "notInstalled") {
            names.push(skill.name);
          }
        }
      }
      toggleAllChecked(names, true);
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
      active={statusFilter}
      fillCount={fillCount}
      busy={busy}
      onPick={openInbox}
      onFill={() => void fillThisMachine()}
    />
    <div
      className={[
        "skills-page",
        drawerOpen ? "with-detail" : "",
        sidebarOpen ? "sidebar-open" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <SkillSidebar
        page={page}
        view={view}
        libraryCount={libraryRows.length}
        libraryNotInstalled={
          libraryRows.filter((row) => row.summarySource === "notInstalled").length
        }
        busy={busy}
        onSelectLibrary={() => setView("library")}
        onSelectAgent={selectAgent}
        onRegisterOffer={(offer) => void registerOffer(offer)}
      />

      {view === "library" ? (
        <SkillListPane
          mode="library"
          contextTitle={contextTitle}
          rows={libraryRows}
          agents={page?.agents ?? []}
          selectedName={selectedSkill?.skill.name ?? null}
          onOpen={openLibrarySkill}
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
          onImportAllLocal={() => void beginImportAllLocal()}
          nameQuery={nameQuery}
          onNameQuery={(q) => void applyFilter(q)}
          nameFilterRef={nameFilterRef}
          statusFilter={statusFilter}
          onStatusFilter={setStatusFilter}
          scopeFilter={scopeFilter}
          onScopeFilter={setScopeFilter}
          machineReady={machineName.trim().length > 0}
          machineName={machineName}
          onSetInstallScope={(name, agentIds, scope) => void setInstallScope(name, agentIds, scope)}
          duplicateMarks={libraryDuplicateMarks}
          onToggleSidebar={() => setSidebarOpen((open) => !open)}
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
          onOpenSkill={openSkill}
          busy={busy}
          canTransfer={otherTargets.length > 0}
          canImport={checkedLocalOnly.length > 0}
          onImport={openImportBatch}
          onImportNames={openImportNames}
          onImportAllLocal={() => void beginImportAllLocal()}
          onCopyNames={(names) => openTransferPick("copy", names)}
          onMigrateNames={(names) => openTransferPick("migrate", names)}
          onDeleteNames={(names) => void beginDelete(names)}
          onIgnoreNames={(names) => void setSkillsIgnored(names, true)}
          onUnignoreNames={(names) => void setSkillsIgnored(names, false)}
          onOpenDirectory={(name) => void revealSkillDirectory(name)}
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
          machineReady={machineName.trim().length > 0}
          machineName={machineName}
          onSetInstallScope={(name, agentIds, scope) => void setInstallScope(name, agentIds, scope)}
          duplicateMarks={agentDuplicateMarks}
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
          emptyHint={
            selectedAgent
              ? (selectedAgent.alsoReadsNote ?? "这个 Agent 还没有技能目录。")
              : undefined
          }
        />
      )}

      {pendingBatchSync ? (
        <BatchSyncDialog
          titleId="skill-batch-sync-title"
          title={
            pendingBatchSync === "overwrite"
              ? `用库覆盖 · ${checkedModified.length} 个`
              : `写回库 · ${checkedModified.length} 个`
          }
          lead={
            pendingBatchSync === "overwrite"
              ? "覆盖会改这个 Agent 里的文件，库不动。"
              : "写回库会改库里的正文，这个 Agent 不动。"
          }
          busy={busy}
          confirmLabel={pendingBatchSync === "overwrite" ? "用库覆盖" : "写回库"}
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
          skillNames={pendingImportNames}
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
          skillNames={pendingTargetPick.skillNames}
          targets={otherTargets}
          busy={busy}
          onCancel={() => {
            if (!busy) {
              setPendingTargetPick(null);
            }
          }}
          onConfirm={(ids) =>
            void runTransferToTargets(
              pendingTargetPick.mode,
              pendingTargetPick.skillNames,
              ids,
            )
          }
        />
      ) : null}

      {pendingDelete ? (
        <DeleteConfirmDialog
          pendingDelete={pendingDelete}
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

      {drawerOpen ? (
        <button
          type="button"
          className="inspector-overlay-scrim"
          aria-label="关闭详情"
          onClick={closeDrawer}
        />
      ) : null}
      {drawerOpen && selectedSkill ? (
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
                    onClick={() => openImportNames([selectedSkill.skill.name])}
                  >
                    收入库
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
                    用库覆盖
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
                          label: "写回库",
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
            cliWarnings={cliWarnings}
            cliMessage={cliMessage}
            libraryRow={selectedLibraryRow}
            agents={page?.agents ?? []}
            duplicateMark={
              view === "library"
                ? libraryDuplicateMarks.get(selectedSkill.skill.name)
                : agentDuplicateMarks.get(selectedSkill.skill.name)
            }
          />
        </aside>
      ) : null}
    </div>
    </>
  );
}
