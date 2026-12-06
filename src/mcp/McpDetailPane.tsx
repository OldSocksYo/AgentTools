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
    <div className="skill-detail">
      <header className="detail-head">
        <h2 className="skills-heading">{selected.entry.name}</h2>
        <span className={`status-chip tone-${sourceTone(source)}`}>
          <span className="status-dot" aria-hidden />
          {sourceLabel(source)}
        </span>
      </header>

      {viewMode === "client" && source === "notInstalled" ? (
        <div className="skill-detail-block primary-actions">
          <button
            type="button"
            className="btn primary"
            disabled={props.busy || !props.selectedClient?.writable}
            onClick={props.onInstall}
          >
            安装
          </button>
        </div>
      ) : null}

      {viewMode === "client" && source === "modified" ? (
        <div className="skill-detail-block skill-diff-block">
          <h3 className="skills-subheading">有改动</h3>
          <div className="diff-actions">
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
                <h4 className="diff-panel-title">库</h4>
                <pre className="mcp-json-preview">{props.diff.libraryText}</pre>
              </div>
              <div>
                <h4 className="diff-panel-title">客户端</h4>
                <pre className="mcp-json-preview">{props.diff.clientText}</pre>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="skill-detail-block">
        <h3 className="skills-subheading">定义预览（密钥已打码）</h3>
        <pre className="mcp-json-preview">
          {viewMode === "library" && libraryRow
            ? libraryRow.maskedDefinition
            : selected.entry.maskedDefinition}
        </pre>
      </div>
    </div>
  );
}
