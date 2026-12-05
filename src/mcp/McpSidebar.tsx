import type { McpClientScan, McpPage, McpSidebarView } from "./types";

type Props = {
  page: McpPage | null;
  view: McpSidebarView;
  libraryCount: number;
  libraryNotInstalled: number;
  onSelectLibrary: () => void;
  onSelectClientTab: () => void;
  onSelectClient: (client: McpClientScan) => void;
};

export default function McpSidebar({
  page,
  view,
  libraryCount,
  libraryNotInstalled,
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
        <div className="side-library-summary">
          <p className="side-hint">
            库没有二级目录；server 列表在右侧。这里切换视图，期望安装与安装操作在列表行上。
          </p>
          <dl className="side-stat-list">
            <div className="side-stat">
              <dt>库内</dt>
              <dd>{libraryCount}</dd>
            </div>
            <div className="side-stat">
              <dt>未装齐</dt>
              <dd>{libraryNotInstalled}</dd>
            </div>
          </dl>
        </div>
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
