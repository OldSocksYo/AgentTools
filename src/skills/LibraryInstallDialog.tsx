import { useMemo } from "react";
import CheckboxPickDialog from "../ui/CheckboxPickDialog";
import { shortPaths } from "../ui/shortPath";
import { unionWritableNotInstalledSlots } from "./library";
import type { AgentScan } from "./types";

type Props = {
  skillNames: string[];
  agents: AgentScan[];
  busy: boolean;
  onCancel: () => void;
  onConfirm: (slotPaths: string[]) => void;
};

export default function LibraryInstallDialog({
  skillNames,
  agents,
  busy,
  onCancel,
  onConfirm,
}: Props) {
  const candidates = useMemo(
    () => unionWritableNotInstalledSlots(agents, skillNames),
    [agents, skillNames],
  );
  const pathLabels = useMemo(
    () => shortPaths(candidates.map((candidate) => candidate.slotPath)),
    [candidates],
  );
  const items = useMemo(
    () =>
      candidates.map((candidate) => ({
        id: candidate.slotPath,
        label: `${candidate.displayName} · ${pathLabels.get(candidate.slotPath) ?? candidate.slotPath}`,
        title: candidate.slotPath,
      })),
    [candidates, pathLabels],
  );
  const defaultSelectedIds = useMemo(
    () => candidates.map((candidate) => candidate.slotPath),
    [candidates],
  );

  const title =
    skillNames.length === 1 ? `安装 ${skillNames[0]}` : `安装 ${skillNames.length} 个 skill`;
  const lead =
    skillNames.length === 1
      ? "勾选要装到的 Agent（仅列出未安装且可写的）。"
      : `已选 ${skillNames.length} 个 skill。勾选要装到的 Agent；每个 skill 只会装到尚未安装它的 Agent。`;

  return (
    <CheckboxPickDialog
      titleId="library-install-title"
      title={title}
      lead={lead}
      items={items}
      emptyText="没有可以安装的 Agent。"
      resetKey={skillNames.join("\0")}
      defaultSelectedIds={defaultSelectedIds}
      busy={busy}
      onCancel={onCancel}
      onConfirm={onConfirm}
      confirmLabel="安装"
      busyLabel="安装中…"
      requireSelection
    />
  );
}
