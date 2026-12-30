import type { ReactNode } from "react";
import type { AgentScan, PresetOffer, SidebarView, SkillPage } from "./types";

type Props = {
  page: SkillPage | null;
  view: SidebarView;
  libraryCount: number;
  libraryNotInstalled: number;
  loading?: boolean;
  busy?: boolean;
  onSelectLibrary: () => void;
  onSelectAgent: (agent: AgentScan, slotPath?: string) => void;
  onRegisterOffer?: (offer: PresetOffer) => void;
  onAddAgent?: () => void;
  footer?: ReactNode;
};

export default function SkillSidebar({
  page,
  view,
  libraryCount,
  libraryNotInstalled,
  loading = false,
  busy = false,
  onSelectLibrary,
  onSelectAgent,
  onRegisterOffer,
  onAddAgent,
  footer,
}: Props) {
  const librarySelected = view === "library";
  const agents = page?.agents ?? [];
  const registeredIds = new Set(agents.map((agent) => agent.id));
  const ownedPaths = new Set(
    agents.flatMap((agent) =>
      agent.slots.map((slot) =>
        slot.path.replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase(),
      ),
    ),
  );
  const offers = (page?.presetOffers ?? []).filter((offer) => {
    if (registeredIds.has(offer.id)) {
      return false;
    }
    const path = offer.slotPath
      .replace(/\//g, "\\")
      .replace(/\\+$/, "")
      .toLowerCase();
    return !ownedPaths.has(path);
  });

  return (
    <aside className="skills-sidebar">
      <div className="skills-sidebar-body">
      <p className="side-section-label">空间</p>
      <nav className="side-nav" aria-label="Skill 空间">
        <button
          type="button"
          className={librarySelected ? "side-nav-item selected" : "side-nav-item"}
          onClick={onSelectLibrary}
        >
          <span className="side-nav-main">
            <span className="side-nav-title">技能库</span>
            <span className="side-nav-count">{loading ? "…" : libraryCount}</span>
          </span>
          {loading ? (
            <span className="side-nav-meta">读取中…</span>
          ) : libraryNotInstalled > 0 ? (
            <span className="side-nav-meta">未装齐 {libraryNotInstalled}</span>
          ) : (
            <span className="side-nav-meta">库里的 skill</span>
          )}
        </button>

        <p className="side-section-label side-section-spaced">Agent</p>
        {page === null ? (
          <p className="empty side-empty">读取中…</p>
        ) : (
          <>
          {agents.length === 0 ? (
          <ul className="side-offer-list">
            {offers.map((offer) => (
              <li key={offer.id}>
                <button
                  type="button"
                  className="side-offer"
                  title={offer.slotPath}
                  disabled={busy || !onRegisterOffer}
                  onClick={() => onRegisterOffer?.(offer)}
                >
                  <span className="side-nav-title">登记 {offer.displayName}</span>
                  <span className="side-nav-meta">{skillOfferMeta(offer)}</span>
                </button>
              </li>
            ))}
          </ul>
          ) : (
          <ul className="agent-list">
            {agents.map((agent) => {
              const active = view !== "library" && view.agentId === agent.id;
              return (
                <li key={agent.id} className="agent-item">
                  <button
                    type="button"
                    className={active ? "side-nav-item selected" : "side-nav-item"}
                    onClick={() => onSelectAgent(agent)}
                  >
                    <span className="side-nav-main">
                      <span className="side-nav-title">{agent.displayName}</span>
                      <span className="side-nav-count">{agentSkillCount(agent)}</span>
                    </span>
                    {agent.alsoReadsNote ? (
                      <span className="side-nav-meta">{agent.alsoReadsNote}</span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
          )}
          {agents.length > 0 && offers.length > 0 ? (
            <ul className="side-offer-list">
              {offers.map((offer) => (
                <li key={offer.id}>
                  <button
                    type="button"
                    className="side-offer"
                    title={offer.slotPath}
                    disabled={busy || !onRegisterOffer}
                    onClick={() => onRegisterOffer?.(offer)}
                  >
                    <span className="side-nav-title">登记 {offer.displayName}</span>
                    <span className="side-nav-meta">{skillOfferMeta(offer)}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {onAddAgent ? (
            <button
              type="button"
              className="btn secondary compact side-add"
              disabled={busy}
              onClick={onAddAgent}
            >
              添加 Agent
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

function skillOfferMeta(offer: PresetOffer): string {
  if (offer.id === "codex") {
    return offer.slotExists ? "只读旧目录" : "技能在通用 Agent";
  }
  return offer.slotExists ? "目录已在" : "将创建目录";
}

function agentSkillCount(agent: {
  slots: { groups: { skills: { name: string }[] }[] }[];
}): number {
  const names = new Set<string>();
  for (const slot of agent.slots) {
    for (const group of slot.groups) {
      for (const skill of group.skills) {
        names.add(skill.name);
      }
    }
  }
  return names.size;
}
