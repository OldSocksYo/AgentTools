import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  McpDeleteConfirmDialog,
  McpLibraryDeleteConfirmDialog,
  McpTransferOverwriteDialog,
} from "./mcp/ActionConfirmDialogs";
import McpDetailPane from "./mcp/McpDetailPane";
import McpExpectedInstallDialog from "./mcp/McpExpectedInstallDialog";
import McpImportBatchDialog from "./mcp/McpImportBatchDialog";
import McpLibraryInstallDialog from "./mcp/McpLibraryInstallDialog";
import McpListPane from "./mcp/McpListPane";
import McpSidebar from "./mcp/McpSidebar";
import McpTransferTargetDialog from "./mcp/McpTransferTargetDialog";
import McpInbox, { collectMcpInboxRows, mcpInboxItems } from "./mcp/McpInbox";
import InboxBar from "./skills/InboxBar";
import ConfirmActionDialog from "./ui/ConfirmActionDialog";
import CheckboxPickDialog from "./ui/CheckboxPickDialog";
import { remainingCopyTargetIds } from "./mcp/copyTargets";
import {
  libraryInstallSecretsError,
  partitionLibraryInstallRows,
} from "./mcp/libraryInstall";
import { sourceLabel } from "./mcp/labels";
import { matchesNameQuery } from "./ui/nameQuery";
import { machinesForScope, type InstallScope } from "./ui/InstallScopeField";
import BatchSyncDialog from "./ui/BatchSyncDialog";
import RowMoreMenu from "./ui/RowMoreMenu";
import useDrawerDismiss from "./ui/useDrawerDismiss";
import useDrawerMotion from "./ui/useDrawerMotion";
import useEscape from "./ui/useEscape";
import useListKeys from "./ui/useListKeys";
import type {
  CopyMcpResult,
  DeleteLibraryMcpPreview,
  DeleteMcpPreview,
  McpClientScan,
  McpDiffSides,
  McpEntry,
  McpLibraryRow,
  McpPage as McpPageData,
  McpPresetOffer,
  McpSidebarView,
  McpStatusFilter,
  OtherMcpTarget,
  PendingLibraryMcpDelete,
  PendingMcpDelete,
  PendingMcpTransfer,
  SelectedMcp,
} from "./mcp/types";

type PendingMcpTargetPick = {
  mode: "copy" | "migrate";
  serverNames: string[];
};

function findEntry(
  page: McpPageData,
  clientId: string,
  serverName: string,
): SelectedMcp | null {
  const client = page.clients.find((c) => c.id === clientId);
  if (!client) {
    return null;
  }
  for (const group of client.groups) {
    const entry = group.servers.find((s) => s.name === serverName);
    if (entry) {
      return { entry, source: group.source, clientId };
    }
  }
  return null;
}

