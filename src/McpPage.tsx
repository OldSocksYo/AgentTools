import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { sourceLabel } from "./mcp/labels";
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
  scanEpoch = 0,
}: {
  onError: (message: string | null) => void;
  onProgress?: (label: string | null) => void;
  /** Increments when the catalog changes. 0 waits for the first open. */
  scanEpoch?: number;
}) {
  const [page, setPage] = useState<McpPageData | null>(null);
  const [view, setView] = useState<McpSidebarView>("library");
  const [nameQuery, setNameQuery] = useState("");
  const nameFilterRef = useRef<HTMLInputElement | null>(null);
  const [statusFilter, setStatusFilter] = useState<McpStatusFilter>("all");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const scanRequestIdRef = useRef(0);
  const [selected, setSelected] = useState<SelectedMcp | null>(null);
  const [libraryRow, setLibraryRow] = useState<McpLibraryRow | null>(null);
  const [diff, setDiff] = useState<McpDiffSides | null>(null);
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [pendingTargetPick, setPendingTargetPick] = useState<PendingMcpTargetPick | null>(
    null,
  );
  const [pendingImportNames, setPendingImportNames] = useState<string[] | null>(null);
  const [pendingLibraryInstall, setPendingLibraryInstall] =
    useState<McpLibraryRow | null>(null);
  const [pendingLibraryExpected, setPendingLibraryExpected] =
    useState<McpLibraryRow | null>(null);
  const [pendingTransfer, setPendingTransfer] = useState<PendingMcpTransfer | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingMcpDelete | null>(null);
  const [pendingLibraryDelete, setPendingLibraryDelete] =
    useState<PendingLibraryMcpDelete | null>(null);
  const pendingOpenRef = useRef<{ clientId: string; name: string } | null>(null);
  const pageRef = useRef(page);
  pageRef.current = page;
  const nameQueryRef = useRef(nameQuery);
  nameQueryRef.current = nameQuery;
  const refreshRef = useRef<
    ((query: string) => Promise<McpPageData | undefined>) | null
  >(null);

  const refresh = useCallback(
    async (query: string) => {
      const requestId = ++scanRequestIdRef.current;
      const result = await invoke<McpPageData>("scan_mcp", { nameQuery: query });
      if (requestId !== scanRequestIdRef.current) {
        return result;
      }
      setPage(result);
      onError(null);
      return result;
    },
    [onError],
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

  async function registerOffer(offer: McpPresetOffer) {
    if (!beginBusy("登记中…")) {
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
      endBusy();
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

  const selectedClient =
    view === "library"
      ? null
      : (page?.clients.find((client) => client.id === view.clientId) ?? null);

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
    if (pending) {
      const current = pageRef.current;
      setSelected(
        current ? findEntry(current, pending.clientId, pending.name) : null,
      );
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
    if (!beginBusy(label)) {
      return;
    }
    try {
      await action();
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      endBusy();
    }
  }

  function openLibraryRow(row: McpLibraryRow) {
    setLibraryRow(row);
    setSelected({
      entry: {
        name: row.name,
        inLibrary: true,
        expectedAgents: row.expectedAgents,
        expectedMachines: row.expectedMachines,
        maskedDefinition: row.maskedDefinition,
      },
      source: row.summarySource,
    });
  }

  function openEntry(entry: McpEntry, source: string) {
    setLibraryRow(null);
    setSelected({
      entry,
      source,
      clientId: selectedClient?.id,
    });
  }

  const filteredVisibleNames = useMemo(() => {
    if (!selectedClient) {
      return new Set<string>();
    }
    const names = new Set<string>();
    for (const group of selectedClient.groups) {
      for (const server of group.servers) {
        if (statusFilter === "all" || group.source === statusFilter) {
          names.add(server.name);
        }
      }
    }
    return names;
  }, [selectedClient, statusFilter]);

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

  const checkedLocalOnly = checkedNames.filter(
    (name) => sourceOfChecked(name) === "localOnly",
  );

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
            remainingTargetIds:
              mode === "migrate"
                ? targets.slice(i + 1).map((t) => t.client.id)
                : [],
          });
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

  async function confirmImportBatch(clientIds: string[]) {
    if (
      !selectedClient ||
      !pendingImportNames ||
      pendingImportNames.length === 0 ||
      !beginBusy()
    ) {
      return;
    }
    if (clientIds.length === 0) {
      endBusy();
      onError("请至少勾选一个客户端");
      return;
    }
    try {
      await invoke("import_mcp_many", {
        clientId: selectedClient.id,
        serverNames: pendingImportNames,
        agentIds: clientIds,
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
      endBusy();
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

  function closeDrawer() {
    setSelected(null);
    setLibraryRow(null);
    setDiff(null);
  }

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
      pendingTransfer ||
      pendingDelete ||
      pendingLibraryDelete,
  );

  useEffect(() => {
    if (!drawerOpen || dialogOpen) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeDrawer();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawerOpen, dialogOpen]);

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

  return (
    <div className={drawerOpen ? "skills-page with-detail" : "skills-page"}>
      <McpSidebar
        page={page}
        view={view}
        libraryCount={page?.libraryServers.length ?? 0}
        libraryNotInstalled={
          (page?.libraryServers ?? []).filter(
            (row) => row.summarySource === "notInstalled",
          ).length
        }
        busy={busy}
        onSelectLibrary={() => setView("library")}
        onSelectClient={(client: McpClientScan) =>
          setView({ clientId: client.id })
        }
        onRegisterOffer={(offer) => void registerOffer(offer)}
      />
      {view === "library" ? (
        <McpListPane
          mode="library"
          rows={page?.libraryServers ?? []}
          clients={page?.clients ?? []}
          selectedName={selected?.entry.name ?? null}
          onOpen={openLibraryRow}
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
            setPendingLibraryInstall(row);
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
          onNameQuery={(q) => {
            setNameQuery(q);
            void refresh(q).catch((e) =>
              onError(e instanceof Error ? e.message : String(e)),
            );
          }}
          nameFilterRef={nameFilterRef}
          statusFilter={statusFilter}
          onStatusFilter={setStatusFilter}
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
          onOpenEntry={openEntry}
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
          nameQuery={nameQuery}
          onNameQuery={(q) => {
            setNameQuery(q);
            void refresh(q).catch((e) =>
              onError(e instanceof Error ? e.message : String(e)),
            );
          }}
          nameFilterRef={nameFilterRef}
          statusFilter={statusFilter}
          onStatusFilter={setStatusFilter}
        />
      )}

      {pendingImportNames ? (
        <McpImportBatchDialog
          serverNames={pendingImportNames}
          clients={page?.clients ?? []}
          defaultClientId={selectedClient?.id ?? null}
          busy={busy}
          onCancel={() => {
            if (!busy) {
              setPendingImportNames(null);
            }
          }}
          onConfirm={(ids) => void confirmImportBatch(ids)}
        />
      ) : null}

      {pendingLibraryInstall ? (
        <McpLibraryInstallDialog
          row={pendingLibraryInstall}
          clients={page?.clients ?? []}
          busy={busy}
          onCancel={() => {
            if (!busy) {
              setPendingLibraryInstall(null);
            }
          }}
          onConfirm={(clientIds) => {
            const serverName = pendingLibraryInstall.name;
            void runBusy(async () => {
              await invoke("install_mcp_many", {
                serverName,
                clientIds,
              });
              setPendingLibraryInstall(null);
              const next = await refresh(nameQuery);
              if (selected?.entry.name === serverName) {
                const row = next.libraryServers.find((r) => r.name === serverName);
                if (row) {
                  openLibraryRow(row);
                }
              }
            }, `正在安装「${serverName}」…`);
          }}
        />
      ) : null}

      {pendingLibraryExpected ? (
        <McpExpectedInstallDialog
          row={pendingLibraryExpected}
          clients={page?.clients ?? []}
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
          onConfirm={() => void confirmMcpTransferOverwrite()}
          onCancel={() => {
            if (!busy) {
              setPendingTransfer(null);
            }
          }}
        />
      ) : null}

      {drawerOpen && selected ? (
        <aside
          className="skills-detail-column"
          role="complementary"
          aria-label={selected.entry.name}
        >
          <div className="drawer-header">
            <div className="drawer-heading">
              <p className="drawer-crumb">
                {detailContextLabel}
                {detailStatusLabel ? ` · ${detailStatusLabel}` : ""}
                <span className="drawer-crumb-hint">Esc 关闭</span>
              </p>
              <h2 className="drawer-title">{selected.entry.name}</h2>
            </div>
            <button type="button" className="btn ghost compact" onClick={closeDrawer}>
              关闭
            </button>
          </div>
          <McpDetailPane
            viewMode={view === "library" ? "library" : "client"}
            selected={selected}
            libraryRow={libraryRow}
            selectedClient={selectedClient}
            busy={busy}
            diff={diff}
            onInstall={() =>
              void runBusy(async () => {
                if (!selectedClient || !selected) {
                  return;
                }
                await invoke("install_mcp", {
                  clientId: selectedClient.id,
                  serverName: selected.entry.name,
                });
                const next = await refresh(nameQuery);
                setSelected(findEntry(next, selectedClient.id, selected.entry.name));
              })
            }
            onOverwrite={() =>
              void runBusy(async () => {
                if (!selectedClient || !selected) {
                  return;
                }
                await invoke("overwrite_mcp_from_library", {
                  clientId: selectedClient.id,
                  serverName: selected.entry.name,
                });
                const next = await refresh(nameQuery);
                setSelected(findEntry(next, selectedClient.id, selected.entry.name));
              })
            }
            onAdopt={() =>
              void runBusy(async () => {
                if (!selectedClient || !selected) {
                  return;
                }
                await invoke("adopt_mcp_from_client", {
                  clientId: selectedClient.id,
                  serverName: selected.entry.name,
                });
                const next = await refresh(nameQuery);
                setSelected(findEntry(next, selectedClient.id, selected.entry.name));
              })
            }
          />
        </aside>
      ) : null}
    </div>
  );
}
