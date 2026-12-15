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
  const showHeaderActions = showInstall || showDiffActions;

  return (
    <div className="skill-detail">
      <header className="detail-head">
        <div className="detail-head-main">
          <h2 className="skills-heading">{selected.entry.name}</h2>
          <span className={`status-chip tone-${sourceTone(source)}`}>
            <span className="status-dot" aria-hidden />
            {sourceLabel(source)}
          </span>
        </div>
        {showHeaderActions ? (
          <div className="detail-head-actions">
            {showInstall ? (
              <button
                type="button"
                className="btn primary compact"
                disabled={props.busy || !canWrite}
                onClick={props.onInstall}
              >
                安装
              </button>
            ) : null}
            {showDiffActions ? (
              <>
                <button
                  type="button"
                  className="btn primary compact"
                  disabled={props.busy || !canWrite}
                  onClick={props.onOverwrite}
                >
                  用库覆盖这个客户端
                </button>
                <button
                  type="button"
                  className="btn secondary compact"
                  disabled={props.busy}
                  onClick={props.onAdopt}
                >
                  把这个客户端的改动写回库
                </button>
              </>
            ) : null}
          </div>
        ) : null}
        {showDiffActions ? (
          <p className="detail-action-hint">
            覆盖会改这个客户端的配置，库不动。写回库会改库里的定义，这个客户端不动。
          </p>
        ) : null}
        {selected.entry.secretsMissing || libraryRow?.secretsMissing ? (
          <p className="detail-action-hint">
            定义已经在库里，这台电脑的凭据里还没有对应密钥。密钥不会随库同步。
          </p>
        ) : null}
      </header>

      {showDiffActions ? (
        <div className="skill-detail-block skill-diff-block">
          <h3 className="skills-subheading">有改动</h3>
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
