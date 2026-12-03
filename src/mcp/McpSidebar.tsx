import { useState } from "react";
import type { McpClientScan, McpPage, McpSidebarView } from "./types";

type Props = {
  page: McpPage | null;
  view: McpSidebarView;
  onSelectLibrary: () => void;
  onSelectClient: (client: McpClientScan) => void;
};

export default function McpSidebar({ page, view, onSelectLibrary, onSelectClient }: Props) {
  const [registerOpen, setRegisterOpen] = useState(false);
  const librarySelected = view === "library";

  return (
    <aside className="skills-sidebar">
      <nav className="skills-view-nav" aria-label="视图">
        <button
          type="button"
          className={librarySelected ? "view-row selected" : "view-row"}
          onClick={onSelectLibrary}
        >
          <span className="view-name">库</span>
          <span className="view-hint">MCP 正文与期望安装</span>
        </button>
      </nav>

      <h2 className="skills-heading">客户端</h2>
      {(page?.clients.length ?? 0) === 0 ? (
        <p className="empty">
          还没有登记客户端。打开顶栏「设置」，登记 Cursor / Claude / Qoder / Codex 或自定义路径。
        </p>
      ) : (
        <ul className="agent-list">
          {page!.clients.map((client) => {
            const active = view !== "library" && view.clientId === client.id;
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

      <div className="sidebar-footer">
        <button
          type="button"
          className="sidebar-fold-toggle"
          aria-expanded={registerOpen}
          onClick={() => setRegisterOpen((open) => !open)}
        >
          {registerOpen ? "▾" : "▸"} 登记客户端
        </button>
        {registerOpen ? (
          <p className="sidebar-fold-hint">
            Cursor / Claude / Qoder / Codex 预置与自定义路径、格式在顶栏「设置」里完成。
          </p>
        ) : null}
      </div>
    </aside>
  );
}
