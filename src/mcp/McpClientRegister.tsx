import { FormEvent, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { formatInvokeError } from "../formatError";
import { pickMcpConfigFile } from "../pickPath";
import {
  emptyMcpCustom,
  guessMcpFormat,
  type McpCustomForm,
  type McpPage,
  type McpPresetOffer,
} from "./types";

type Props = {
  page: McpPage | null;
  onRegistered: (result: McpPage) => void;
  onError: (message: string | null) => void;
};

function formatLabel(format: string): string {
  return format === "toml" ? "TOML" : "JSON";
}

export default function McpClientRegister({ page, onRegistered, onError }: Props) {
  const [custom, setCustom] = useState<McpCustomForm>(emptyMcpCustom);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const registeredIds = new Set(page?.clients.map((client) => client.id) ?? []);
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
    configPath: string;
    format: string;
    writable: boolean;
  }) {
    await withBusy(async () => {
      try {
        await invoke("register_mcp_client", { registration });
        const result = await invoke<McpPage>("scan_mcp", { nameQuery: "" });
        onRegistered(result);
        onError(null);
      } catch (e) {
        onError(formatInvokeError(e));
      }
    });
  }

  async function unregister(clientId: string) {
    const ok = window.confirm(
      "只停止管理，不删磁盘上的 skill / 配置。确定注销这个客户端？",
    );
    if (!ok) {
      return;
    }
    await withBusy(async () => {
      try {
        await invoke("unregister_mcp_client", { clientId });
        const result = await invoke<McpPage>("scan_mcp", { nameQuery: "" });
        onRegistered(result);
        onError(null);
      } catch (e) {
        onError(formatInvokeError(e));
      }
    });
  }

  async function registerOffer(offer: McpPresetOffer) {
    await register({
      id: offer.id,
      displayName: offer.displayName,
      configPath: offer.configPath,
      format: offer.format,
      writable: offer.writable,
    });
  }

  async function registerCustom(event: FormEvent) {
    event.preventDefault();
    const displayName = custom.displayName.trim();
    const configPath = custom.configPath.trim();
    if (!displayName || !configPath) {
      onError("请填写显示名和配置路径");
      return;
    }
    await register({
      id: "custom-",
      displayName,
      configPath,
      format: custom.format,
      writable: custom.writable,
    });
    setCustom(emptyMcpCustom());
  }

  return (
    <div className="agent-register">
      {(page?.clients.length ?? 0) > 0 ? (
        <ul className="registered-agent-list">
          {page!.clients.map((client) => (
            <li key={client.id}>
              <div className="registered-agent-row">
                <span className="registered-agent-name">{client.displayName}</span>
                <button
                  type="button"
                  className="btn ghost compact"
                  disabled={busy}
                  onClick={() => void unregister(client.id)}
                >
                  注销
                </button>
              </div>
              <span className="registered-agent-path" title={client.configPath}>
                {formatLabel(client.format)} · {client.configPath}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="empty">
          还没有登记 MCP 客户端。可点预置建议，或填写自定义路径与格式。
        </p>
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
                    {" "}
                    · {formatLabel(offer.format)}
                    {offer.configExists ? "" : " · 将创建配置"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <form className="custom-register" onSubmit={(event) => void registerCustom(event)}>
        <h4 className="settings-subheading">登记自定义 MCP 客户端</h4>
        <label>
          显示名
          <input
            value={custom.displayName}
            onChange={(event) => setCustom({ ...custom, displayName: event.target.value })}
          />
        </label>
        <label>
          配置路径
          <div className="path-field">
            <input
              value={custom.configPath}
              placeholder="绝对路径，或 {home}\…\*\mcp.json"
              onChange={(event) => {
                const configPath = event.target.value;
                setCustom({
                  ...custom,
                  configPath,
                  format: guessMcpFormat(configPath),
                });
              }}
            />
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() =>
                void pickMcpConfigFile("选择 MCP 配置文件").then((path) => {
                  if (path) {
                    setCustom((prev) => ({
                      ...prev,
                      configPath: path,
                      format: guessMcpFormat(path),
                    }));
                  }
                })
              }
            >
              浏览…
            </button>
          </div>
        </label>
        <p className="hint">
          也可以写模板。{"{home}"} 开头，* 只能在一段目录名末尾，并且只能命中一个已有的配置文件。登记后这里显示解析出来的路径。
        </p>
        <fieldset className="manage-mode">
          <legend>配置格式</legend>
          <label>
            <input
              type="radio"
              name="mcp-format"
              checked={custom.format === "json"}
              onChange={() => setCustom({ ...custom, format: "json" })}
            />
            JSON（mcpServers）
          </label>
          <label>
            <input
              type="radio"
              name="mcp-format"
              checked={custom.format === "toml"}
              onChange={() => setCustom({ ...custom, format: "toml" })}
            />
            TOML（mcp_servers，如 Codex）
          </label>
        </fieldset>
        <fieldset className="manage-mode">
          <legend>管理方式</legend>
          <label>
            <input
              type="radio"
              name="mcp-manage"
              checked={custom.writable}
              onChange={() => setCustom({ ...custom, writable: true })}
            />
            可管理
          </label>
          <label>
            <input
              type="radio"
              name="mcp-manage"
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
