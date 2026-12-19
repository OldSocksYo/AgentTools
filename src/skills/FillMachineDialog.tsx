import { useMemo } from "react";
import CheckboxPickDialog from "../ui/CheckboxPickDialog";
import { writableNotInstalledSlots } from "./library";
import type { AgentScan, LibrarySkillRow } from "./types";

export type FillTarget = {
  skillName: string;
  slotPath: string;
  label: string;
};

type Props = {
  skillNames: string[];
  agents: AgentScan[];
  libraryRows: LibrarySkillRow[];
  machineName: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (targets: FillTarget[]) => void;
};

function inExpectedScope(
  row: LibrarySkillRow | undefined,
  agentId: string,
  machineName: string,
): boolean {
  if (!row) {
    return true;
  }
  const agentsOk =
    row.expectedAgents.length === 0 || row.expectedAgents.includes(agentId);
  const machinesOk =
    row.expectedMachines.length === 0 ||
    row.expectedMachines.includes(machineName);
  return agentsOk && machinesOk;
}

export default function FillMachineDialog({
  skillNames,
  agents,
  libraryRows,
  machineName,
  busy,
  onCancel,
  onConfirm,
}: Props) {
  const targets = useMemo(() => {
    const rows: FillTarget[] = [];
    for (const skillName of skillNames) {
      for (const slot of writableNotInstalledSlots(agents, skillName)) {
        rows.push({
          skillName,
          slotPath: slot.slotPath,
          label: `${skillName} → ${slot.displayName}`,
        });
      }
    }
    return rows;
  }, [agents, skillNames]);

  const items = targets.map((row) => ({
    id: `${row.skillName}\0${row.slotPath}`,
    label: row.label,
  }));

  const defaultSelectedIds = useMemo(() => {
    const byName = new Map(libraryRows.map((row) => [row.name, row]));
    return targets
      .filter((target) => {
        const slot = writableNotInstalledSlots(agents, target.skillName).find(
          (item) => item.slotPath === target.slotPath,
        );
        return inExpectedScope(
          byName.get(target.skillName),
          slot?.agentId ?? "",
          machineName,
        );
      })
      .map((row) => `${row.skillName}\0${row.slotPath}`);
  }, [agents, libraryRows, machineName, targets]);

  return (
    <CheckboxPickDialog
      titleId="fill-machine-title"
      title="补齐这台电脑"
      lead="将把技能库里的正文安装到勾选的 Agent。默认勾选期望安装范围内、这台电脑上尚未安装的目标。确认前不会写入。"
      items={items}
      emptyText="没有可以安装的目标。"
      resetKey={skillNames.join("\0")}
      defaultSelectedIds={defaultSelectedIds}
      busy={busy}
      onCancel={onCancel}
      onConfirm={(ids) => {
        const picked = new Set(ids);
        onConfirm(targets.filter((row) => picked.has(`${row.skillName}\0${row.slotPath}`)));
      }}
      confirmLabel="安装到勾选目标"
      busyLabel="安装中…"
      requireSelection
    />
  );
}
