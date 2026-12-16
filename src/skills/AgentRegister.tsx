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
  }) {
    await withBusy(async () => {
      try {
        await invoke("register_agent", { registration });
        const result = await invoke<SkillPage>("scan_skills", { nameQuery: "" });
        onRegistered(result);
        onError(null);
      } catch (e) {
        onError(e instanceof Error ? e.message : String(e));
      }
    });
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
              {agent.slots.length === 0 ? (
                <span className="registered-agent-path">还没设技能目录</span>
              ) : (
                agent.slots.map((slot) => (
                  <span
                    key={slot.path}
                    className="registered-agent-path"
                    title={slot.path}
                  >
                    {slot.path}
                    {slot.writable ? "" : " · 只读"}
                  </span>
                ))
              )}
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
              placeholder="技能目录的完整路径"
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
