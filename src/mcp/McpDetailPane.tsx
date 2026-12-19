import TextDiffView from "../ui/TextDiffView";
import { sourceLabel } from "./labels";
import McpSecretFill from "./McpSecretFill";
import type {
  McpClientScan,
  McpDiffSides,
  McpLibraryRow,
  SelectedMcp,
} from "./types";

type Props = {
  viewMode: "library" | "client";
  selected: SelectedMcp;
  libraryRow: McpLibraryRow | null;
  selectedClient: McpClientScan | null;
  clients?: McpClientScan[];
  busy: boolean;
  diff: McpDiffSides | null;
  showDiff?: boolean;
  onToggleDiff?: () => void;
  onSecretsSaved?: () => void;
  onError?: (message: string) => void;
};

export default function McpDetailPane(props: Props) {
  return (
    <section className="skills-detail-pane">
      <DetailBody {...props} />
    </section>
  );
}

function DetailBody(props: Props) {
  const { selected, libraryRow, viewMode } = props;
  const source = selected.source;
  const clientView = viewMode === "client";
  const canDiff = clientView && source === "modified";
  const showDiffActions = canDiff && Boolean(props.showDiff);
  const secretsMissing = Boolean(
    selected.entry.secretsMissing || libraryRow?.secretsMissing,
  );

  return (
    <div className="skill-detail">
      {viewMode === "library" && libraryRow ? (
        <dl className="inspector-meta">
          {Object.entries(libraryRow.clientStatuses).map(([id, status]) => (
            <div key={id}>
              <dt>
                {props.clients?.find((client) => client.id === id)?.displayName ??
                  id}
              </dt>
              <dd>{sourceLabel(status)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {secretsMissing ? (
        <p className="detail-action-hint">
          定义已经在库里，这台电脑的凭据里还没有对应密钥。密钥不会随库同步。填写完成前不能安装。
        </p>
      ) : null}

      {libraryRow || selected.entry.inLibrary ? (
        <McpSecretFill
          serverName={selected.entry.name}
          busy={props.busy}
          onSaved={() => props.onSecretsSaved?.()}
          onError={(message) => props.onError?.(message)}
        />
      ) : null}

      {canDiff ? (
        <div className="diff-toggle-row">
          <button
            type="button"
            className={props.showDiff ? "btn secondary compact" : "btn ghost compact"}
            onClick={props.onToggleDiff}
          >
            {props.showDiff ? "看原文" : "看差异"}
          </button>
        </div>
      ) : null}

      {showDiffActions ? (
        <div className="skill-detail-block skill-diff-block compare-layer">
          {props.diff ? (
            <TextDiffView
              leftLabel="库"
              rightLabel="客户端"
              leftText={props.diff.libraryText}
              rightText={props.diff.clientText}
            />
          ) : (
            <p className="hint">正在读取差异…</p>
          )}
        </div>
      ) : null}

      {showDiffActions ? null : (
        <div className="skill-detail-block">
          <h3 className="skills-subheading">定义预览（密钥已打码）</h3>
          <pre className="mcp-json-preview">
            {viewMode === "library" && libraryRow
              ? libraryRow.maskedDefinition
              : selected.entry.maskedDefinition}
          </pre>
        </div>
      )}
    </div>
  );
}
