import { FormEvent, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { pickDirectory } from "../pickPath";
import { emptyCustom, type CustomForm, type PresetOffer, type SkillPage } from "./types";

type Props = {
  page: SkillPage | null;
  onRegistered: (result: SkillPage) => void;
  onError: (message: string | null) => void;
};

export default function AgentRegister({ page, onRegistered, onError }: Props) {
  const [custom, setCustom] = useState<CustomForm>(emptyCustom);
  const [drafts, setDrafts] = useState<Record<string, { path: string; writable: boolean }>>(
    {},
  );
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const registeredIds = new Set(page?.agents.map((agent) => agent.id) ?? []);
  const offers = (page?.presetOffers ?? []).filter((offer) => !registeredIds.has(offer.id));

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

  async function unregister(agentId: string) {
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
    await register({
      id: offer.id,
      displayName: offer.displayName,
      slotPath: offer.slotPath,
      writable: offer.writable,
    });
  }

  async function registerCustom(event: FormEvent) {
    event.preventDefault();
    const displayName = custom.displayName.trim();
    const slotPath = custom.slotPath.trim();
    if (!displayName || !slotPath) {
      onError("请填写显示名和目录");
      return;
    }
    await register({
      id: "custom-",
      displayName,
      slotPath,
      writable: custom.writable,
    });
    setCustom(emptyCustom());
  }

  return (
    <div className="agent-register">
      {(page?.agents.length ?? 0) > 0 ? (
        <ul className="registered-agent-list">
          {page!.agents.map((agent) => (
            <li key={agent.id}>
              <div className="registered-agent-row">
                <span className="registered-agent-name">{agent.displayName}</span>
                <button
                  type="button"
                  className="btn ghost compact"
                  disabled={busy}
                  onClick={() => void unregister(agent.id)}
                >
                  注销
                </button>
              </div>
              {(agent.dirTemplates ?? []).map((row) => (
                <div key={row.template} className="registered-agent-row">
                  <span className="registered-agent-path" title={row.template}>
                    {row.template}
                  </span>
                  <span
                    className="match-badge"
                    title={
                      row.error
                        ? row.error
                        : row.matches.length > 0
                          ? row.matches.join("\n")
                          : "暂时没有匹配"
                    }
                  >
                    {row.error ? "模板有误" : `命中 ${row.matches.length}`}
                  </span>
                  <button
                    type="button"
                    className="btn ghost compact"
                    disabled={busy}
                    onClick={() => void removeTemplate(agent.id, row.template)}
                  >
                    移除
                  </button>
                </div>
              ))}
              {agent.slots.length === 0 && (agent.dirTemplates ?? []).length === 0 ? (
                <span className="registered-agent-path">还没设技能目录</span>
              ) : (
                agent.slots.map((slot) => (
                  <div key={slot.path} className="registered-agent-row">
                    <span className="registered-agent-path" title={slot.path}>
                      {slot.path}
                      {slot.writable ? "" : " · 只读"}
                    </span>
                    <button
                      type="button"
                      className="btn ghost compact"
                      disabled={busy}
                      onClick={() => void removeSlot(agent.id, slot.path)}
                    >
                      移除
                    </button>
                  </div>
                ))
              )}
              <div className="path-field">
                <input
                  value={draftFor(agent.id).path}
                  placeholder="完整路径，或 {home}\…\u*\skills"
                  onChange={(event) =>
                    setDrafts((prev) => ({
                      ...prev,
                      [agent.id]: {
                        path: event.target.value,
                        writable: draftFor(agent.id).writable,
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
                          [agent.id]: {
                            path,
                            writable: draftFor(agent.id).writable,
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
                    name={`slot-mode-${agent.id}`}
                    checked={draftFor(agent.id).writable}
                    onChange={() =>
                      setDrafts((prev) => ({
                        ...prev,
                        [agent.id]: { path: draftFor(agent.id).path, writable: true },
                      }))
                    }
                  />
                  可管理
                </label>
                <label>
                  <input
                    type="radio"
                    name={`slot-mode-${agent.id}`}
                    checked={!draftFor(agent.id).writable}
                    onChange={() =>
                      setDrafts((prev) => ({
                        ...prev,
                        [agent.id]: { path: draftFor(agent.id).path, writable: false },
                      }))
                    }
                  />
                  只读
                </label>
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => void addSlot(agent.id, agent.displayName)}
                >
                  添加目录
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="empty">还没有登记 Agent。可点预置建议，或填写自己填的技能目录。</p>
      )}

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
        目录可以写完整路径，也可以写模板。{"{home}"} 是用户主目录。一条路径里只有一段能写 *，而且 * 必须在这一段末尾。命中的目录列在上面，鼠标放在「命中」上可以看到完整路径。
      </p>
      <form className="custom-register" onSubmit={(event) => void registerCustom(event)}>
        <h4 className="settings-subheading">登记自定义 Agent</h4>
        <label>
          显示名
          <input
            value={custom.displayName}
            onChange={(event) => setCustom({ ...custom, displayName: event.target.value })}
          />
        </label>
        <label>
          目录
          <div className="path-field">
            <input
              value={custom.slotPath}
              placeholder="完整路径，或 {home}\…\u*\skills"
              onChange={(event) => setCustom({ ...custom, slotPath: event.target.value })}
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
        <button type="submit" className="btn primary" disabled={busy}>
          登记
        </button>
      </form>
    </div>
  );
}
