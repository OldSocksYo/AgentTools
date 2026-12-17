import TextDiffView from "../ui/TextDiffView";
import { sourceLabel, sourceTone } from "./labels";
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
  busy: boolean;
  diff: McpDiffSides | null;
  onInstall: () => void;
  onOverwrite: () => void;
  onAdopt: () => void;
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
  const canWrite = Boolean(props.selectedClient?.writable);

  const showInstall = clientView && source === "notInstalled";
  const showDiffActions = clientView && source === "modified";

  return (
    <div className="skill-detail">
      {showDiffActions ? null : (
        <header className="detail-head">
          <div className="detail-head-main">
            <h2 className="skills-heading">{selected.entry.name}</h2>
            <span className={`status-chip tone-${sourceTone(source)}`}>
              <span className="status-dot" aria-hidden />
              {sourceLabel(source)}
            </span>
          </div>
          {showInstall ? (
            <div className="detail-head-actions">
              <button
                type="button"
                className="btn primary compact"
                disabled={props.busy || !canWrite}
                onClick={props.onInstall}
              >
                安装
              </button>
            </div>
          ) : null}
        </header>
      )}
      {selected.entry.secretsMissing || libraryRow?.secretsMissing ? (
        <p className="detail-action-hint">
          定义已经在库里，这台电脑的凭据里还没有对应密钥。密钥不会随库同步。
        </p>
      ) : null}

      {showDiffActions ? (
        <div className="skill-detail-block skill-diff-block">
          {props.diff ? (
            <TextDiffView
              leftLabel="库"
              rightLabel="客户端"
              leftText={props.diff.libraryText}
              rightText={props.diff.clientText}
            />
          ) : null}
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
