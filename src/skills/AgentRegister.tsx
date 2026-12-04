import { FormEvent, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { pickDirectory } from "../pickPath";
import { emptyCustom, type CustomForm, type PresetOffer, type SkillPage } from "./types";

type Props = {
  page: SkillPage | null;
  onRegistered: (result: SkillPage) => void;
  onError: (message: string | null) => void;
  compact?: boolean;
};

export default function AgentRegister({ page, onRegistered, onError, compact = false }: Props) {
  const [custom, setCustom] = useState<CustomForm>(emptyCustom);
  const [busy, setBusy] = useState(false);

  const registeredIds = new Set(page?.agents.map((agent) => agent.id) ?? []);
  const offers = (page?.presetOffers ?? []).filter((offer) => !registeredIds.has(offer.id));

  async function register(registration: {
    id: string;
    displayName: string;
    slotPath: string;
    writable: boolean;
  }) {
    if (busy) {
      return;
    }
    setBusy(true);
    try {
      await invoke("register_agent", { registration });
      const result = await invoke<SkillPage>("scan_skills", { nameQuery: "" });
      onRegistered(result);
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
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
    const id = `custom-${Date.now()}`;
    await register({
      id,
      displayName,
      slotPath,
      writable: custom.writable,
    });
    setCustom(emptyCustom());
  }

  return (
    <div className={compact ? "agent-register compact" : "agent-register"}>
      {(page?.agents.length ?? 0) > 0 ? (
        <ul className="registered-agent-list">
          {page!.agents.map((agent) => (
            <li key={agent.id}>
              <span className="registered-agent-name">{agent.displayName}</span>
              <span className="registered-agent-path" title={agent.slots[0]?.path}>
                {agent.slots[0]?.path ?? "无槽位"}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="empty">还没有登记 Agent。可点预置建议，或填写自定义槽位路径。</p>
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
                    {offer.slotExists ? "" : " · 将创建目录"}
                    {offer.alsoReadsAgentId ? " · 还会读取通用 Agent" : ""}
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
              placeholder="槽位绝对路径"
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