export default function McpPage({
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
  /** Increments when the catalog changes. 0 waits for the first open. */
  scanEpoch?: number;
  machineName?: string;
  active?: boolean;
  libraryPath?: string;
  onOpenSettings?: (tab?: "machine" | "sync" | "agent" | "mcp") => void;
  settingsMenu?: ReactNode;
  onInboxCount?: (count: number) => void;
  focusHit?: {
    name: string;
    where: string;
    clientId?: string;
  } | null;
  focusHitNonce?: number;
}) {
  const [page, setPage] = useState<McpPageData | null>(null);
  const [view, setView] = useState<McpSidebarView>("library");
  const [nameQuery, setNameQuery] = useState("");
  const nameFilterRef = useRef<HTMLInputElement | null>(null);
  const [statusFilter, setStatusFilter] = useState<McpStatusFilter>("all");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const busyEpochRef = useRef(0);
  const scanRequestIdRef = useRef(0);
  const [selected, setSelected] = useState<SelectedMcp | null>(null);
  const [libraryRow, setLibraryRow] = useState<McpLibraryRow | null>(null);
  const [diff, setDiff] = useState<McpDiffSides | null>(null);
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [pendingTargetPick, setPendingTargetPick] = useState<PendingMcpTargetPick | null>(
    null,
  );
  const [pendingImportNames, setPendingImportNames] = useState<string[] | null>(null);
  const [pendingBatchSync, setPendingBatchSync] = useState<
    "overwrite" | "adopt" | null
  >(null);
  const [pendingLibraryInstall, setPendingLibraryInstall] = useState<
    McpLibraryRow[] | null
  >(null);
  const [pendingLibraryExpected, setPendingLibraryExpected] =
    useState<McpLibraryRow | null>(null);
  const [pendingTransfer, setPendingTransfer] = useState<PendingMcpTransfer | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingMcpDelete | null>(null);
  const [pendingLibraryDelete, setPendingLibraryDelete] =
    useState<PendingLibraryMcpDelete | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const pendingOpenRef = useRef<{
    clientId: string;
    name: string;
    showDiff?: boolean;
  } | null>(null);
  const pendingInboxActionRef = useRef<{
    source: string;
    name: string;
    clientId: string;
    secretsMissing: boolean;
  } | null>(null);
  const appliedFocusNonceRef = useRef(0);
  const pendingLibraryOpenRef = useRef<string | null>(null);
  const [copyDiffName, setCopyDiffName] = useState<string | null>(null);
  const [copyDiffSides, setCopyDiffSides] = useState<McpDiffSides | null>(null);
  const [pendingSingleSync, setPendingSingleSync] = useState<"overwrite" | "adopt" | null>(
    null,
  );
  const [crossInbox, setCrossInbox] = useState<McpStatusFilter | null>(null);
  const [diffPreview, setDiffPreview] = useState(false);
  const [pendingFill, setPendingFill] = useState<
    { serverName: string; clientId: string; label: string }[] | null
  >(null);
  const [pendingReveal, setPendingReveal] = useState<string | null>(null);
  const pageRef = useRef(page);
  pageRef.current = page;
  const nameQueryRef = useRef(nameQuery);
  nameQueryRef.current = nameQuery;
  const refreshRef = useRef<
    ((query: string) => Promise<McpPageData | undefined>) | null
  >(null);

  const refresh = useCallback(
    async (_query: string) => {
      const requestId = ++scanRequestIdRef.current;
      const result = await invoke<McpPageData>("scan_mcp", { nameQuery: "" });
      if (requestId !== scanRequestIdRef.current) {
        return result;
      }
      setPage(result);
      return result;
    },
    [onError],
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

  async function registerOffer(offer: McpPresetOffer) {
    const busyId = beginBusy("登记中…");
    if (busyId == null) {
      return;
    }
    try {
      await invoke("register_mcp_client", {
        registration: {
          id: offer.id,
          displayName: offer.displayName,
          configPath: offer.configPath,
          format: offer.format,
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

  useEffect(() => {
    if (scanEpoch <= 0) {
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        await refreshRef.current?.(nameQueryRef.current);
      } catch (e) {
        if (!cancelled) {
          onError(e instanceof Error ? e.message : String(e));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [onError, scanEpoch]);

  useEffect(() => {
    onInboxCount?.(
      mcpInboxItems(page).reduce((sum, item) => sum + item.count, 0),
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
    if (!focusHit.clientId) {
      const row = page.libraryServers.find((item) => item.name === focusHit.name);
      if (view === "library") {
        if (row) {
          openLibraryRow(row);
        }
        return;
      }
      pendingLibraryOpenRef.current = focusHit.name;
      setView("library");
      return;
    }
    pendingOpenRef.current = { clientId: focusHit.clientId, name: focusHit.name };
    setView({ clientId: focusHit.clientId });
  }, [focusHit, focusHitNonce, page]);

  const selectedClient =
    view === "library"
      ? null
      : (page?.clients.find((client) => client.id === view.clientId) ?? null);

  useEffect(() => {
    if (!pendingTransfer || !selectedClient || !copyDiffName) {
      setCopyDiffSides(null);
      return;
    }
    let cancelled = false;
    void invoke<McpDiffSides>("read_mcp_copy_diff", {
      sourceClientId: selectedClient.id,
      targetClientId: pendingTransfer.targetClientId,
      serverName: copyDiffName,
    })
      .then((sides) => {
        if (!cancelled) {
          setCopyDiffSides(sides);
        }
      })
      .catch((e) => {
        if (!cancelled) {
          setCopyDiffSides(null);
          onError(e instanceof Error ? e.message : String(e));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [pendingTransfer, selectedClient, copyDiffName, onError]);

  useEffect(() => {
    const pending = pendingOpenRef.current;
    pendingOpenRef.current = null;
    setChecked({});
    setPendingTargetPick(null);
    setPendingImportNames(null);
    setPendingTransfer(null);
    setPendingDelete(null);
    setPendingLibraryDelete(null);
    setDiff(null);
    setStatusFilter("all");
    setLibraryRow(null);
    const pendingLibrary = pendingLibraryOpenRef.current;
    pendingLibraryOpenRef.current = null;
    if (pendingLibrary && view === "library") {
      const row = pageRef.current?.libraryServers.find(
        (item) => item.name === pendingLibrary,
      );
      if (row) {
        openLibraryRow(row);
      }
      return;
    }
    if (pending) {
      const current = pageRef.current;
      const found = current ? findEntry(current, pending.clientId, pending.name) : null;
      setSelected(found);
      if (pending.showDiff || found?.source === "modified") {
        setDiffPreview(true);
      }
      const inboxAction = pendingInboxActionRef.current;
      pendingInboxActionRef.current = null;
      if (inboxAction?.source === "localOnly" && !inboxAction.secretsMissing) {
        setPendingImportNames([inboxAction.name]);
      }
      return;
    }
    setSelected(null);
  }, [view]);

  const otherTargets: OtherMcpTarget[] = useMemo(
    () =>
      (page?.clients ?? [])
        .filter((client) => client.id !== selectedClient?.id && client.writable)
        .map((client) => ({ client })),
    [page, selectedClient?.id],
  );

  useEffect(() => {
    if (!selected) {
      setDiff(null);
      return;
    }
    if (
      view !== "library" &&
      selected.source === "modified" &&
      selected.clientId
    ) {
      let cancelled = false;
      (async () => {
        try {
          const sides = await invoke<McpDiffSides>("read_mcp_diff", {
            clientId: selected.clientId,
            serverName: selected.entry.name,
          });
          if (!cancelled) {
            setDiff(sides);
          }
        } catch {
          if (!cancelled) {
            setDiff(null);
          }
        }
      })();
      return () => {
        cancelled = true;
      };
    }
    setDiff(null);
    return undefined;
  }, [selected, page?.clients, view]);

  async function runBusy(action: () => Promise<void>, label = "处理中…") {
    const busyId = beginBusy(label);
    if (busyId == null) {
      return;
    }
    try {
      await action();
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy(busyId);
    }
  }

  function setInstallScope(name: string, agentIds: string[], scope: InstallScope) {
    void runBusy(async () => {
      await invoke("set_mcp_expected_install", {
        serverName: name,
        agentIds,
        machines: machinesForScope(scope, machineName),
      });
      await refresh(nameQuery);
    }, "正在保存安装范围…");
  }

  function openLibraryRow(row: McpLibraryRow) {
    cancelDrawerClose();
    setLibraryRow(row);
    setDiffPreview(false);
    setSelected({
      entry: {
        name: row.name,
        inLibrary: true,
        expectedAgents: row.expectedAgents,
        expectedMachines: row.expectedMachines,
        maskedDefinition: row.maskedDefinition,
        secretsMissing: row.secretsMissing,
      },
      source: row.summarySource,
    });
  }

  function openEntry(entry: McpEntry, source: string) {
    cancelDrawerClose();
    setLibraryRow(null);
    setDiffPreview(source === "modified");
    setSelected({
      entry,
      source,
      clientId: selectedClient?.id,
    });
  }

  function toggleLibraryRow(row: McpLibraryRow) {
    if (selected?.entry.name === row.name) {
      closeDrawer();
      return;
    }
    openLibraryRow(row);
  }

  function toggleEntry(entry: McpEntry, source: string) {
    if (selected?.entry.name === entry.name && selected.source === source) {
      closeDrawer();
      return;
    }
    openEntry(entry, source);
  }

  async function overwriteSelectedMcp() {
    if (!selectedClient || !selected) {
      return;
    }
    if (pendingSingleSync !== "overwrite") {
      setPendingSingleSync("overwrite");
      return;
    }
    await runBusy(async () => {
      await invoke("overwrite_mcp_from_library", {
        clientId: selectedClient.id,
        serverName: selected.entry.name,
      });
      const next = await refresh(nameQuery);
      setSelected(findEntry(next, selectedClient.id, selected.entry.name));
      setPendingSingleSync(null);
    }, "正在用 MCP 库替换这台电脑上的副本…");
  }

  async function adoptSelectedMcp() {
    if (!selectedClient || !selected) {
      return;
    }
    if (pendingSingleSync !== "adopt") {
      setPendingSingleSync("adopt");
      return;
    }
    await runBusy(async () => {
      await invoke("adopt_mcp_from_client", {
        clientId: selectedClient.id,
        serverName: selected.entry.name,
      });
      const next = await refresh(nameQuery);
      setSelected(findEntry(next, selectedClient.id, selected.entry.name));
      setPendingSingleSync(null);
    }, "正在写回 MCP 库…");
  }

  async function installSelectedMcp(
    entry = selected?.entry,
    client = selectedClient,
  ) {
    if (!client || !entry) {
      return;
    }
    if (entry.secretsMissing) {
      onError("先在详情里填写本机密钥，才能安装");
      return;
    }
    await runBusy(async () => {
      await invoke("install_mcp", {
        clientId: client.id,
        serverName: entry.name,
      });
      const next = await refresh(nameQuery);
      setSelected(findEntry(next, client.id, entry.name));
      setPendingReveal(client.configPath);
      onError(`已把「${entry.name}」安装到 ${client.displayName}`, "info");
    }, `正在安装「${entry.name}」…`);
  }

  const filteredVisibleNames = useMemo(() => {
    if (!selectedClient) {
      return new Set<string>();
    }
    const names = new Set<string>();
    for (const group of selectedClient.groups) {
      for (const server of group.servers) {
        if (!matchesNameQuery(server.name, "", nameQuery)) {
          continue;
        }
        const ignored = Boolean(server.ignored);
        if (statusFilter === "ignored") {
          if (ignored) {
            names.add(server.name);
          }
        } else if (statusFilter === "localOnly") {
          if (group.source === "localOnly" && !ignored) {
            names.add(server.name);
          }
        } else if (statusFilter === "secretsMissing") {
          if (server.secretsMissing) {
            names.add(server.name);
          }
        } else if (statusFilter === "all" || group.source === statusFilter) {
          names.add(server.name);
        }
      }
    }
    return names;
  }, [selectedClient, statusFilter, nameQuery]);

  const checkedNames = Object.entries(checked)
    .filter(([name, on]) => on && filteredVisibleNames.has(name))
    .map(([name]) => name);

  function sourceOfChecked(name: string): string | null {
    if (!selectedClient) {
      return null;
    }
    for (const group of selectedClient.groups) {
      if (group.servers.some((s) => s.name === name)) {
        return group.source;
      }
    }
    return null;
  }

  const checkedLocalOnly = checkedNames.filter((name) => {
    if (sourceOfChecked(name) !== "localOnly" || !selectedClient) {
      return false;
    }
    for (const group of selectedClient.groups) {
      const server = group.servers.find((item) => item.name === name);
      if (server) {
        return !server.ignored;
      }
    }
    return false;
  });
  const checkedModified = checkedNames.filter(
    (name) => sourceOfChecked(name) === "modified",
  );
  const allCheckedModified =
    checkedNames.length > 0 && checkedModified.length === checkedNames.length;

  function openTransferPick(mode: "copy" | "migrate", serverNames: string[]) {
    if (serverNames.length === 0) {
      return;
    }
    if (otherTargets.length === 0) {
      onError("没有可写入的其他客户端");
      return;
    }
    setPendingDelete(null);
    setPendingTransfer(null);
    setPendingImportNames(null);
    setPendingTargetPick({ mode, serverNames });
    onError(null);
  }

  function openImportNames(serverNames: string[]) {
    if (serverNames.length === 0) {
      onError("请勾选「未入库」的 MCP 再收入库");
      return;
    }
    setPendingDelete(null);
    setPendingTransfer(null);
    setPendingTargetPick(null);
    setPendingImportNames(serverNames);
    onError(null);
  }

  function openImportBatch() {
    openImportNames(checkedLocalOnly);
  }

  async function runTransferToTargets(
    mode: "copy" | "migrate",
    serverNames: string[],
    targetClientIds: string[],
  ) {
    if (
      !selectedClient ||
      busyRef.current ||
      serverNames.length === 0 ||
      targetClientIds.length === 0
    ) {
      return;
    }
    const targets = targetClientIds
      .map((id) => otherTargets.find((t) => t.client.id === id))
      .filter((t): t is OtherMcpTarget => t != null);
    if (targets.length === 0) {
      onError("请先选择目标客户端");
      return;
    }
    setPendingTargetPick(null);
    await runBusy(async () => {
      for (let i = 0; i < targets.length; i++) {
        const target = targets[i];
        const result = await invoke<CopyMcpResult>("copy_mcp", {
          sourceClientId: selectedClient.id,
          serverNames,
          targetClientId: target.client.id,
        });
        if (result.needsConfirm.length > 0) {
          setPendingTransfer({
            mode,
            targetClientId: target.client.id,
            targetLabel: target.client.displayName,
            serverNames,
            needsConfirm: result.needsConfirm,
            remainingTargetIds: remainingCopyTargetIds(
              targets.map((t) => t.client.id),
              target.client.id,
            ),
          });
          setCopyDiffName(result.needsConfirm[0] ?? null);
          setCopyDiffSides(null);
          return;
        }
      }
      if (mode === "migrate") {
        await invoke("delete_mcp_from_client", {
          clientId: selectedClient.id,
          serverNames,
          alsoDeleteLibrary: false,
        });
      }
      setChecked({});
      await refresh(nameQuery);
    }, mode === "migrate" ? "正在迁移 MCP…" : "正在复制 MCP…");
  }

  async function setMcpIgnored(names: string[], ignored: boolean) {
    if (!selectedClient || names.length === 0) {
      return;
    }
    await runBusy(async () => {
      await invoke("set_mcp_ignored", {
        clientId: selectedClient.id,
        serverNames: names,
        ignored,
      });
      await refresh(nameQuery);
    }, ignored ? "正在忽略…" : "正在取消忽略…");
  }

  async function confirmMcpBatchSync() {
    if (!pendingBatchSync || !selectedClient) {
      return;
    }
    const names = checkedNames.filter((name) => sourceOfChecked(name) === "modified");
    const mode = pendingBatchSync;
    await runBusy(async () => {
      for (const name of names) {
        if (mode === "overwrite") {
          await invoke("overwrite_mcp_from_library", {
            clientId: selectedClient.id,
            serverName: name,
          });
        } else {
          await invoke("adopt_mcp_from_client", {
            clientId: selectedClient.id,
            serverName: name,
          });
        }
      }
      setPendingBatchSync(null);
      setChecked({});
      await refresh(nameQuery);
    }, mode === "overwrite" ? "正在用库覆盖…" : "正在写回库…");
  }

  async function confirmImportBatch(clientIds: string[], machines: string[]) {
    if (
      !selectedClient ||
      !pendingImportNames ||
      pendingImportNames.length === 0
    ) {
      return;
    }
    const busyId = beginBusy();
    if (busyId == null) {
      return;
    }
    if (clientIds.length === 0) {
      endBusy(busyId);
      onError("请至少勾选一个客户端");
      return;
    }
    try {
      await invoke("import_mcp_many", {
        clientId: selectedClient.id,
        serverNames: pendingImportNames,
        agentIds: clientIds,
        machines,
      });
      setPendingImportNames(null);
      setChecked({});
      setSelected(null);
      setLibraryRow(null);
      await refresh(nameQuery);
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy(busyId);
    }
  }

  async function beginDelete(serverNames: string[]) {
    if (!selectedClient || serverNames.length === 0) {
      return;
    }
    await runBusy(async () => {
      const preview = await invoke<DeleteMcpPreview>("preview_delete_mcp", {
        clientId: selectedClient.id,
        serverNames,
      });
      const singleName = serverNames.length === 1 ? serverNames[0] : null;
      const inLibrary = singleName
        ? (selectedClient.groups
            .flatMap((group) => group.servers)
            .find((server) => server.name === singleName)?.inLibrary ?? false)
        : false;
      setPendingDelete({
        serverNames,
        preview,
        alsoDeleteLibrary: false,
        inLibrary,
      });
      setPendingLibraryDelete(null);
      setPendingTransfer(null);
      setPendingTargetPick(null);
      setPendingImportNames(null);
      onError(null);
    });
  }

  async function beginLibraryDelete(serverNames: string[]) {
    if (serverNames.length === 0) {
      return;
    }
    await runBusy(async () => {
      const preview = await invoke<DeleteLibraryMcpPreview>(
        "preview_delete_mcp_from_library",
        { serverNames },
      );
      setPendingLibraryDelete({ serverNames, preview });
      setPendingDelete(null);
      setPendingTransfer(null);
      setPendingTargetPick(null);
      setPendingImportNames(null);
      onError(null);
    });
  }

  async function confirmLibraryDelete() {
    await runBusy(async () => {
      if (!pendingLibraryDelete) {
        return;
      }
      await invoke("delete_mcp_from_library", {
        serverNames: pendingLibraryDelete.serverNames,
      });
      setPendingLibraryDelete(null);
      setChecked({});
      setSelected(null);
      setLibraryRow(null);
      await refresh(nameQuery);
    });
  }

  const finishCloseDrawer = useCallback(() => {
    setSelected(null);
    setLibraryRow(null);
    setDiff(null);
  }, []);
  const {
    entered: drawerEntered,
    exiting: drawerExiting,
    startClose: closeDrawer,
    cancelClose: cancelDrawerClose,
  } = useDrawerMotion(selected !== null && !crossInbox, finishCloseDrawer);

  const drawerOpen = selected !== null;
  const detailContextLabel =
    view === "library"
      ? "库"
      : (selectedClient?.displayName ?? "客户端");
  const detailStatusLabel = selected ? sourceLabel(selected.source) : "";

  const dialogOpen = Boolean(
    pendingTargetPick ||
      pendingImportNames ||
      pendingLibraryInstall ||
      pendingLibraryExpected ||
      pendingBatchSync ||
      pendingTransfer ||
      pendingDelete ||
      pendingLibraryDelete ||
      pendingSingleSync ||
      pendingFill ||
      pendingReveal,
  );

  useEffect(() => {
    if (focusSearchNonce <= 0 || !active) {
      return;
    }
    nameFilterRef.current?.focus();
    nameFilterRef.current?.select();
  }, [active, focusSearchNonce]);

  useEffect(() => {
    if (!active) {
      cancelBusy();
    }
  }, [active]);

  useEscape(dialogOpen && !busy, () => {
    setPendingTargetPick(null);
    setPendingImportNames(null);
    setPendingBatchSync(null);
    setPendingLibraryInstall(null);
    setPendingLibraryExpected(null);
    setPendingTransfer(null);
    setPendingDelete(null);
    setPendingLibraryDelete(null);
    setPendingSingleSync(null);
    setPendingFill(null);
    setPendingReveal(null);
  });
  useEscape(drawerOpen && !dialogOpen, closeDrawer);
  useDrawerDismiss(drawerOpen && !dialogOpen && !crossInbox, closeDrawer);

  useListKeys({
    enabled: active && !dialogOpen && !crossInbox,
    names: [],
    selectedName: selected?.entry.name ?? null,
    onSelect: (name) => {
      if (view === "library") {
        const row = page?.libraryServers.find((item) => item.name === name);
        if (row) {
          openLibraryRow(row);
        }
        return;
      }
      if (!selectedClient) {
        return;
      }
      for (const group of selectedClient.groups) {
        const entry = group.servers.find((item) => item.name === name);
        if (entry) {
          openEntry(entry, group.source);
          return;
        }
      }
    },
    onOpen: (name) => {
      if (view === "library") {
        const row = page?.libraryServers.find((item) => item.name === name);
        if (row) {
          openLibraryRow(row);
        }
        return;
      }
      if (!selectedClient) {
        return;
      }
      for (const group of selectedClient.groups) {
        const entry = group.servers.find((item) => item.name === name);
        if (entry) {
          openEntry(entry, group.source);
          return;
        }
      }
    },
    onSelectAll: () => {
      if (view === "library") {
        const names = (page?.libraryServers ?? [])
          .filter((row) => matchesNameQuery(row.name, "", nameQuery))
          .filter((row) => {
            if (statusFilter === "all") {
              return true;
            }
            if (statusFilter === "secretsMissing") {
              return Boolean(row.secretsMissing);
            }
            return row.summarySource === statusFilter;
          })
          .map((row) => row.name);
        setChecked((prev) => {
          const next = { ...prev };
          for (const name of names) {
            next[name] = true;
          }
          return next;
        });
        return;
      }
      setChecked((prev) => {
        const next = { ...prev };
        for (const name of filteredVisibleNames) {
          next[name] = true;
        }
        return next;
      });
    },
  });

  async function confirmMcpDelete() {
    await runBusy(async () => {
      if (!selectedClient || !pendingDelete) {
        return;
      }
      const alsoDeleteLibrary =
        pendingDelete.alsoDeleteLibrary &&
        pendingDelete.inLibrary &&
        pendingDelete.serverNames.length === 1;
      await invoke("delete_mcp_from_client", {
        clientId: selectedClient.id,
        serverNames: pendingDelete.serverNames,
        alsoDeleteLibrary,
      });
      setPendingDelete(null);
      setChecked({});
      setSelected(null);
      await refresh(nameQuery);
    });
  }

  async function confirmMcpTransferOverwrite() {
    await runBusy(async () => {
      if (!selectedClient || !pendingTransfer) {
        return;
      }
      if (pendingTransfer.mode === "copy") {
        await invoke("copy_mcp_overwrite", {
          sourceClientId: selectedClient.id,
          serverNames: pendingTransfer.needsConfirm,
          targetClientId: pendingTransfer.targetClientId,
        });
        const remaining = pendingTransfer.remainingTargetIds;
        for (let i = 0; i < remaining.length; i++) {
          const targetId = remaining[i];
          const result = await invoke<CopyMcpResult>("copy_mcp", {
            sourceClientId: selectedClient.id,
            serverNames: pendingTransfer.serverNames,
            targetClientId: targetId,
          });
          if (result.needsConfirm.length > 0) {
            const label =
              page?.clients.find((c) => c.id === targetId)?.displayName ?? targetId;
            setPendingTransfer({
              mode: "copy",
              targetClientId: targetId,
              targetLabel: label,
              serverNames: pendingTransfer.serverNames,
              needsConfirm: result.needsConfirm,
              remainingTargetIds: remaining.slice(i + 1),
            });
            setCopyDiffName(result.needsConfirm[0] ?? null);
            setCopyDiffSides(null);
            await refresh(nameQuery);
            return;
          }
        }
        setPendingTransfer(null);
        setChecked({});
        await refresh(nameQuery);
        return;
      }

      // Migrate: overwrite the full transfer list on the current target, then
      // continue copy_mcp for remaining targets. Delete source only at the end.
      await invoke("copy_mcp_overwrite", {
        sourceClientId: selectedClient.id,
        serverNames: pendingTransfer.serverNames,
        targetClientId: pendingTransfer.targetClientId,
      });

      const remaining = pendingTransfer.remainingTargetIds;
      for (let i = 0; i < remaining.length; i++) {
        const targetId = remaining[i];
        const result = await invoke<CopyMcpResult>("copy_mcp", {
          sourceClientId: selectedClient.id,
          serverNames: pendingTransfer.serverNames,
          targetClientId: targetId,
        });
        if (result.needsConfirm.length > 0) {
          const label =
            page?.clients.find((c) => c.id === targetId)?.displayName ?? targetId;
          setPendingTransfer({
            mode: "migrate",
            targetClientId: targetId,
            targetLabel: label,
            serverNames: pendingTransfer.serverNames,
            needsConfirm: result.needsConfirm,
            remainingTargetIds: remaining.slice(i + 1),
          });
          setCopyDiffName(result.needsConfirm[0] ?? null);
          setCopyDiffSides(null);
          await refresh(nameQuery);
          return;
        }
      }

      await invoke("delete_mcp_from_client", {
        clientId: selectedClient.id,
        serverNames: pendingTransfer.serverNames,
        alsoDeleteLibrary: false,
      });
      setPendingTransfer(null);
      setChecked({});
      await refresh(nameQuery);
    });
  }

  const mcpInbox = mcpInboxItems(page);
  const mcpFillCount = mcpInbox.find((item) => item.id === "notInstalled")?.count ?? 0;

  return (
    <>
    <InboxBar
      items={mcpInbox}
      active={crossInbox ?? statusFilter}
      fillCount={mcpFillCount}
      busy={busy}
      onPick={(id) => setCrossInbox(id as McpStatusFilter)}
      onFill={() => {
        const targets: { serverName: string; clientId: string; label: string }[] = [];
        for (const row of page?.libraryServers ?? []) {
          if (row.secretsMissing) {
            continue;
          }
          for (const client of page?.clients ?? []) {
            if (!client.writable) {
              continue;
            }
            if (row.clientStatuses[client.id] !== "notInstalled") {
              continue;
            }
            const agentsOk =
              row.expectedAgents.length === 0 ||
              row.expectedAgents.includes(client.id);
            const machinesOk =
              row.expectedMachines.length === 0 ||
              row.expectedMachines.includes(machineName);
            if (!agentsOk || !machinesOk) {
              continue;
            }
            targets.push({
              serverName: row.name,
              clientId: client.id,
              label: `${row.name} → ${client.displayName}`,
            });
          }
        }
        if (targets.length === 0) {
          onError("没有可以安装的 MCP，或缺密钥尚未填写");
          return;
        }
        setPendingFill(targets);
      }}
      inboxOpen={crossInbox !== null}
      onOpenInbox={() => {
        if (crossInbox) {
          setCrossInbox(null);
          return;
        }
        closeDrawer();
        setCrossInbox("all");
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
          <McpInbox
            rows={collectMcpInboxRows(page, crossInbox)}
            busy={busy}
            onOpen={(row) => {
              pendingOpenRef.current = { clientId: row.clientId, name: row.name };
              setView({ clientId: row.clientId });
              setCrossInbox(null);
            }}
            onPrimary={(row) => {
              pendingOpenRef.current = {
                clientId: row.clientId,
                name: row.name,
                showDiff: row.source === "modified",
              };
              pendingInboxActionRef.current = {
                source: row.source,
                name: row.name,
                clientId: row.clientId,
                secretsMissing: row.secretsMissing,
              };
              setView({ clientId: row.clientId });
              setCrossInbox(null);
              if (row.secretsMissing) {
                pendingInboxActionRef.current = null;
                return;
              }
              if (row.source === "notInstalled") {
                pendingInboxActionRef.current = null;
                void runBusy(async () => {
                  await invoke("install_mcp", {
                    clientId: row.clientId,
                    serverName: row.name,
                  });
                  await refresh(nameQuery);
                  onError(`已把「${row.name}」安装到 ${row.clientName}`, "info");
                }, `正在安装「${row.name}」…`);
              }
            }}
          />
        </div>
      ) : (
      <>
      <McpSidebar
        page={page}
        view={view}
        libraryCount={page?.libraryServers.length ?? 0}
        libraryNotInstalled={
          (page?.libraryServers ?? []).filter(
            (row) => row.summarySource === "notInstalled",
          ).length
        }
        loading={page === null}
        busy={busy}
        onSelectLibrary={() => setView("library")}
        onSelectClient={(client: McpClientScan) =>
          setView({ clientId: client.id })
        }
        onRegisterOffer={(offer) => void registerOffer(offer)}
        onAddClient={() => onOpenSettings?.("mcp")}
        footer={settingsMenu}
      />
      {view === "library" ? (
        <McpListPane
          mode="library"
          rows={page?.libraryServers ?? []}
          clients={page?.clients ?? []}
          selectedName={selected?.entry.name ?? null}
          onOpen={toggleLibraryRow}
          busy={busy}
          checked={checked}
          onToggleChecked={(name, on) =>
            setChecked((prev) => ({ ...prev, [name]: on }))
          }
          onToggleAllChecked={(names, on) =>
            setChecked((prev) => {
              const next = { ...prev };
              for (const name of names) {
                next[name] = on;
              }
              return next;
            })
          }
          onInstallRow={(row) => {
            setPendingLibraryInstall([row]);
            onError(null);
          }}
          onInstallNames={(names) => {
            const rows = (page?.libraryServers ?? []).filter((row) =>
              names.includes(row.name),
            );
            if (rows.length === 0) {
              onError("没有可以安装的 MCP");
              return;
            }
            setPendingLibraryInstall(rows);
            onError(null);
          }}
          onDeleteNames={(names) => void beginLibraryDelete(names)}
          onExpectedRow={(row) => {
            setPendingLibraryExpected(row);
            onError(null);
          }}
          onDiffRow={(row) => {
            const client =
              (page?.clients ?? []).find(
                (c) => row.clientStatuses[c.id] === "modified",
              ) ?? null;
            if (!client) {
              onError("没有可查看差异的客户端");
              return;
            }
            pendingOpenRef.current = { clientId: client.id, name: row.name };
            setView({ clientId: client.id });
          }}
          nameQuery={nameQuery}
          onNameQuery={setNameQuery}
          machineReady={machineName.trim().length > 0}
          machineName={machineName}
          onSetInstallScope={setInstallScope}
          nameFilterRef={nameFilterRef}
          statusFilter={statusFilter}
          onStatusFilter={setStatusFilter}
          onToggleSidebar={() => setSidebarOpen((open) => !open)}
          loading={page === null}
          registeredCount={page?.clients.length ?? 0}
          onEmptyAction={() => {
            if ((page?.clients.length ?? 0) === 0) {
              onOpenSettings?.();
            }
          }}
          onOpenLibrary={() => {
            if (!libraryPath) {
              onError("还没有库路径");
              return;
            }
            void invoke("reveal_path", { path: libraryPath }).catch((e) =>
              onError(e instanceof Error ? e.message : String(e)),
            );
          }}
        />
      ) : (
        <McpListPane
          mode="client"
          client={selectedClient}
          groups={selectedClient?.groups ?? []}
          selected={selected}
          checked={checked}
          onToggleChecked={(name, on) =>
            setChecked((prev) => ({ ...prev, [name]: on }))
          }
          onOpenEntry={toggleEntry}
          onInstallEntry={(entry) => {
            openEntry(entry, "notInstalled");
            void installSelectedMcp(entry, selectedClient);
          }}
          busy={busy}
          canTransfer={otherTargets.length > 0}
          canImport={checkedLocalOnly.length > 0}
          onToggleAllChecked={(names, on) =>
            setChecked((prev) => {
              const next = { ...prev };
              for (const name of names) {
                next[name] = on;
              }
              return next;
            })
          }
          onImport={openImportBatch}
          onImportNames={openImportNames}
          onCopyNames={(names) =>
            openTransferPick(
              "copy",
              names.filter((name) => filteredVisibleNames.has(name)),
            )
          }
          onMigrateNames={(names) =>
            openTransferPick(
              "migrate",
              names.filter((name) => filteredVisibleNames.has(name)),
            )
          }
          onDeleteNames={(names) =>
            void beginDelete(names.filter((name) => filteredVisibleNames.has(name)))
          }
          onIgnoreNames={(names) => void setMcpIgnored(names, true)}
          onUnignoreNames={(names) => void setMcpIgnored(names, false)}
          canOverwrite={allCheckedModified}
          canAdopt={allCheckedModified}
          onOverwrite={() => setPendingBatchSync("overwrite")}
          onAdopt={() => setPendingBatchSync("adopt")}
          nameQuery={nameQuery}
          onNameQuery={setNameQuery}
          machineReady={machineName.trim().length > 0}
          machineName={machineName}
          onSetInstallScope={setInstallScope}
          nameFilterRef={nameFilterRef}
          statusFilter={statusFilter}
          onStatusFilter={setStatusFilter}
          onToggleSidebar={() => setSidebarOpen((open) => !open)}
          loading={page === null}
          registeredCount={page?.clients.length ?? 0}
        />
      )}
      </>
      )}

      {pendingFill ? (
        <CheckboxPickDialog
          titleId="mcp-fill-title"
          title="补齐这台电脑"
          lead="将把 MCP 库里的定义安装到勾选的客户端。缺密钥的项不会出现。确认前不会写入。"
          items={pendingFill.map((row) => ({
            id: `${row.serverName}\0${row.clientId}`,
            label: row.label,
          }))}
          emptyText="没有可以安装的目标。"
          resetKey={pendingFill.map((row) => row.label).join("\0")}
          defaultSelectedIds={pendingFill.map(
            (row) => `${row.serverName}\0${row.clientId}`,
          )}
          busy={busy}
          onCancel={() => {
            if (!busy) {
              setPendingFill(null);
            }
          }}
          onConfirm={(ids) => {
            const picked = new Set(ids);
            const targets = pendingFill.filter((row) =>
              picked.has(`${row.serverName}\0${row.clientId}`),
            );
            void runBusy(async () => {
              for (const target of targets) {
                await invoke("install_mcp", {
                  clientId: target.clientId,
                  serverName: target.serverName,
                });
              }
              setPendingFill(null);
              await refresh(nameQuery);
              onError("已安装到勾选的客户端", "info");
            }, "正在补齐 MCP…");
          }}
          confirmLabel="安装到勾选目标"
          busyLabel="安装中…"
          requireSelection
        />
      ) : null}

      {pendingSingleSync ? (
        <ConfirmActionDialog
          titleId="mcp-single-sync-title"
          title={
            pendingSingleSync === "overwrite"
              ? "用 MCP 库的版本替换这台电脑上的副本"
              : "用这台电脑上的副本替换 MCP 库"
          }
          lead={
            pendingSingleSync === "overwrite"
              ? `将改写「${selected?.entry.name ?? ""}」在这个客户端上的配置。`
              : `将改写 MCP 库里「${selected?.entry.name ?? ""}」的定义。`
          }
          stays={
            pendingSingleSync === "overwrite"
              ? "MCP 库里的定义保持不变。密钥仍只留在本机凭据。"
              : "这个客户端上的配置保持不变。密钥不会写入库。"
          }
          busy={busy}
          confirmLabel={
            pendingSingleSync === "overwrite"
              ? "替换这台电脑上的副本"
              : "写回 MCP 库"
          }
          onCancel={() => {
            if (!busy) {
              setPendingSingleSync(null);
            }
          }}
          onConfirm={() =>
            pendingSingleSync === "overwrite"
              ? void overwriteSelectedMcp()
              : void adoptSelectedMcp()
          }
        />
      ) : null}

      {pendingReveal ? (
        <ConfirmActionDialog
          titleId="mcp-reveal-title"
          title="已改配置"
          lead="可以打开这个客户端的配置文件所在目录。"
          stays="配置已经写入磁盘。"
          busy={busy}
          confirmLabel="打开目录"
          onCancel={() => setPendingReveal(null)}
          onConfirm={() => {
            const path = pendingReveal;
            setPendingReveal(null);
            void invoke("reveal_path", { path }).catch((e) =>
              onError(e instanceof Error ? e.message : String(e)),
            );
          }}
        />
      ) : null}

      {pendingBatchSync ? (
        <BatchSyncDialog
          titleId="mcp-batch-sync-title"
          title={
            pendingBatchSync === "overwrite"
              ? `用 MCP 库的版本替换这台电脑上的副本 · ${checkedModified.length} 个`
              : `写回 MCP 库 · ${checkedModified.length} 个`
          }
          lead={
            pendingBatchSync === "overwrite"
              ? "将改写这个客户端上的配置，MCP 库里的定义保持不变。"
              : "将改写 MCP 库里的定义，这个客户端上的配置保持不变。密钥不会写入库。"
          }
          busy={busy}
          confirmLabel={
            pendingBatchSync === "overwrite"
              ? "替换这台电脑上的副本"
              : "写回 MCP 库"
          }
          onCancel={() => {
            if (!busy) {
              setPendingBatchSync(null);
            }
          }}
          onConfirm={() => void confirmMcpBatchSync()}
        />
      ) : null}

      {pendingImportNames ? (
        <McpImportBatchDialog
          serverNames={pendingImportNames}
          clients={page?.clients ?? []}
          defaultClientId={selectedClient?.id ?? null}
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

      {pendingLibraryInstall ? (
        <McpLibraryInstallDialog
          rows={pendingLibraryInstall}
          clients={page?.clients ?? []}
          busy={busy}
          onCancel={() => {
            if (!busy) {
              setPendingLibraryInstall(null);
            }
          }}
          onConfirm={(clientIds) => {
            const rows = pendingLibraryInstall;
            const { installable, blocked } = partitionLibraryInstallRows(rows);
            if (installable.length === 0) {
              onError(
                libraryInstallSecretsError(blocked.map((row) => row.name)),
              );
              return;
            }
            void runBusy(async () => {
              let installed = 0;
              for (const row of installable) {
                const applicable = clientIds.filter(
                  (id) => row.clientStatuses[id] === "notInstalled",
                );
                if (applicable.length === 0) {
                  continue;
                }
                await invoke("install_mcp_many", {
                  serverName: row.name,
                  clientIds: applicable,
                });
                installed += 1;
              }
              if (installed === 0) {
                throw new Error("这些 MCP 在所选客户端里都已经装过，或不适用");
              }
              setPendingLibraryInstall(null);
              setChecked({});
              const next = await refresh(nameQuery);
              if (selected && rows.some((row) => row.name === selected.entry.name)) {
                const row = next.libraryServers.find(
                  (item) => item.name === selected.entry.name,
                );
                if (row) {
                  openLibraryRow(row);
                }
              }
              if (blocked.length > 0) {
                onError(
                  `已安装可装的 MCP。${libraryInstallSecretsError(blocked.map((row) => row.name))}`,
                  "warn",
                );
              }
            }, installable.length === 1 ? `正在安装「${installable[0]?.name ?? ""}」…` : `正在安装 ${installable.length} 个 MCP…`);
          }}
        />
      ) : null}

      {pendingLibraryExpected ? (
        <McpExpectedInstallDialog
          row={pendingLibraryExpected}
          clients={page?.clients ?? []}
          machineName={machineName}
          busy={busy}
          onCancel={() => {
            if (!busy) {
              setPendingLibraryExpected(null);
            }
          }}
          onConfirm={(clientIds, machinesText) => {
            const serverName = pendingLibraryExpected.name;
            void runBusy(async () => {
              const machines = machinesText
                .split(/[,，]/)
                .map((s) => s.trim())
                .filter(Boolean);
              await invoke("set_mcp_expected_install", {
                serverName,
                agentIds: clientIds,
                machines,
              });
              setPendingLibraryExpected(null);
              const next = await refresh(nameQuery);
              if (selected?.entry.name === serverName) {
                const row = next.libraryServers.find((r) => r.name === serverName);
                if (row) {
                  openLibraryRow(row);
                }
              }
            }, "正在保存安装目标…");
          }}
        />
      ) : null}

      {pendingTargetPick ? (
        <McpTransferTargetDialog
          mode={pendingTargetPick.mode}
          serverNames={pendingTargetPick.serverNames}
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
              pendingTargetPick.serverNames,
              ids,
            )
          }
        />
      ) : null}

      {pendingDelete ? (
        <McpDeleteConfirmDialog
          pending={pendingDelete}
          busy={busy}
          onConfirm={() => void confirmMcpDelete()}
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
        <McpLibraryDeleteConfirmDialog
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
        <McpTransferOverwriteDialog
          pending={pendingTransfer}
          busy={busy}
          copyDiffName={copyDiffName}
          onSelectCopyDiffName={(name) => {
            setCopyDiffName(name);
            setCopyDiffSides(null);
          }}
          copyDiffSides={copyDiffSides}
          onConfirm={() => void confirmMcpTransferOverwrite()}
          onCancel={() => {
            if (!busy) {
              setPendingTransfer(null);
              setCopyDiffName(null);
              setCopyDiffSides(null);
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
      {drawerOpen && selected && !crossInbox ? (
        <aside
          className="skills-detail-column"
          role="complementary"
          aria-label={selected.entry.name}
        >
          <div className="drawer-header">
            <div className="drawer-title-row">
              <div>
                <h2 className="drawer-title">{selected.entry.name}</h2>
                <p className="drawer-status">
                  {detailContextLabel}
                  {detailStatusLabel ? ` · ${detailStatusLabel}` : ""}
                </p>
              </div>
              <div className="drawer-title-actions">
                {view === "library" &&
                libraryRow &&
                (page?.clients ?? []).some(
                  (client) =>
                    libraryRow.clientStatuses[client.id] === "notInstalled" &&
                    client.writable,
                ) ? (
                  <button
                    type="button"
                    className="btn primary compact"
                    disabled={busy || Boolean(libraryRow.secretsMissing)}
                    title={
                      libraryRow.secretsMissing
                        ? "先填写本机密钥才能安装"
                        : undefined
                    }
                    onClick={() => {
                      setPendingLibraryInstall([libraryRow]);
                      onError(null);
                    }}
                  >
                    安装
                  </button>
                ) : null}
                {view !== "library" &&
                selected.source === "notInstalled" &&
                selectedClient?.writable ? (
                  <button
                    type="button"
                    className="btn primary compact"
                    disabled={busy || Boolean(selected.entry.secretsMissing)}
                    title={
                      selected.entry.secretsMissing
                        ? "先填写本机密钥才能安装"
                        : undefined
                    }
                    onClick={() => void installSelectedMcp()}
                  >
                    安装
                  </button>
                ) : null}
                {view !== "library" && selected.source === "localOnly" ? (
                  <button
                    type="button"
                    className="btn primary compact"
                    disabled={busy}
                    onClick={() => openImportNames([selected.entry.name])}
                  >
                    保存到 MCP 库
                  </button>
                ) : null}
                {view !== "library" && selected.source === "modified" ? (
                  <button
                    type="button"
                    className="btn primary compact"
                    disabled={busy || !selectedClient?.writable}
                    title="改这个客户端的配置，库不动"
                    onClick={() => void overwriteSelectedMcp()}
                  >
                    用 MCP 库替换
                  </button>
                ) : null}
                {view !== "library" && selected.source === "modified" ? (
                  <RowMoreMenu
                    items={[
                      {
                        id: "adopt",
                        label: "写回 MCP 库",
                        disabled: busy,
                        onSelect: () => void adoptSelectedMcp(),
                      },
                    ]}
                    disabled={busy}
                  />
                ) : null}
                <button type="button" className="drawer-close" title="Esc" onClick={closeDrawer}>
                  关闭
                </button>
              </div>
            </div>
          </div>
          <McpDetailPane
            viewMode={view === "library" ? "library" : "client"}
            selected={selected}
            libraryRow={libraryRow}
            selectedClient={selectedClient}
            clients={page?.clients ?? []}
            busy={busy}
            diff={diff}
            showDiff={diffPreview}
            onToggleDiff={() => setDiffPreview((open) => !open)}
            onSecretsSaved={() => {
              void refresh(nameQuery).then((next) => {
                if (!next || !selected) {
                  return;
                }
                if (view === "library") {
                  const row = next.libraryServers.find(
                    (item) => item.name === selected.entry.name,
                  );
                  if (row) {
                    openLibraryRow(row);
                  }
                  return;
                }
                if (selected.clientId) {
                  setSelected(findEntry(next, selected.clientId, selected.entry.name));
                }
              });
            }}
            onError={(message) => onError(message)}
          />
        </aside>
      ) : null}
    </div>
    </>
  );
}
