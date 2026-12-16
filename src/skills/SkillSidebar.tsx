import type { AgentScan, PresetOffer, SidebarView, SkillPage } from "./types";

type Props = {
  page: SkillPage | null;
  view: SidebarView;
  libraryCount: number;
  libraryNotInstalled: number;
  busy?: boolean;
  onSelectLibrary: () => void;
  onSelectAgent: (agent: AgentScan, slotPath?: string) => void;
  onRegisterOffer?: (offer: PresetOffer) => void;
};

export default function SkillSidebar({
  page,
  view,
  libraryCount,
  libraryNotInstalled,
  busy = false,
  onSelectLibrary,
  onSelectAgent,
  onRegisterOffer,
}: Props) {
  const librarySelected = view === "library";
  const agents = page?.agents ?? [];
  const registeredIds = new Set(agents.map((agent) => agent.id));
  const offers = (page?.presetOffers ?? []).filter((offer) => !registeredIds.has(offer.id));

  return (
    <aside className="skills-sidebar">
      <p className="side-section-label">空间</p>
      <nav className="side-nav" aria-label="Skill 空间">
        <button
          type="button"
          className={librarySelected ? "side-nav-item selected" : "side-nav-item"}
          onClick={onSelectLibrary}
        >
          <span className="side-nav-main">
            <span className="side-nav-title">技能库</span>
            <span className="side-nav-count">{libraryCount}</span>
          </span>
          {libraryNotInstalled > 0 ? (
            <span className="side-nav-meta">未装齐 {libraryNotInstalled}</span>
          ) : (
            <span className="side-nav-meta">库里的 skill</span>
          )}
        </button>

        <p className="side-section-label side-section-spaced">Agent</p>
        {page === null ? (
          <p className="empty side-empty">读取中…</p>
        ) : agents.length === 0 ? (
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
                  {agent.slots.length > 1 ? (
                    <ul className="slot-list">
                      {agent.slots.map((slot) => (
                        <li key={slot.path}>
                          <button
                            type="button"
                            className={
                              active && view.slotPath === slot.path
                                ? "slot-row selected"
                                : "slot-row"
                            }
                            onClick={() => onSelectAgent(agent, slot.path)}
                            title={slot.path}
                          >
                            <span className="side-nav-main">
                              <span>
                                {shortPath(slot.path)}
                                {slot.writable ? "" : " · 只读"}
                              </span>
                              <span className="side-nav-count">
                                {slotSkillCount(slot)}
                              </span>
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </nav>
    </aside>
  );
}

function skillOfferMeta(offer: PresetOffer): string {
  if (offer.id === "codex") {
    return offer.slotExists ? "只读旧目录" : "技能在通用 Agent";
  }
  return offer.slotExists ? "目录已在" : "将创建目录";
}

function shortPath(path: string): string {
  const parts = path.replace(/\\/g, "/").split("/").filter(Boolean);
  if (parts.length <= 2) {
    return path;
  }
  return `…/${parts.slice(-2).join("/")}`;
}

function slotSkillCount(slot: { groups: { skills: { name: string }[] }[] }): number {
  let total = 0;
  for (const group of slot.groups) {
    total += group.skills.length;
  }
  return total;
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
