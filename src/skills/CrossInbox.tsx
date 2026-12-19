import type { StatusFilter } from "./types";
import { sourceLabel } from "./labels";
import { collectSkillInboxRows, type SkillInboxRow } from "./inboxCollect";

export { collectSkillInboxRows, type SkillInboxRow };

type Props = {
  rows: SkillInboxRow[];
  busy: boolean;
  onOpen: (row: SkillInboxRow) => void;
  onPrimary: (row: SkillInboxRow) => void;
};

export default function CrossInbox({ rows, busy, onOpen, onPrimary }: Props) {
  if (rows.length === 0) {
    return <p className="empty">这台电脑上没有这类待办。</p>;
  }
  return (
    <table className="inbox-table">
      <thead>
        <tr>
          <th>名称</th>
          <th>Agent</th>
          <th>状态</th>
          <th>操作</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.key}>
            <td>
              <button type="button" className="btn ghost compact" onClick={() => onOpen(row)}>
                {row.name}
              </button>
            </td>
            <td>
              <div className="inbox-agent">
                <span>{row.agentName}</span>
                <span className="inbox-path" title={row.slotPath}>
                  {row.slotPath}
                </span>
              </div>
            </td>
            <td>{sourceLabel(row.source)}</td>
            <td>
              <button
                type="button"
                className="btn secondary compact"
                disabled={busy}
                onClick={() => onPrimary(row)}
              >
                {row.source === "notInstalled"
                  ? "安装"
                  : row.source === "localOnly"
                    ? "保存到技能库"
                    : row.source === "modified"
                      ? "查看差异"
                      : row.source === "upgradable"
                        ? "升级"
                        : "打开"}
              </button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export type { StatusFilter };
