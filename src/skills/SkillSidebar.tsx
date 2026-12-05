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
  onSelectAgentTab,
  onSelectAgent,
}: Props) {
  const librarySelected = view === "library";

  return (
    <aside className="skills-sidebar">
      <div className="side-tabs" role="tablist" aria-label="Skill 视图">
        <button
          type="button"
          role="tab"
          aria-selected={librarySelected}
          className={librarySelected ? "side-tab current" : "side-tab"}
          onClick={onSelectLibrary}
        >
          技能库
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={!librarySelected}
          className={!librarySelected ? "side-tab current" : "side-tab"}
          onClick={onSelectAgentTab}
        >
          Agent
        </button>
      </div>

      {view === "library" ? (
        <div className="side-library-summary">
          <p className="side-hint">
            库没有二级目录；skill 列表在右侧。这里切换视图，期望安装与安装操作在列表行上。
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
      ) : (page?.agents.length ?? 0) === 0 ? (
        <p className="empty">还没有登记 Agent。打开顶栏「设置」添加。</p>
      ) : (
        <ul className="agent-list">
          {page!.agents.map((agent) => {
            const active = view.agentId === agent.id;
            return (
              <li key={agent.id} className="agent-item">
                <button
                  type="button"
                  className={active ? "agent-row selected" : "agent-row"}
                  onClick={() => onSelectAgent(agent)}
                >
                  <span className="agent-name">{agent.displayName}</span>
                  {agent.alsoReadsNote ? (
                    <span className="agent-note">{agent.alsoReadsNote}</span>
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
                        >
                          {slot.path}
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
    </aside>
  );
}
