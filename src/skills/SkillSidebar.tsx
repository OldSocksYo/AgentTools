import { useState } from "react";
import type { AgentScan, SidebarView, SkillPage } from "./types";

type Props = {
  page: SkillPage | null;
  view: SidebarView;
  onSelectLibrary: () => void;
  onSelectAgent: (agent: AgentScan, slotPath?: string) => void;
};

export default function SkillSidebar({ page, view, onSelectLibrary, onSelectAgent }: Props) {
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
          <span className="view-hint">正文与期望安装</span>
        </button>
      </nav>

      <h2 className="skills-heading">Agent</h2>
      {(page?.agents.length ?? 0) === 0 ? (
        <p className="empty">
          还没有登记 Agent。打开顶栏「设置」，登记预置槽位或自定义路径。
        </p>
      ) : (
        <ul className="agent-list">
          {page!.agents.map((agent) => {
              const agentView = view === "library" ? null : view;
              const active = agentView?.agentId === agent.id;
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
                              active && agentView?.slotPath === slot.path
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

      <div className="sidebar-footer">
        <button
          type="button"
          className="sidebar-fold-toggle"
          aria-expanded={registerOpen}
          onClick={() => setRegisterOpen((open) => !open)}
        >
          {registerOpen ? "▾" : "▸"} 登记 Agent
        </button>
        {registerOpen ? (
          <p className="sidebar-fold-hint">
            预置建议与自定义登记在顶栏「设置」里完成，避免占日常第一屏。
          </p>
        ) : null}
      </div>
    </aside>
  );
}
