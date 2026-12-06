import { useEffect, useMemo, useState } from "react";
import CheckboxPickDialog from "../ui/CheckboxPickDialog";
import type { AgentScan, LibrarySkillRow } from "./types";

type Props = {
  row: LibrarySkillRow;
  agents: AgentScan[];
  busy: boolean;
  onCancel: () => void;
  onConfirm: (agentIds: string[], machinesText: string) => void;
};

export default function ExpectedInstallDialog({
  row,
  agents,
  busy,
  onCancel,
  onConfirm,
}: Props) {
  const [machinesText, setMachinesText] = useState("");
  const items = useMemo(
    () => agents.map((agent) => ({ id: agent.id, label: agent.displayName })),
    [agents],
  );

  useEffect(() => {
    setMachinesText(row.expectedMachines.join(", "));
  }, [row]);

  return (
    <CheckboxPickDialog
      titleId="expected-install-title"
      title={`安装目标 · ${row.name}`}
      lead="勾选希望安装到哪些 Agent；机器名可选。不含绝对路径。机器名留空表示每台登记了该 Agent 的电脑都算。"
      items={items}
      emptyText="还没有已登记 Agent。"
      resetKey={row}
      defaultSelectedIds={row.expectedAgents}
      busy={busy}
      onCancel={onCancel}
      onConfirm={(ids) => onConfirm(ids, machinesText)}
      confirmLabel="保存"
      busyLabel="保存中…"
      extra={
        <label className="machines-field">
          机器名（可选，逗号分隔）
          <input
            value={machinesText}
            onChange={(event) => setMachinesText(event.target.value)}
            placeholder="留空 = 所有机器"
          />
        </label>
      }
    />
  );
}
