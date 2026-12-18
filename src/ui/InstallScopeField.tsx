export type InstallScope = "all" | "machine";

type Props = {
  value: InstallScope;
  onChange: (value: InstallScope) => void;
  machineReady: boolean;
};

export default function InstallScopeField({ value, onChange, machineReady }: Props) {
  return (
    <fieldset className="install-scope">
      <legend>安装范围</legend>
      <label>
        <input
          type="radio"
          name="install-scope"
          checked={value === "all"}
          onChange={() => onChange("all")}
        />
        全部机器
      </label>
      <label title={machineReady ? "只把本机档案里的机器名写入期望安装" : "这台电脑还没有机器名"}>
        <input
          type="radio"
          name="install-scope"
          checked={value === "machine"}
          disabled={!machineReady}
          onChange={() => onChange("machine")}
        />
        当前机器
      </label>
    </fieldset>
  );
}

export function machinesForScope(scope: InstallScope, machineName: string): string[] {
  return scope === "machine" ? [machineName.trim()] : [];
}

/** Chip for a machine-limited install expectation. 「当前机器」only when this PC is in the list. */
export function machineScopeMark(
  machines: string[],
  machineName: string,
): { label: string; title: string } | null {
  const named = machines.map((name) => name.trim()).filter(Boolean);
  if (named.length === 0) {
    return null;
  }
  const here = machineName.trim();
  if (here && named.includes(here)) {
    const others = named.filter((name) => name !== here);
    return {
      label: "当前机器",
      title: others.length
        ? `这台电脑会计入未安装；另：${others.join("、")}`
        : "其他机器不会把它算成未安装",
    };
  }
  return {
    label: named.length === 1 ? named[0] : `${named[0]} 等${named.length}台`,
    title: `只在这些电脑计入未安装：${named.join("、")}。这台电脑不会把它算成未安装。`,
  };
}

export function MachineScopeMark({
  machines,
  machineName,
}: {
  machines: string[];
  machineName: string;
}) {
  const mark = machineScopeMark(machines, machineName);
  if (!mark) {
    return null;
  }
  return (
    <span className="row-mark" title={mark.title}>
      {mark.label}
    </span>
  );
}
