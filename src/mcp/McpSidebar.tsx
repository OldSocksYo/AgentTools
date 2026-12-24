import type { ReactNode } from "react";
import type { McpClientScan, McpPage, McpPresetOffer, McpSidebarView } from "./types";

type Props = {
  page: McpPage | null;
  view: McpSidebarView;
  libraryCount: number;
  libraryNotInstalled: number;
  loading?: boolean;
  busy?: boolean;
  onSelectLibrary: () => void;
  onSelectClient: (client: McpClientScan) => void;
  onRegisterOffer?: (offer: McpPresetOffer) => void;
  onAddClient?: () => void;
  footer?: ReactNode;
};

export default function McpSidebar({
  page,
  view,
  libraryCount,
  libraryNotInstalled,
  loading = false,
  busy = false,
  onSelectLibrary,
  onSelectClient,
  onRegisterOffer,
  onAddClient,
  footer,
}: Props) {
  const librarySelected = view === "library";
  const clients = page?.clients ?? [];
  const registeredIds = new Set(clients.map((client) => client.id));
  const offers = (page?.presetOffers ?? []).filter((offer) => !registeredIds.has(offer.id));

  return (
    <aside className="skills-sidebar">
      <div className="skills-sidebar-body">
      <p className="side-section-label">空间</p>
      <nav className="side-nav" aria-label="MCP 空间">
        <button
          type="button"
          className={librarySelected ? "side-nav-item selected" : "side-nav-item"}
          onClick={onSelectLibrary}
        >
          <span className="side-nav-main">
            <span className="side-nav-title">MCP 库</span>
            <span className="side-nav-count">{loading ? "…" : libraryCount}</span>
          </span>
          {loading ? (
            <span className="side-nav-meta">读取中…</span>
          ) : libraryNotInstalled > 0 ? (
            <span className="side-nav-meta">未装齐 {libraryNotInstalled}</span>
          ) : (
            <span className="side-nav-meta">库里的 MCP</span>
          )}
        </button>

        <p className="side-section-label side-section-spaced">客户端</p>
        {page === null ? (
          <p className="empty side-empty">读取中…</p>
        ) : (
          <>
          {clients.length === 0 ? (
          <ul className="side-offer-list">
            {offers.map((offer) => (
              <li key={offer.id}>
                <button
                  type="button"
                  className="side-offer"
                  title={offer.configPath}
                  disabled={busy || !onRegisterOffer}
                  onClick={() => onRegisterOffer?.(offer)}
                >
                  <span className="side-nav-title">登记 {offer.displayName}</span>
                  <span className="side-nav-meta">
                    {offer.configExists ? "配置已在" : "将创建配置"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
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
                      <span className="side-nav-count">{clientServerCount(client)}</span>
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
          {clients.length > 0 && offers.length > 0 ? (
            <ul className="side-offer-list">
              {offers.map((offer) => (
                <li key={offer.id}>
                  <button
                    type="button"
                    className="side-offer"
                    title={offer.configPath}
                    disabled={busy || !onRegisterOffer}
                    onClick={() => onRegisterOffer?.(offer)}
                  >
                    <span className="side-nav-title">登记 {offer.displayName}</span>
                    <span className="side-nav-meta">
                      {offer.configExists ? "配置已在" : "将创建配置"}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {onAddClient ? (
            <button
              type="button"
              className="btn secondary compact side-add"
              disabled={busy}
              onClick={onAddClient}
            >
              添加客户端
            </button>
          ) : null}
          </>
        )}
      </nav>
      </div>
      {footer}
    </aside>
  );
}

function clientServerCount(client: McpClientScan): number {
  let total = 0;
  for (const group of client.groups) {
    total += group.servers.length;
  }
  return total;
}
