import type { McpClientScan, McpPage, McpSidebarView } from "./types";

type Props = {
  page: McpPage | null;
  view: McpSidebarView;
  onSelectLibrary: () => void;
  onSelectClientTab: () => void;
  onSelectClient: (client: McpClientScan) => void;
};

export default function McpSidebar({
  page,
  view,
  onSelectLibrary,
  onSelectClientTab,
  onSelectClient,
}: Props) {
  const librarySelected = view === "library";

  return (
    <aside className="skills-sidebar">
      <div className="side-tabs" role="tablist" aria-label="MCP 视图">
        <button
          type="button"
          role="tab"
          aria-selected={librarySelected}
          className={librarySelected ? "side-tab current" : "side-tab"}
          onClick={onSelectLibrary}
        >
          MCP 库
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={!librarySelected}
          className={!librarySelected ? "side-tab current" : "side-tab"}
          onClick={onSelectClientTab}
        >
          客户端
        </button>
      </div>

      {view === "library" ? (
        <p className="side-hint">可同步的 MCP 正文；期望安装到哪些客户端。</p>
      ) : (page?.clients.length ?? 0) === 0 ? (
        <p className="empty">还没有登记客户端。打开顶栏「设置」添加。</p>
      ) : (
        <ul className="agent-list">
          {page!.clients.map((client) => {
            const active = view.clientId === client.id;
            return (
              <li key={client.id} className="agent-item">
                <button
                  type="button"
                  className={active ? "agent-row selected" : "agent-row"}
                  onClick={() => onSelectClient(client)}
                >
                  <span className="agent-name">{client.displayName}</span>
                  <span className="agent-note">
                    {client.writable ? "可管理" : "只读"}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
}
