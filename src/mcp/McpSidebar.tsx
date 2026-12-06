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
  onSelectClient,
}: Props) {
  const librarySelected = view === "library";
  const clients = page?.clients ?? [];

  return (
    <aside className="skills-sidebar">
      <p className="side-section-label">空间</p>
      <nav className="side-nav" aria-label="MCP 空间">
        <button
          type="button"
          className={librarySelected ? "side-nav-item selected" : "side-nav-item"}
          onClick={onSelectLibrary}
        >
          <span className="side-nav-main">
            <span className="side-nav-title">全部库</span>
            <span className="side-nav-count">{libraryCount}</span>
          </span>
          {libraryNotInstalled > 0 ? (
            <span className="side-nav-meta">未装齐 {libraryNotInstalled}</span>
          ) : (
            <span className="side-nav-meta">库内正文</span>
          )}
        </button>

        <p className="side-section-label side-section-spaced">客户端</p>
        {clients.length === 0 ? (
          <p className="empty side-empty">还没有登记客户端。打开顶栏设置添加。</p>
        ) : (
          <ul className="agent-list">
            {clients.map((client) => {
              const active = view !== "library" && view.clientId === client.id;
              return (
                <li key={client.id} className="agent-item">
                  <button
                    type="button"
                    className={active ? "side-nav-item selected" : "side-nav-item"}
                    onClick={() => onSelectClient(client)}
                  >
                    <span className="side-nav-main">
                      <span className="side-nav-title">{client.displayName}</span>
                    </span>
                    <span className="side-nav-meta">
                      {client.writable ? "可管理" : "只读"}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </nav>
    </aside>
  );
}
