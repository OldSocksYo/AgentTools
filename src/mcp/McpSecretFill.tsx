import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

type Props = {
  serverName: string;
  busy: boolean;
  onSaved: () => void;
  onError: (message: string) => void;
};

export default function McpSecretFill({ serverName, busy, onSaved, onError }: Props) {
  const [keys, setKeys] = useState<string[]>([]);
  const [values, setValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const listed = await invoke<string[]>("list_mcp_secret_keys", { serverName });
        if (!cancelled) {
          setKeys(listed);
          setValues({});
        }
      } catch (e) {
        if (!cancelled) {
          onError(e instanceof Error ? e.message : String(e));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [onError, serverName]);

  if (keys.length === 0) {
    return null;
  }

  async function save() {
    if (saving || busy) {
      return;
    }
    const secrets: Record<string, string> = {};
    for (const key of keys) {
      const value = (values[key] ?? "").trim();
      if (value) {
        secrets[key] = value;
      }
    }
    if (Object.keys(secrets).length === 0) {
      onError("请填写要保存的密钥。已保存的值不会显示。");
      return;
    }
    setSaving(true);
    try {
      await invoke("set_mcp_secrets", { serverName, secrets });
      setValues({});
      onSaved();
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="skill-detail-block mcp-secret-fill">
      <h3 className="skills-subheading">本机密钥</h3>
      <p className="detail-action-hint">
        密钥只写入这台电脑的系统凭据，不会进入库，也不会显示已保存的值。
      </p>
      {keys.map((key) => (
        <label key={key} className="webdav-field">
          <span>{key}</span>
          <input
            type="password"
            autoComplete="new-password"
            value={values[key] ?? ""}
            placeholder="填写新值，留空则不改"
            disabled={busy || saving}
            onChange={(event) =>
              setValues((prev) => ({ ...prev, [key]: event.target.value }))
            }
          />
        </label>
      ))}
      <button
        type="button"
        className="btn primary compact"
        disabled={busy || saving}
        onClick={() => void save()}
      >
        {saving ? "保存中…" : "保存到本机凭据"}
      </button>
    </div>
  );
}
