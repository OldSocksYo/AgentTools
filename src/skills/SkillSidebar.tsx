import type { AgentScan, SidebarView, SkillPage } from "./types";

type Props = {
  page: SkillPage | null;
  view: SidebarView;
  libraryCount: number;
  libraryNotInstalled: number;
  onSelectLibrary: () => void;
  onSelectAgentTab: () => void;
  onSelectAgent: (agent: AgentScan, slotPath?: string) => void;
};

export default function SkillSidebar({
  page,
  view,
  libraryCount,
  libraryNotInstalled,
  onSelectLibrary,
  onSelectAgent,
}: Props) {
  const librarySelected = view === "library";
  const agents = page?.agents ?? [];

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
            <span className="side-nav-title">全部库</span>
            <span className="side-nav-count">{libraryCount}</span>
          </span>
          {libraryNotInstalled > 0 ? (
            <span className="side-nav-meta">未装齐 {libraryNotInstalled}</span>
          ) : (
            <span className="side-nav-meta">库内正文</span>
          )}
        </button>

        <p className="side-section-label side-section-spaced">Agent</p>
        {agents.length === 0 ? (
          <p className="empty side-empty">还没有登记 Agent。打开顶栏设置添加。</p>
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
                              active && view !== "library" && view.slotPath === slot.path
                                ? "slot-row selected"
                                : "slot-row"
                            }
                            onClick={() => onSelectAgent(agent, slot.path)}
                            title={slot.path}
                          >
                            {shortPath(slot.path)}
                            {slot.writable ? "" : " · 只读"}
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

function shortPath(path: string): string {
  const parts = path.replace(/\\/g, "/").split("/").filter(Boolean);
  if (parts.length <= 2) {
    return path;
  }
  return `…/${parts.slice(-2).join("/")}`;
}
