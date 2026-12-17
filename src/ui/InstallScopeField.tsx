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
