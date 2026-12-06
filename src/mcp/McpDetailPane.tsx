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

  return (
    <div className="detail-body">
      <header className="detail-header">
        <h3 className="detail-title">{selected.entry.name}</h3>
        <span className={`status-tag tone-${sourceTone(source)}`}>
          {sourceLabel(source)}
        </span>
      </header>

      {viewMode === "client" && source === "notInstalled" ? (
        <section className="detail-section">
          <button
            type="button"
            className="btn primary"
            disabled={props.busy || !props.selectedClient?.writable}
            onClick={props.onInstall}
          >
            安装
          </button>
        </section>
      ) : null}

      {viewMode === "client" && source === "modified" ? (
        <section className="detail-section">
          <h4 className="detail-section-title">有改动</h4>
          <div className="detail-actions">
            <button
              type="button"
              className="btn primary"
              disabled={props.busy || !props.selectedClient?.writable}
              onClick={props.onOverwrite}
            >
              用库覆盖客户端
            </button>
            <button
              type="button"
              className="btn secondary"
              disabled={props.busy}
              onClick={props.onAdopt}
            >
              用客户端更新库
            </button>
          </div>
          {props.diff ? (
            <div className="mcp-diff">
              <div>
                <h5 className="detail-section-title">库</h5>
                <pre className="mcp-json-preview">{props.diff.libraryText}</pre>
              </div>
              <div>
                <h5 className="detail-section-title">客户端</h5>
                <pre className="mcp-json-preview">{props.diff.clientText}</pre>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      <section className="detail-section">
        <h4 className="detail-section-title">定义预览（密钥已打码）</h4>
        <pre className="mcp-json-preview">
          {viewMode === "library" && libraryRow
            ? libraryRow.maskedDefinition
            : selected.entry.maskedDefinition}
        </pre>
      </section>
    </div>
  );
}
