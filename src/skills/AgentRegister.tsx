import { FormEvent, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { pickDirectory } from "../pickPath";
import useEscape from "../ui/useEscape";
import {
  emptyCustom,
  type AgentScan,
  type CustomForm,
  type PresetOffer,
  type SkillPage,
} from "./types";

type MatchView = {
  template: string;
  matches: string[];
  error: string | null;
};

function normPath(path: string): string {
  return path.replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();
}

function slotsBesideTemplates(agent: AgentScan) {
  const covered = new Set<string>();
  for (const row of agent.dirTemplates ?? []) {
    for (const path of row.matches) {
      covered.add(normPath(path));
    }
  }
  return agent.slots.filter((slot) => !covered.has(normPath(slot.path)));
}

type Props = {
  page: SkillPage | null;
  onRegistered: (result: SkillPage) => void;
  onError: (message: string | null) => void;
};

const ADD_TAB = "__add__";

export default function AgentRegister({ page, onRegistered, onError }: Props) {
  const [custom, setCustom] = useState<CustomForm>(emptyCustom);
  const [drafts, setDrafts] = useState<Record<string, { path: string; writable: boolean }>>(
    {},
  );
  const [busy, setBusy] = useState(false);
  const [matchView, setMatchView] = useState<MatchView | null>(null);
  const [agentTab, setAgentTab] = useState<string | null>(null);
  const busyRef = useRef(false);
  useEscape(matchView !== null, () => setMatchView(null));

  const agents = page?.agents ?? [];
  const registeredIds = new Set(agents.map((agent) => agent.id));
  const ownedPaths = new Set(
    agents.flatMap((agent) => agent.slots.map((slot) => normPath(slot.path))),
  );
  const offers = (page?.presetOffers ?? []).filter(
    (offer) =>
      !registeredIds.has(offer.id) && !ownedPaths.has(normPath(offer.slotPath)),
  );

  const resolvedTab = agentTab ?? agents[0]?.id ?? ADD_TAB;

  useEffect(() => {
    if (agentTab === null || agentTab === ADD_TAB) {
      return;
    }
    if (agents.some((agent) => agent.id === agentTab)) {
      return;
    }
    setAgentTab(agents[0]?.id ?? ADD_TAB);
  }, [agents, agentTab]);

  const activeAgent =
    resolvedTab === ADD_TAB
      ? null
      : agents.find((agent) => agent.id === resolvedTab) ?? null;

  async function withBusy(action: () => Promise<void>) {
    if (busyRef.current) {
      return;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      await action();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function register(registration: {
    id: string;
    displayName: string;
    slotPath: string;
    writable: boolean;
    alsoReads?: string[];
  }): Promise<boolean> {
    let ok = false;
    await withBusy(async () => {
      try {
        await invoke("register_agent", { registration });
        const result = await invoke<SkillPage>("scan_skills", { nameQuery: "" });
        onRegistered(result);
        onError(null);
        ok = true;
      } catch (e) {
        onError(e instanceof Error ? e.message : String(e));
      }
    });
    return ok;
  }

  async function saveAlsoReads(agentId: string, alsoReads: string[]) {
    await withBusy(async () => {
      try {
        await invoke("set_agent_also_reads", { agentId, alsoReads });
        const result = await invoke<SkillPage>("scan_skills", { nameQuery: "" });
        onRegistered(result);
        onError(null);
      } catch (e) {
        onError(e instanceof Error ? e.message : String(e));
      }
    });
  }

  async function unregister(agentId: string) {
    const ok = window.confirm(
      "只停止管理，不删磁盘上的 skill / 配置。确定注销这个 Agent？",
    );
    if (!ok) {
      return;
    }
    await withBusy(async () => {
      try {
        await invoke("unregister_agent", { agentId });
        const result = await invoke<SkillPage>("scan_skills", { nameQuery: "" });
        onRegistered(result);
        onError(null);
      } catch (e) {
        onError(e instanceof Error ? e.message : String(e));
      }
    });
  }

  function draftFor(agentId: string) {
    return drafts[agentId] ?? { path: "", writable: true };
  }

  async function removeSlot(agentId: string, slotPath: string) {
    const ok = window.confirm(
      "只停止管理，不删磁盘上的 skill / 配置。确定移除这个目录？",
    );
    if (!ok) {
      return;
    }
    await withBusy(async () => {
      try {
        await invoke("remove_agent_slot", { agentId, slotPath });
        const result = await invoke<SkillPage>("scan_skills", { nameQuery: "" });
        onRegistered(result);
        onError(null);
      } catch (e) {
        onError(e instanceof Error ? e.message : String(e));
      }
    });
  }

  async function removeTemplate(agentId: string, template: string) {
    await withBusy(async () => {
      try {
        await invoke("remove_agent_dir_template", { agentId, template });
        const result = await invoke<SkillPage>("scan_skills", { nameQuery: "" });
        onRegistered(result);
        onError(null);
      } catch (e) {
        onError(e instanceof Error ? e.message : String(e));
      }
    });
  }

  async function addSlot(agentId: string, displayName: string) {
    const draft = draftFor(agentId);
    const slotPath = draft.path.trim();
    if (!slotPath) {
      onError("请填写目录");
      return;
    }
    const ok = await register({
      id: agentId,
      displayName,
      slotPath,
      writable: draft.writable,
    });
    if (ok) {
      setDrafts((prev) => ({
        ...prev,
        [agentId]: { path: "", writable: draft.writable },
      }));
    }
  }

  async function registerOffer(offer: PresetOffer) {
    const ok = await register({
      id: offer.id,
      displayName: offer.displayName,
      slotPath: offer.slotPath,
      writable: offer.writable,
    });
    if (ok) {
      setAgentTab(offer.id);
    }
  }

  async function registerCustom(event: FormEvent) {
    event.preventDefault();
    const displayName = custom.displayName.trim();
    const slotPath = custom.slotPath.trim();
    if (!displayName || !slotPath) {
      onError("请填写显示名和目录");
      return;
    }
    const id = `custom-${Date.now().toString(36)}`;
    const ok = await register({
      id,
      displayName,
      slotPath,
      writable: custom.writable,
      alsoReads: custom.alsoReads,
    });
    if (ok) {
      setCustom(emptyCustom());
      setAgentTab(id);
    }
  }

  function alsoReadsEditor(agent: AgentScan) {
    const peers = agents.filter((peer) => peer.id !== agent.id);
    if (peers.length === 0) {
      return null;
    }
    const selected = new Set(agent.alsoReadsAgentIds ?? []);
    return (
      <fieldset className="manage-mode also-reads-field">
        <legend>也会读取</legend>
        {peers.map((peer) => {
          const checked = selected.has(peer.id);
          return (
            <label key={peer.id}>
              <input
                type="checkbox"
                checked={checked}
                disabled={busy}
                onChange={() => {
                  const next = peers
                    .map((p) => p.id)
                    .filter((id) =>
                      id === peer.id ? !checked : selected.has(id),
                    );
                  void saveAlsoReads(agent.id, next);
                }}
              />
              {peer.displayName}
            </label>
          );
        })}
      </fieldset>
    );
  }

  return (
    <div className="agent-register">
      <div className="agent-settings-tabs" role="tablist" aria-label="Agent 配置">
        {agents.map((agent) => (
          <button
            key={agent.id}
            type="button"
            role="tab"
            aria-selected={resolvedTab === agent.id}
            className={
              resolvedTab === agent.id ? "agent-settings-tab current" : "agent-settings-tab"
            }
            onClick={() => setAgentTab(agent.id)}
          >
            {agent.displayName}
          </button>
        ))}
        <button
          type="button"
          role="tab"
          aria-selected={resolvedTab === ADD_TAB}
          className={
            resolvedTab === ADD_TAB ? "agent-settings-tab current" : "agent-settings-tab"
          }
          onClick={() => setAgentTab(ADD_TAB)}
        >
          添加
        </button>
      </div>

      {activeAgent ? (
        <div className="registered-agent-panel" role="tabpanel">
          <div className="registered-agent-row">
            <span className="registered-agent-name">{activeAgent.displayName}</span>
            <button
              type="button"
              className="btn ghost compact"
              disabled={busy}
              onClick={() => void unregister(activeAgent.id)}
            >
              注销
            </button>
          </div>
          {(activeAgent.dirTemplates ?? []).map((row) => (
            <div key={row.template} className="registered-agent-row">
              <button
                type="button"
                className="template-row-btn"
                onClick={() =>
                  setMatchView({
                    template: row.template,
                    matches: row.matches,
                    error: row.error,
                  })
                }
              >
                <span className="registered-agent-path" title={row.template}>
                  {row.template}
                </span>
                <span className="match-badge">
                  {row.error ? "模板有误" : `命中 ${row.matches.length}`}
                </span>
              </button>
              <button
                type="button"
                className="btn ghost compact"
                disabled={busy}
                onClick={() => void removeTemplate(activeAgent.id, row.template)}
              >
                移除
              </button>
            </div>
          ))}
          {slotsBesideTemplates(activeAgent).length === 0 &&
          (activeAgent.dirTemplates ?? []).length === 0 ? (
            <span className="registered-agent-path">还没设技能目录</span>
          ) : (
            slotsBesideTemplates(activeAgent).map((slot) => (
              <div key={slot.path} className="registered-agent-row">
                <span className="registered-agent-path" title={slot.path}>
                  {slot.path}
                  {slot.writable ? "" : " · 只读"}
                </span>
                <button
                  type="button"
                  className="btn ghost compact"
                  disabled={busy}
                  onClick={() => void removeSlot(activeAgent.id, slot.path)}
                >
                  移除
                </button>
              </div>
            ))
          )}
          <div className="path-field">
            <input
              value={draftFor(activeAgent.id).path}
              placeholder="完整路径，或 {home}\…\u*\skills"
              onChange={(event) =>
                setDrafts((prev) => ({
                  ...prev,
                  [activeAgent.id]: {
                    path: event.target.value,
                    writable: draftFor(activeAgent.id).writable,
                  },
                }))
              }
            />
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() =>
                void pickDirectory("选择技能目录").then((path) => {
                  if (path) {
                    setDrafts((prev) => ({
                      ...prev,
                      [activeAgent.id]: {
                        path,
                        writable: draftFor(activeAgent.id).writable,
                      },
                    }));
                  }
                })
              }
            >
              浏览…
            </button>
          </div>
          <div className="manage-mode">
            <label>
              <input
                type="radio"
                name={`slot-mode-${activeAgent.id}`}
                checked={draftFor(activeAgent.id).writable}
                onChange={() =>
                  setDrafts((prev) => ({
                    ...prev,
                    [activeAgent.id]: {
                      path: draftFor(activeAgent.id).path,
                      writable: true,
                    },
                  }))
                }
              />
              可管理
            </label>
            <label>
              <input
                type="radio"
                name={`slot-mode-${activeAgent.id}`}
                checked={!draftFor(activeAgent.id).writable}
                onChange={() =>
                  setDrafts((prev) => ({
                    ...prev,
                    [activeAgent.id]: {
                      path: draftFor(activeAgent.id).path,
                      writable: false,
                    },
                  }))
                }
              />
              只读
            </label>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => void addSlot(activeAgent.id, activeAgent.displayName)}
            >
              添加目录
            </button>
          </div>
          {alsoReadsEditor(activeAgent)}
        </div>
      ) : (
        <div className="agent-add-panel" role="tabpanel">
          {agents.length === 0 ? (
            <p className="empty">还没有登记 Agent。可点预置建议，或填写自定义技能目录。</p>
          ) : null}

          {offers.length > 0 ? (
            <section className="preset-offers">
              <h4 className="settings-subheading">预置建议</h4>
              <ul className="offer-list">
                {offers.map((offer) => (
                  <li key={offer.id}>
                    <button
                      type="button"
                      className="offer-row"
                      disabled={busy}
                      onClick={() => void registerOffer(offer)}
                    >
                      登记 {offer.displayName}
                      <span className="offer-meta">
                        {offer.id === "codex"
                          ? offer.slotExists
                            ? " · 只读旧目录"
                            : " · 技能在通用 Agent"
                          : offer.slotExists
                            ? ""
                            : " · 将创建目录"}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <p className="hint">
            目录可以写完整路径，也可以写模板。{"{home}"} 是用户主目录。一条路径里只有一段能写
            *，而且 * 必须在这一段末尾。命中的目录不列在下面，点模板行查看。删掉模板会一并去掉这些目录。下次打开会再扫，新目录会自动加上。
          </p>
          <form
            className="custom-register"
            onSubmit={(event) => void registerCustom(event)}
          >
            <h4 className="settings-subheading">登记自定义 Agent</h4>
            <label>
              显示名
              <input
                value={custom.displayName}
                onChange={(event) =>
                  setCustom({ ...custom, displayName: event.target.value })
                }
              />
            </label>
            <label>
              目录
              <div className="path-field">
                <input
                  value={custom.slotPath}
                  placeholder="完整路径，或 {home}\…\u*\skills"
                  onChange={(event) =>
                    setCustom({ ...custom, slotPath: event.target.value })
                  }
                />
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() =>
                    void pickDirectory("选择技能目录").then((path) => {
                      if (path) {
                        setCustom((prev) => ({ ...prev, slotPath: path }));
                      }
                    })
                  }
                >
                  浏览…
                </button>
              </div>
            </label>
            <fieldset className="manage-mode">
              <legend>管理方式</legend>
              <label>
                <input
                  type="radio"
                  name="manage"
                  checked={custom.writable}
                  onChange={() => setCustom({ ...custom, writable: true })}
                />
                可管理
              </label>
              <label>
                <input
                  type="radio"
                  name="manage"
                  checked={!custom.writable}
                  onChange={() => setCustom({ ...custom, writable: false })}
                />
                只读
              </label>
            </fieldset>
            {agents.length > 0 ? (
              <fieldset className="manage-mode also-reads-field">
                <legend>也会读取</legend>
                {agents.map((peer) => {
                  const checked = custom.alsoReads.includes(peer.id);
                  return (
                    <label key={peer.id}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setCustom((prev) => ({
                            ...prev,
                            alsoReads: checked
                              ? prev.alsoReads.filter((id) => id !== peer.id)
                              : [...prev.alsoReads, peer.id],
                          }))
                        }
                      />
                      {peer.displayName}
                    </label>
                  );
                })}
              </fieldset>
            ) : null}
            <button type="submit" className="btn primary" disabled={busy}>
              登记
            </button>
          </form>
        </div>
      )}
      {matchView ? (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={() => setMatchView(null)}
        >
          <div
            className="modal-card modal-card-wide"
            role="dialog"
            aria-modal="true"
            aria-labelledby="template-matches-title"
            onClick={(event) => event.stopPropagation()}
          >
            <h3 id="template-matches-title" className="modal-title">
              命中目录
            </h3>
            {matchView.error ? (
              <p className="error">{matchView.error}</p>
            ) : matchView.matches.length === 0 ? (
              <p className="empty">暂时没有匹配。</p>
            ) : (
              <ul className="template-match-list">
                {matchView.matches.map((path) => (
                  <li key={path}>{path}</li>
                ))}
              </ul>
            )}
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setMatchView(null)}>
                关闭
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
