import { sourceLabel } from "./labels";
import {
  collectMcpInboxRows,
  mcpInboxItems,
  type McpInboxRow,
} from "./inboxCollect";

export { collectMcpInboxRows, mcpInboxItems, type McpInboxRow };

type Props = {
  rows: McpInboxRow[];
  busy: boolean;
  onOpen: (row: McpInboxRow) => void;
  onPrimary: (row: McpInboxRow) => void;
};

export default function McpInbox({ rows, busy, onOpen, onPrimary }: Props) {
  if (rows.length === 0) {
    return <p className="empty">这台电脑上没有这类待办。</p>;
  }
  return (
    <table className="inbox-table">
      <thead>
        <tr>
          <th>名称</th>
          <th>客户端</th>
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
            <td>{row.clientName}</td>
            <td>{row.secretsMissing ? "缺密钥" : sourceLabel(row.source)}</td>
            <td>
              <button
                type="button"
                className="btn secondary compact"
                disabled={busy || (row.source === "notInstalled" && row.secretsMissing)}
                title={
                  row.source === "notInstalled" && row.secretsMissing
                    ? "先在详情里填写本机密钥，才能安装"
                    : undefined
                }
                onClick={() => onPrimary(row)}
              >
                {row.secretsMissing
                  ? "填写密钥"
                  : row.source === "notInstalled"
                    ? "安装"
                    : row.source === "localOnly"
                      ? "保存到 MCP 库"
                      : row.source === "modified"
                        ? "查看差异"
                        : "打开"}
              </button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
