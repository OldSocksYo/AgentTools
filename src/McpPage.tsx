import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import McpDetailPane from "./mcp/McpDetailPane";
import McpImportBatchDialog from "./mcp/McpImportBatchDialog";
import McpListPane from "./mcp/McpListPane";
import McpSidebar from "./mcp/McpSidebar";
import McpTransferTargetDialog from "./mcp/McpTransferTargetDialog";
import type {
  CopyMcpResult,
  DeleteMcpPreview,
  McpClientScan,
  McpDiffSides,
  McpEntry,
  McpLibraryRow,
  McpPage as McpPageData,
  McpSidebarView,
  McpStatusFilter,
  OtherMcpTarget,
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
}: {
  onError: (message: string | null) => void;
}) {
  const [page, setPage] = useState<McpPageData | null>(null);
  const [view, setView] = useState<McpSidebarView>("library");
  const [nameQuery, setNameQuery] = useState("");
  const nameFilterRef = useRef<HTMLInputElement | null>(null);
  const [statusFilter, setStatusFilter] = useState<McpStatusFilter>("all");
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<SelectedMcp | null>(null);
  const [libraryRow, setLibraryRow] = useState<McpLibraryRow | null>(null);
  const [importAgents, setImportAgents] = useState<Record<string, boolean>>({});
  const [expectedAgents, setExpectedAgents] = useState<Record<string, boolean>>({});
  const [expectedMachinesText, setExpectedMachinesText] = useState("");
  const [diff, setDiff] = useState<McpDiffSides | null>(null);
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [pendingTargetPick, setPendingTargetPick] = useState<PendingMcpTargetPick | null>(
    null,
  );
  const [pendingImportNames, setPendingImportNames] = useState<string[] | null>(null);
  const [pendingTransfer, setPendingTransfer] = useState<PendingMcpTransfer | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingMcpDelete | null>(null);
  const pendingOpenRef = useRef<{ clientId: string; name: string } | null>(null);
  const pageRef = useRef(page);
  pageRef.current = page;

  const refresh = useCallback(
    async (query: string) => {
      const result = await invoke<McpPageData>("scan_mcp", { nameQuery: query });
      setPage(result);
      onError(null);
      return result;
    },
    [onError],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const result = await invoke<McpPageData>("scan_mcp", { nameQuery: "" });
        if (!cancelled) {
          setPage(result);
          onError(null);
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
  }, [onError]);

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
    setImportAgents(
      Object.fromEntries(
        (page?.clients ?? []).map((c) => [
          c.id,
          selected.clientId ? c.id === selected.clientId : false,
        ]),
      ),
    );
    setExpectedAgents(
      Object.fromEntries(
        (page?.clients ?? []).map((c) => [
          c.id,
          selected.entry.expectedAgents.includes(c.id),
        ]),
      ),
    );
    setExpectedMachinesText(selected.entry.expectedMachines.join(", "));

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

  async function runBusy(action: () => Promise<void>) {
    if (busy) {
      return;
    }
    setBusy(true);
    try {
      await action();
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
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

  const checkedNames = Object.entries(checked)
    .filter(([, on]) => on)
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
  }

  function openImportNames(serverNames: string[]) {
    if (serverNames.length === 0) {
      onError("请勾选「只在本机」的 MCP 再收入库");
      return;
    }
    setPendingDelete(null);
    setPendingTransfer(null);
    setPendingTargetPick(null);
    setPendingImportNames(serverNames);
  }

  function openImportBatch() {
    openImportNames(checkedLocalOnly);
  }

  async function runTransferToTargets(
    mode: "copy" | "migrate",
    serverNames: string[],
    targetClientIds: string[],
  ) {
    if (!selectedClient || busy || serverNames.length === 0 || targetClientIds.length === 0) {
      return;
    }
    const targets = otherTargets.filter((t) => targetClientIds.includes(t.client.id));
    if (targets.length === 0) {
      onError("请先选择目标客户端");
      return;
    }
    setPendingTargetPick(null);
    await runBusy(async () => {
      const command = mode === "copy" ? "copy_mcp" : "migrate_mcp";
      for (const target of targets) {
        const result = await invoke<CopyMcpResult>(command, {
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
          });
          return;
        }
      }
      setChecked({});
      await refresh(nameQuery);
    });
  }

  async function confirmImportBatch(clientIds: string[]) {
    if (!selectedClient || busy || !pendingImportNames || pendingImportNames.length === 0) {
      return;
    }
    if (clientIds.length === 0) {
      onError("请至少勾选一个客户端");
      return;
    }
    setBusy(true);
    try {
      for (const serverName of pendingImportNames) {
        await invoke("import_mcp", {
          clientId: selectedClient.id,
          serverName,
          agentIds: clientIds,
        });
      }
      setPendingImportNames(null);
      setChecked({});
      setSelected(null);
      setLibraryRow(null);
      await refresh(nameQuery);
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function beginDelete(serverNames: string[]) {
    if (!selectedClient || busy || serverNames.length === 0) {
      return;
    }
    await runBusy(async () => {
      const preview = await invoke<DeleteMcpPreview>("preview_delete_mcp", {
        clientId: selectedClient.id,
        serverNames,
      });
      setPendingDelete({
        serverNames,
        preview,
        alsoDeleteLibrary: false,
      });
      setPendingTransfer(null);
      setPendingTargetPick(null);
      setPendingImportNames(null);
    });
  }

  function selectClientTab() {
    if (view !== "library") {
      return;
    }
    const first = page?.clients[0];
    if (first) {
      setView({ clientId: first.id });
      return;
    }
    setView({ clientId: "" });
  }

  function closeDrawer() {
    if (pendingDelete || pendingTransfer) {
      return;
    }
    setSelected(null);
    setLibraryRow(null);
    setDiff(null);
  }

  const drawerOpen =
    selected !== null || pendingDelete !== null || pendingTransfer !== null;

  return (
    <div className="skills-page">
      <McpSidebar
        page={page}
        view={view}
        onSelectLibrary={() => setView("library")}
        onSelectClientTab={selectClientTab}
        onSelectClient={(client: McpClientScan) =>
          setView({ clientId: client.id })
        }
      />
      {view === "library" ? (
        <McpListPane
          mode="library"
          rows={page?.libraryServers ?? []}
          clients={page?.clients ?? []}
          selectedName={selected?.entry.name ?? null}
          onOpen={openLibraryRow}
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
          onImport={openImportBatch}
          onImportNames={openImportNames}
          onCopyNames={(names) => openTransferPick("copy", names)}
          onMigrateNames={(names) => openTransferPick("migrate", names)}
          onDeleteNames={(names) => void beginDelete(names)}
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
          onCancel={() => setPendingImportNames(null)}
          onConfirm={(ids) => void confirmImportBatch(ids)}
        />
      ) : null}

      {pendingTargetPick ? (
        <McpTransferTargetDialog
          mode={pendingTargetPick.mode}
          serverNames={pendingTargetPick.serverNames}
          targets={otherTargets}
          busy={busy}
          onCancel={() => setPendingTargetPick(null)}
          onConfirm={(ids) =>
            void runTransferToTargets(
              pendingTargetPick.mode,
              pendingTargetPick.serverNames,
              ids,
            )
          }
        />
      ) : null}

      {drawerOpen ? (
        <div className="drawer-backdrop" role="presentation" onClick={closeDrawer}>
          <aside
            className="skills-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="MCP 详情"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="drawer-header">
              <h2 className="drawer-title">详情</h2>
              <button type="button" className="btn ghost compact" onClick={closeDrawer}>
                关闭
              </button>
            </div>
            <McpDetailPane
        viewMode={view === "library" ? "library" : "client"}
        clients={page?.clients ?? []}
        selected={selected}
        libraryRow={libraryRow}
        selectedClient={selectedClient}
        busy={busy}
        importAgents={importAgents}
        onImportAgents={setImportAgents}
        expectedAgents={expectedAgents}
        onExpectedAgents={setExpectedAgents}
        expectedMachinesText={expectedMachinesText}
        onExpectedMachinesText={setExpectedMachinesText}
        diff={diff}
        onImport={() =>
          void runBusy(async () => {
            if (!selected?.clientId) {
              return;
            }
            const agentIds = Object.entries(importAgents)
              .filter(([, on]) => on)
              .map(([id]) => id);
            await invoke("import_mcp", {
              clientId: selected.clientId,
              serverName: selected.entry.name,
              agentIds,
            });
            const next = await refresh(nameQuery);
            setSelected(findEntry(next, selected.clientId, selected.entry.name));
          })
        }
        onSaveExpected={() =>
          void runBusy(async () => {
            if (!selected) {
              return;
            }
            const agentIds = Object.entries(expectedAgents)
              .filter(([, on]) => on)
              .map(([id]) => id);
            const machines = expectedMachinesText
              .split(/[,，]/)
              .map((s) => s.trim())
              .filter(Boolean);
            await invoke("set_mcp_expected_install", {
              serverName: selected.entry.name,
              agentIds,
              machines,
            });
            const next = await refresh(nameQuery);
            if (selected.clientId) {
              setSelected(findEntry(next, selected.clientId, selected.entry.name));
            } else {
              const row = next.libraryServers.find((r) => r.name === selected.entry.name);
              if (row) {
                openLibraryRow(row);
              }
            }
          })
        }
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
        onLibraryInstall={(clientId) =>
          void runBusy(async () => {
            if (!selected) {
              return;
            }
            await invoke("install_mcp", {
              clientId,
              serverName: selected.entry.name,
            });
            const next = await refresh(nameQuery);
            const row = next.libraryServers.find((r) => r.name === selected.entry.name);
            if (row) {
              openLibraryRow(row);
            }
          })
        }
        onLibraryInspect={(clientId) => {
          if (!selected) {
            return;
          }
          pendingOpenRef.current = {
            clientId,
            name: selected.entry.name,
          };
          setView({ clientId });
        }}
        pendingDelete={pendingDelete}
        onConfirmDelete={() =>
          void runBusy(async () => {
            if (!selectedClient || !pendingDelete) {
              return;
            }
            await invoke("delete_mcp_from_client", {
              clientId: selectedClient.id,
              serverNames: pendingDelete.serverNames,
              alsoDeleteLibrary: pendingDelete.alsoDeleteLibrary,
            });
            setPendingDelete(null);
            setChecked({});
            setSelected(null);
            await refresh(nameQuery);
          })
        }
        onCancelDelete={() => setPendingDelete(null)}
        onToggleAlsoDeleteLibrary={(checked) =>
          setPendingDelete((prev) =>
            prev ? { ...prev, alsoDeleteLibrary: checked } : prev,
          )
        }
        pendingTransfer={pendingTransfer}
        onConfirmTransferOverwrite={() =>
          void runBusy(async () => {
            if (!selectedClient || !pendingTransfer) {
              return;
            }
            if (pendingTransfer.mode === "copy") {
              await invoke("copy_mcp_overwrite", {
                sourceClientId: selectedClient.id,
                serverNames: pendingTransfer.needsConfirm,
                targetClientId: pendingTransfer.targetClientId,
              });
            } else {
              await invoke("copy_mcp_overwrite", {
                sourceClientId: selectedClient.id,
                serverNames: pendingTransfer.needsConfirm,
                targetClientId: pendingTransfer.targetClientId,
              });
              await invoke("delete_mcp_from_client", {
                clientId: selectedClient.id,
                serverNames: pendingTransfer.needsConfirm,
                alsoDeleteLibrary: false,
              });
            }
            setPendingTransfer(null);
            setChecked({});
            await refresh(nameQuery);
          })
        }
        onCancelTransfer={() => setPendingTransfer(null)}
      />
          </aside>
        </div>
      ) : null}
    </div>
  );
}
