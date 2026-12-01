import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

type SkillEntry = {
  name: string;
  alsoReadCollision: boolean;
  inLibrary: boolean;
  expectedAgents: string[];
  expectedMachines: string[];
};

type SkillGroup = {
  source: string;
  foldedByDefault: boolean;
  skills: SkillEntry[];
};

type SlotScan = {
  path: string;
  writable: boolean;
  groups: SkillGroup[];
};

type AgentScan = {
  id: string;
  displayName: string;
  slots: SlotScan[];
  alsoReadsNote: string | null;
};

type PresetOffer = {
  id: string;
  displayName: string;
  slotPath: string;
  writable: boolean;
  alsoReadsAgentId: string | null;
};

type SkillPage = {
  agents: AgentScan[];
  presetOffers: PresetOffer[];
};

type CustomForm = {
  displayName: string;
  slotPath: string;
  writable: boolean;
};

type SelectedSkill = {
  skill: SkillEntry;
  source: string;
};

type SkillDiffSides = {
  relativePath: string;
  libraryText: string;
  slotText: string;
};

type CopySkillsResult = {
  copied: string[];
  needsConfirm: string[];
};

type PendingTransfer = {
  mode: "copy" | "migrate";
  targetSlot: string;
  targetLabel: string;
  skillNames: string[];
  needsConfirm: string[];
};

type DeleteSkillsPreview = {
  lastCopyWithoutLibrary: string[];
  external: string[];
  warnings: string[];
};

type PendingDelete = {
  skillNames: string[];
  preview: DeleteSkillsPreview;
  alsoDeleteLibrary: boolean;
};

type OtherAgentTarget = {
  agent: AgentScan;
  slotPath: string;
};

const emptyCustom = (): CustomForm => ({
  displayName: "",
  slotPath: "",
  writable: true,
});

function firstWritableSlot(agent: AgentScan): string | null {
  const writable = agent.slots.find((slot) => slot.writable);
  return writable?.path ?? null;
}

function sourceLabel(source: string): string {
  if (source === "external") {
    return "外部";
  }
  if (source === "localOnly") {
    return "只在本机";
  }
  if (source === "notInstalled") {
    return "未安装";
  }
  if (source === "consistent") {
    return "一致";
  }
  if (source === "modified") {
    return "有改动";
  }
  return source;
}

export default function SkillsPage({ onError }: { onError: (message: string | null) => void }) {
  const [page, setPage] = useState<SkillPage | null>(null);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [selectedSlotPath, setSelectedSlotPath] = useState<string | null>(null);
  const [nameQuery, setNameQuery] = useState("");
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const [custom, setCustom] = useState<CustomForm>(emptyCustom);
  const [busy, setBusy] = useState(false);
  const [selectedSkill, setSelectedSkill] = useState<SelectedSkill | null>(null);
  const [importAgents, setImportAgents] = useState<Record<string, boolean>>({});
  const [expectedAgents, setExpectedAgents] = useState<Record<string, boolean>>({});
  const [expectedMachinesText, setExpectedMachinesText] = useState("");
  const [diffFiles, setDiffFiles] = useState<string[]>([]);
  const [selectedDiffPath, setSelectedDiffPath] = useState<string | null>(null);
  const [diffSides, setDiffSides] = useState<SkillDiffSides | null>(null);
  const [checkedSkills, setCheckedSkills] = useState<Record<string, boolean>>({});
  const [targetAgentId, setTargetAgentId] = useState<string | null>(null);
  const [pendingTransfer, setPendingTransfer] = useState<PendingTransfer | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [copyDiffSkill, setCopyDiffSkill] = useState<string | null>(null);
  const [copyDiffFiles, setCopyDiffFiles] = useState<string[]>([]);
  const [copyDiffPath, setCopyDiffPath] = useState<string | null>(null);
  const [copyDiffSides, setCopyDiffSides] = useState<SkillDiffSides | null>(null);

  const refresh = useCallback(
    async (query: string) => {
      const result = await invoke<SkillPage>("scan_skills", { nameQuery: query });
      setPage(result);
      onError(null);
      return result;
    },
    [onError],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const result = await invoke<SkillPage>("scan_skills", { nameQuery: "" });
        if (!cancelled) {
          setPage(result);
          onError(null);
        }
      } catch (e) {
        if (!cancelled) {
          onError(e instanceof Error ? e.message : String(e));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [onError]);

  useEffect(() => {
    if (!page) {
      return;
    }
    setFolded((prev) => {
      const next = { ...prev };
      for (const agent of page.agents) {
        for (const slot of agent.slots) {
          for (const group of slot.groups) {
            const key = `${agent.id}|${slot.path}|${group.source}`;
            if (!(key in next)) {
              next[key] = group.foldedByDefault;
            }
          }
        }
      }
      return next;
    });
  }, [page]);

  const selectedAgent =
    page?.agents.find((agent) => agent.id === selectedAgentId) ??
    page?.agents[0] ??
    null;

  useEffect(() => {
    if (!selectedAgent) {
      setSelectedAgentId(null);
      setSelectedSlotPath(null);
      return;
    }
    if (selectedAgentId !== selectedAgent.id) {
      setSelectedAgentId(selectedAgent.id);
    }
    if (selectedAgent.slots.length === 1) {
      setSelectedSlotPath(selectedAgent.slots[0].path);
      return;
    }
    if (
      !selectedSlotPath ||
      !selectedAgent.slots.some((slot) => slot.path === selectedSlotPath)
    ) {
      setSelectedSlotPath(selectedAgent.slots[0]?.path ?? null);
    }
  }, [selectedAgent, selectedAgentId, selectedSlotPath]);

  const selectedSlot =
    selectedAgent?.slots.find((slot) => slot.path === selectedSlotPath) ??
    selectedAgent?.slots[0] ??
    null;

  useEffect(() => {
    setSelectedSkill(null);
    setCheckedSkills({});
    setTargetAgentId(null);
    setPendingTransfer(null);
    setPendingDelete(null);
    setCopyDiffSkill(null);
    setCopyDiffFiles([]);
    setCopyDiffPath(null);
    setCopyDiffSides(null);
  }, [selectedAgentId, selectedSlotPath]);

  const otherTargets: OtherAgentTarget[] = useMemo(
    () =>
      (page?.agents ?? [])
        .filter((agent) => agent.id !== selectedAgent?.id)
        .flatMap((agent) => {
          const slotPath = firstWritableSlot(agent);
          return slotPath ? [{ agent, slotPath }] : [];
        }),
    [page, selectedAgent?.id],
  );

  useEffect(() => {
    if (otherTargets.length === 1) {
      const onlyId = otherTargets[0].agent.id;
      setTargetAgentId((prev) => (prev === onlyId ? prev : onlyId));
      return;
    }
    if (
      targetAgentId &&
      !otherTargets.some((target) => target.agent.id === targetAgentId)
    ) {
      setTargetAgentId(null);
    }
  }, [otherTargets, targetAgentId]);

  useEffect(() => {
    if (!pendingTransfer || !copyDiffSkill || !selectedSlot) {
      setCopyDiffFiles([]);
      setCopyDiffPath(null);
      setCopyDiffSides(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const files = await invoke<string[]>("list_skill_copy_diff_files", {
          sourceSlot: selectedSlot.path,
          targetSlot: pendingTransfer.targetSlot,
          skillName: copyDiffSkill,
        });
        if (cancelled) {
          return;
        }
        setCopyDiffFiles(files);
        setCopyDiffPath(null);
        setCopyDiffSides(null);
        onError(null);
      } catch (e) {
        if (!cancelled) {
          setCopyDiffFiles([]);
          setCopyDiffPath(null);
          setCopyDiffSides(null);
          onError(e instanceof Error ? e.message : String(e));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pendingTransfer, copyDiffSkill, selectedSlot, onError]);

  useEffect(() => {
    if (!selectedSkill || !page) {
      return;
    }
    const checks: Record<string, boolean> = {};
    for (const agent of page.agents) {
      checks[agent.id] = selectedSkill.skill.expectedAgents.includes(agent.id);
    }
    setExpectedAgents(checks);
    setExpectedMachinesText(selectedSkill.skill.expectedMachines.join(", "));
  }, [selectedSkill, page]);

  useEffect(() => {
    if (!selectedSkill || selectedSkill.source !== "modified" || !selectedSlot) {
      setDiffFiles([]);
      setSelectedDiffPath(null);
      setDiffSides(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const files = await invoke<string[]>("list_skill_diff_files", {
          slotPath: selectedSlot.path,
          skillName: selectedSkill.skill.name,
        });
        if (cancelled) {
          return;
        }
        setDiffFiles(files);
        setSelectedDiffPath(null);
        setDiffSides(null);
        onError(null);
      } catch (e) {
        if (!cancelled) {
          setDiffFiles([]);
          setSelectedDiffPath(null);
          setDiffSides(null);
          onError(e instanceof Error ? e.message : String(e));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedSkill, selectedSlot, onError]);

  function openSkill(skill: SkillEntry, source: string) {
    setSelectedSkill({ skill, source });
    setSelectedDiffPath(null);
    setDiffSides(null);
    if (source === "localOnly" && selectedAgent) {
      const checks: Record<string, boolean> = {};
      for (const agent of page?.agents ?? []) {
        checks[agent.id] = agent.id === selectedAgent.id;
      }
      setImportAgents(checks);
    }
  }

  async function openDiffFile(relativePath: string) {
    if (!selectedSkill || !selectedSlot) {
      return;
    }
    try {
      const sides = await invoke<SkillDiffSides>("read_skill_diff_file", {
        slotPath: selectedSlot.path,
        skillName: selectedSkill.skill.name,
        relativePath,
      });
      setSelectedDiffPath(relativePath);
      setDiffSides(sides);
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  }

  async function selectAgent(agent: AgentScan) {
    setSelectedAgentId(agent.id);
    if (agent.slots.length === 1) {
      setSelectedSlotPath(agent.slots[0].path);
    } else if (agent.slots[0]) {
      setSelectedSlotPath(agent.slots[0].path);
    }
  }

  async function applyFilter(query: string) {
    setNameQuery(query);
    try {
      await refresh(query);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  }

  async function register(registration: {
    id: string;
    displayName: string;
    slotPath: string;
    writable: boolean;
  }) {
    if (busy) {
      return;
    }
    setBusy(true);
    try {
      await invoke("register_agent", { registration });
      const result = await refresh(nameQuery);
      const registered = result.agents.find((agent) => agent.id === registration.id);
      if (registered) {
        await selectAgent(registered);
      }
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function registerOffer(offer: PresetOffer) {
    await register({
      id: offer.id,
      displayName: offer.displayName,
      slotPath: offer.slotPath,
      writable: offer.writable,
    });
  }

  async function registerCustom(event: FormEvent) {
    event.preventDefault();
    const displayName = custom.displayName.trim();
    const slotPath = custom.slotPath.trim();
    if (!displayName || !slotPath) {
      onError("请填写显示名和目录");
      return;
    }
    const id = `custom-${Date.now()}`;
    await register({
      id,
      displayName,
      slotPath,
      writable: custom.writable,
    });
    setCustom(emptyCustom());
  }

  async function importSelected() {
    if (!selectedSkill || !selectedSlot || busy) {
      return;
    }
    const agentIds = Object.entries(importAgents)
      .filter(([, checked]) => checked)
      .map(([id]) => id);
    if (agentIds.length === 0) {
      onError("请至少勾选一个 Agent");
      return;
    }
    setBusy(true);
    try {
      await invoke("import_skill", {
        slotPath: selectedSlot.path,
        skillName: selectedSkill.skill.name,
        agentIds,
      });
      const result = await refresh(nameQuery);
      const refreshed = findSkill(result, selectedAgent?.id ?? "", selectedSlot.path, selectedSkill.skill.name);
      if (refreshed) {
        setSelectedSkill(refreshed);
      }
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function saveExpected() {
    if (!selectedSkill || busy) {
      return;
    }
    const agentIds = Object.entries(expectedAgents)
      .filter(([, checked]) => checked)
      .map(([id]) => id);
    const machines = expectedMachinesText
      .split(/[,，]/)
      .map((m) => m.trim())
      .filter((m) => m.length > 0);
    setBusy(true);
    try {
      await invoke("set_expected_install", {
        skillName: selectedSkill.skill.name,
        agentIds,
        machines,
      });
      const result = await refresh(nameQuery);
      const refreshed = findSkill(
        result,
        selectedAgent?.id ?? "",
        selectedSlot?.path ?? "",
        selectedSkill.skill.name,
      );
      if (refreshed) {
        setSelectedSkill(refreshed);
      } else {
        setSelectedSkill(null);
      }
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function installSelected() {
    if (!selectedSkill || !selectedSlot || busy) {
      return;
    }
    setBusy(true);
    try {
      await invoke("install_skill", {
        slotPath: selectedSlot.path,
        skillName: selectedSkill.skill.name,
      });
      const result = await refresh(nameQuery);
      const refreshed = findSkill(
        result,
        selectedAgent?.id ?? "",
        selectedSlot.path,
        selectedSkill.skill.name,
      );
      if (refreshed) {
        setSelectedSkill(refreshed);
      }
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function overwriteSelected() {
    if (!selectedSkill || !selectedSlot || busy) {
      return;
    }
    setBusy(true);
    try {
      await invoke("overwrite_from_library", {
        slotPath: selectedSlot.path,
        skillName: selectedSkill.skill.name,
      });
      const result = await refresh(nameQuery);
      const refreshed = findSkill(
        result,
        selectedAgent?.id ?? "",
        selectedSlot.path,
        selectedSkill.skill.name,
      );
      if (refreshed) {
        setSelectedSkill(refreshed);
      }
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function adoptSelected() {
    if (!selectedSkill || !selectedSlot || busy) {
      return;
    }
    setBusy(true);
    try {
      await invoke("adopt_from_slot", {
        slotPath: selectedSlot.path,
        skillName: selectedSkill.skill.name,
      });
      const result = await refresh(nameQuery);
      const refreshed = findSkill(
        result,
        selectedAgent?.id ?? "",
        selectedSlot.path,
        selectedSkill.skill.name,
      );
      if (refreshed) {
        setSelectedSkill(refreshed);
      }
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const checkedNames = Object.entries(checkedSkills)
    .filter(([, checked]) => checked)
    .map(([name]) => name);

  const resolvedTarget =
    otherTargets.length === 1
      ? otherTargets[0]
      : otherTargets.find((target) => target.agent.id === targetAgentId) ?? null;

  function toggleChecked(name: string, checked: boolean) {
    setCheckedSkills((prev) => ({ ...prev, [name]: checked }));
    setPendingDelete(null);
  }

  async function beginDelete() {
    if (!selectedSlot || busy || checkedNames.length === 0 || !selectedSlot.writable) {
      return;
    }
    setBusy(true);
    try {
      const preview = await invoke<DeleteSkillsPreview>("preview_delete_slot_skills", {
        slotPath: selectedSlot.path,
        skillNames: checkedNames,
      });
      setPendingDelete({
        skillNames: checkedNames,
        preview,
        alsoDeleteLibrary: false,
      });
      setPendingTransfer(null);
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function confirmDelete() {
    if (!selectedSlot || !pendingDelete || busy) {
      return;
    }
    const singleName =
      pendingDelete.skillNames.length === 1 ? pendingDelete.skillNames[0] : null;
    const singleInLibrary = singleName
      ? (selectedSlot.groups
          .flatMap((group) => group.skills)
          .find((skill) => skill.name === singleName)?.inLibrary ?? false)
      : false;
    const alsoDeleteLibrary =
      pendingDelete.alsoDeleteLibrary && singleInLibrary && singleName !== null;
    setBusy(true);
    try {
      await invoke("delete_slot_skills", {
        slotPath: selectedSlot.path,
        skillNames: pendingDelete.skillNames,
        alsoDeleteLibrary,
      });
      setPendingDelete(null);
      setCheckedSkills({});
      setSelectedSkill(null);
      await refresh(nameQuery);
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function openCopyDiffFile(relativePath: string) {
    if (!pendingTransfer || !copyDiffSkill || !selectedSlot) {
      return;
    }
    try {
      const sides = await invoke<SkillDiffSides>("read_skill_copy_diff_file", {
        sourceSlot: selectedSlot.path,
        targetSlot: pendingTransfer.targetSlot,
        skillName: copyDiffSkill,
        relativePath,
      });
      setCopyDiffPath(relativePath);
      setCopyDiffSides(sides);
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  }

  async function runTransfer(mode: "copy" | "migrate") {
    if (!selectedSlot || busy || checkedNames.length === 0) {
      return;
    }
    if (!resolvedTarget) {
      onError(otherTargets.length === 0 ? "没有可写入的其他 Agent" : "请先选择目标 Agent");
      return;
    }
    setBusy(true);
    try {
      const command = mode === "copy" ? "copy_skills" : "migrate_skills";
      const result = await invoke<CopySkillsResult>(command, {
        sourceSlot: selectedSlot.path,
        skillNames: checkedNames,
        targetSlot: resolvedTarget.slotPath,
      });
      if (result.needsConfirm.length > 0) {
        setPendingTransfer({
          mode,
          targetSlot: resolvedTarget.slotPath,
          targetLabel: resolvedTarget.agent.displayName,
          skillNames: checkedNames,
          needsConfirm: result.needsConfirm,
        });
        setCopyDiffSkill(result.needsConfirm[0] ?? null);
        setCopyDiffPath(null);
        setCopyDiffSides(null);
        onError(null);
        return;
      }
      setPendingTransfer(null);
      setCheckedSkills({});
      await refresh(nameQuery);
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function confirmCopyOverwrite() {
    if (!selectedSlot || !pendingTransfer || busy) {
      return;
    }
    setBusy(true);
    try {
      await invoke("copy_skills_overwrite", {
        sourceSlot: selectedSlot.path,
        skillNames: pendingTransfer.needsConfirm,
        targetSlot: pendingTransfer.targetSlot,
      });
      if (pendingTransfer.mode === "migrate") {
        const result = await invoke<CopySkillsResult>("migrate_skills", {
          sourceSlot: selectedSlot.path,
          skillNames: pendingTransfer.skillNames,
          targetSlot: pendingTransfer.targetSlot,
        });
        if (result.needsConfirm.length > 0) {
          setPendingTransfer({
            ...pendingTransfer,
            needsConfirm: result.needsConfirm,
          });
          setCopyDiffSkill(result.needsConfirm[0] ?? null);
          onError(null);
          return;
        }
      }
      setPendingTransfer(null);
      setCopyDiffSkill(null);
      setCheckedSkills({});
      await refresh(nameQuery);
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const registeredIds = new Set(page?.agents.map((agent) => agent.id) ?? []);
  const offers = (page?.presetOffers ?? []).filter((offer) => !registeredIds.has(offer.id));
  const copyButtonLabel =
    otherTargets.length === 1
      ? `复制到 ${otherTargets[0].agent.displayName}`
      : "复制";
  const migrateButtonLabel =
    otherTargets.length === 1
      ? `迁移到 ${otherTargets[0].agent.displayName}`
      : "迁移";

  return (
    <div className="skills-page">
      <aside className="skills-sidebar">
        <h2 className="skills-heading">已登记 Agent</h2>
        {(page?.agents.length ?? 0) === 0 ? (
          <p className="empty">还没有登记 Agent</p>
        ) : (
          <ul className="agent-list">
            {page!.agents.map((agent) => {
              const active = selectedAgent?.id === agent.id;
              return (
                <li key={agent.id} className="agent-item">
                  <button
                    type="button"
                    className={active ? "agent-row selected" : "agent-row"}
                    onClick={() => void selectAgent(agent)}
                  >
                    <span className="agent-name">{agent.displayName}</span>
                    {agent.alsoReadsNote ? (
                      <span className="agent-note">{agent.alsoReadsNote}</span>
                    ) : null}
                  </button>
                  {agent.slots.length > 1 ? (
                    <ul className="slot-list">
                      {agent.slots.map((slot) => (
                        <li key={slot.path}>
                          <button
                            type="button"
                            className={
                              active && selectedSlot?.path === slot.path
                                ? "slot-row selected"
                                : "slot-row"
                            }
                            onClick={() => {
                              setSelectedAgentId(agent.id);
                              setSelectedSlotPath(slot.path);
                            }}
                          >
                            {slot.path}
                            {slot.writable ? "" : " · 只读"}
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}

        {offers.length > 0 ? (
          <section className="preset-offers">
            <h2 className="skills-heading">预置建议</h2>
            <ul className="offer-list">
              {offers.map((offer) => (
                <li key={offer.id}>
                  <button
                    type="button"
                    className="offer-row"
                    disabled={busy}
                    onClick={() => void registerOffer(offer)}
                  >
                    登记 {offer.displayName}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <form className="custom-register" onSubmit={(event) => void registerCustom(event)}>
          <h2 className="skills-heading">登记自定义 Agent</h2>
          <label>
            显示名
            <input
              value={custom.displayName}
              onChange={(event) => setCustom({ ...custom, displayName: event.target.value })}
            />
          </label>
          <label>
            目录
            <input
              value={custom.slotPath}
              placeholder="槽位绝对路径"
              onChange={(event) => setCustom({ ...custom, slotPath: event.target.value })}
            />
          </label>
          <fieldset className="manage-mode">
            <legend>管理方式</legend>
            <label>
              <input
                type="radio"
                name="manage"
                checked={custom.writable}
                onChange={() => setCustom({ ...custom, writable: true })}
              />
              可管理
            </label>
            <label>
              <input
                type="radio"
                name="manage"
                checked={!custom.writable}
                onChange={() => setCustom({ ...custom, writable: false })}
              />
              只读
            </label>
          </fieldset>
          <button type="submit" disabled={busy}>
            登记
          </button>
        </form>
      </aside>

      <section className="skills-main">
        {selectedSlot ? (
          <>
            <div className="skills-toolbar">
              <div className="slot-path" title={selectedSlot.path}>
                {selectedSlot.path}
                {selectedSlot.writable ? "" : " · 只读"}
              </div>
              <label className="name-filter">
                按名称过滤
                <input
                  value={nameQuery}
                  onChange={(event) => void applyFilter(event.target.value)}
                  placeholder="技能目录名"
                />
              </label>
            </div>
            {selectedSlot.writable || otherTargets.length > 0 ? (
              <div className="transfer-toolbar">
                {otherTargets.length > 1 ? (
                  <label className="transfer-target">
                    目标 Agent
                    <select
                      value={targetAgentId ?? ""}
                      onChange={(event) => setTargetAgentId(event.target.value || null)}
                    >
                      <option value="">请选择</option>
                      {otherTargets.map((target) => (
                        <option key={target.agent.id} value={target.agent.id}>
                          {target.agent.displayName}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                {otherTargets.length > 0 ? (
                  <>
                    <button
                      type="button"
                      disabled={busy || checkedNames.length === 0}
                      onClick={() => void runTransfer("copy")}
                    >
                      {copyButtonLabel}
                    </button>
                    <button
                      type="button"
                      disabled={busy || checkedNames.length === 0 || !selectedSlot.writable}
                      onClick={() => void runTransfer("migrate")}
                    >
                      {migrateButtonLabel}
                    </button>
                  </>
                ) : null}
                {selectedSlot.writable ? (
                  <button
                    type="button"
                    disabled={busy || checkedNames.length === 0}
                    onClick={() => void beginDelete()}
                  >
                    删除
                  </button>
                ) : null}
                {checkedNames.length > 0 ? (
                  <span className="transfer-count">已选 {checkedNames.length}</span>
                ) : null}
              </div>
            ) : null}
            {selectedAgent?.alsoReadsNote ? (
              <p className="also-reads">{selectedAgent.alsoReadsNote}</p>
            ) : null}
            {selectedSlot.groups.map((group) => {
              const key = `${selectedAgent?.id ?? ""}|${selectedSlot.path}|${group.source}`;
              const isFolded = folded[key] ?? group.foldedByDefault;
              return (
                <div key={group.source} className="skill-group">
                  <button
                    type="button"
                    className="group-toggle"
                    onClick={() => setFolded({ ...folded, [key]: !isFolded })}
                  >
                    {isFolded ? "▸" : "▾"} {sourceLabel(group.source)}（{group.skills.length}）
                  </button>
                  {!isFolded ? (
                    group.skills.length === 0 ? (
                      <p className="empty">没有匹配的 skill</p>
                    ) : (
                      <ul className="skill-list">
                        {group.skills.map((skill) => {
                          const active = selectedSkill?.skill.name === skill.name;
                          const canSelect = group.source !== "notInstalled";
                          const showCheck =
                            canSelect &&
                            (otherTargets.length > 0 || selectedSlot.writable);
                          return (
                            <li key={skill.name} className="skill-row">
                              {showCheck ? (
                                <label className="skill-check">
                                  <input
                                    type="checkbox"
                                    checked={checkedSkills[skill.name] ?? false}
                                    onChange={(event) =>
                                      toggleChecked(skill.name, event.target.checked)
                                    }
                                  />
                                </label>
                              ) : null}
                              <button
                                type="button"
                                className={active ? "skill-select selected" : "skill-select"}
                                onClick={() => openSkill(skill, group.source)}
                              >
                                <span className="skill-name">{skill.name}</span>
                                {skill.alsoReadCollision ? (
                                  <span className="collision-mark">同名也会被读取</span>
                                ) : null}
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )
                  ) : null}
                </div>
              );
            })}

            {pendingDelete ? (
              <section className="skill-detail">
                <h2 className="skills-heading">确认删除</h2>
                <p className="skill-detail-source">
                  将从当前槽位删除：{pendingDelete.skillNames.join("、")}
                </p>
                {pendingDelete.preview.warnings.length > 0 ? (
                  <ul className="delete-warnings">
                    {pendingDelete.preview.warnings.map((warning) => (
                      <li key={warning}>{warning}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="hint">库里的正文默认保留，除非下方勾选同时从库删除。</p>
                )}
                {pendingDelete.skillNames.length === 1 &&
                (selectedSlot.groups
                  .flatMap((group) => group.skills)
                  .find((skill) => skill.name === pendingDelete.skillNames[0])?.inLibrary ??
                  false) ? (
                  <label className="also-delete-library">
                    <input
                      type="checkbox"
                      checked={pendingDelete.alsoDeleteLibrary}
                      onChange={(event) =>
                        setPendingDelete({
                          ...pendingDelete,
                          alsoDeleteLibrary: event.target.checked,
                        })
                      }
                    />
                    同时从库删除
                  </label>
                ) : null}
                <div className="diff-actions">
                  <button type="button" disabled={busy} onClick={() => void confirmDelete()}>
                    确认删除
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setPendingDelete(null)}
                  >
                    取消
                  </button>
                </div>
              </section>
            ) : null}

            {pendingTransfer ? (
              <section className="skill-detail">
                <h2 className="skills-heading">目标已有不同内容</h2>
                <p className="skill-detail-source">
                  {pendingTransfer.mode === "migrate" ? "迁移" : "复制"}到{" "}
                  {pendingTransfer.targetLabel} 前需确认覆盖；确认前不会覆盖目标。
                </p>
                <div className="skill-detail-block skill-diff-block">
                  <h3 className="skills-subheading">待确认</h3>
                  <ul className="diff-file-list">
                    {pendingTransfer.needsConfirm.map((name) => (
                      <li key={name}>
                        <button
                          type="button"
                          className={
                            copyDiffSkill === name ? "diff-file-row selected" : "diff-file-row"
                          }
                          onClick={() => {
                            setCopyDiffSkill(name);
                            setCopyDiffPath(null);
                            setCopyDiffSides(null);
                          }}
                        >
                          {name}
                        </button>
                      </li>
                    ))}
                  </ul>
                  {copyDiffSkill ? (
                    <>
                      <h3 className="skills-subheading">有差异的文件 · {copyDiffSkill}</h3>
                      {copyDiffFiles.length === 0 ? (
                        <p className="hint">没有哈希不同的文件</p>
                      ) : (
                        <ul className="diff-file-list">
                          {copyDiffFiles.map((path) => (
                            <li key={path}>
                              <button
                                type="button"
                                className={
                                  copyDiffPath === path
                                    ? "diff-file-row selected"
                                    : "diff-file-row"
                                }
                                onClick={() => void openCopyDiffFile(path)}
                              >
                                {path}
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                      {copyDiffSides ? (
                        <div className="diff-panels">
                          <div className="diff-panel">
                            <h4 className="diff-panel-title">来源</h4>
                            <pre className="diff-panel-body">{copyDiffSides.libraryText}</pre>
                          </div>
                          <div className="diff-panel">
                            <h4 className="diff-panel-title">目标</h4>
                            <pre className="diff-panel-body">{copyDiffSides.slotText}</pre>
                          </div>
                        </div>
                      ) : null}
                    </>
                  ) : null}
                  <div className="diff-actions">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void confirmCopyOverwrite()}
                    >
                      确认覆盖
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setPendingTransfer(null);
                        setCopyDiffSkill(null);
                      }}
                    >
                      取消
                    </button>
                  </div>
                </div>
              </section>
            ) : null}

            {selectedSkill ? (
              <section className="skill-detail">
                <h2 className="skills-heading">{selectedSkill.skill.name}</h2>
                <p className="skill-detail-source">
                  当前状态：{sourceLabel(selectedSkill.source)}
                </p>

                {selectedSkill.source === "localOnly" ? (
                  <div className="skill-detail-block">
                    <h3 className="skills-subheading">收入库</h3>
                    <p className="hint">勾选期望安装到哪些已登记 Agent（当前 Agent 默认勾上）</p>
                    <ul className="agent-check-list">
                      {(page?.agents ?? []).map((agent) => (
                        <li key={agent.id}>
                          <label>
                            <input
                              type="checkbox"
                              checked={importAgents[agent.id] ?? false}
                              onChange={(event) =>
                                setImportAgents({
                                  ...importAgents,
                                  [agent.id]: event.target.checked,
                                })
                              }
                            />
                            {agent.displayName}
                          </label>
                        </li>
                      ))}
                    </ul>
                    <button type="button" disabled={busy} onClick={() => void importSelected()}>
                      收入库
                    </button>
                  </div>
                ) : null}

                {selectedSkill.skill.inLibrary ? (
                  <div className="skill-detail-block">
                    <h3 className="skills-subheading">期望安装</h3>
                    <p className="hint">只写 Agent 与可选机器名，不含绝对路径。机器名留空表示每台登记了该 Agent 的电脑都算。</p>
                    <ul className="agent-check-list">
                      {(page?.agents ?? []).map((agent) => (
                        <li key={agent.id}>
                          <label>
                            <input
                              type="checkbox"
                              checked={expectedAgents[agent.id] ?? false}
                              onChange={(event) =>
                                setExpectedAgents({
                                  ...expectedAgents,
                                  [agent.id]: event.target.checked,
                                })
                              }
                            />
                            {agent.displayName}
                          </label>
                        </li>
                      ))}
                    </ul>
                    <label className="machines-field">
                      机器名（可选，逗号分隔）
                      <input
                        value={expectedMachinesText}
                        onChange={(event) => setExpectedMachinesText(event.target.value)}
                        placeholder="留空 = 所有机器"
                      />
                    </label>
                    <button type="button" disabled={busy} onClick={() => void saveExpected()}>
                      保存期望安装
                    </button>
                  </div>
                ) : null}

                {selectedSkill.source === "notInstalled" && selectedSlot.writable ? (
                  <div className="skill-detail-block">
                    <button type="button" disabled={busy} onClick={() => void installSelected()}>
                      安装到当前槽位
                    </button>
                  </div>
                ) : null}

                {selectedSkill.source === "modified" ? (
                  <div className="skill-detail-block skill-diff-block">
                    <h3 className="skills-subheading">有改动的文件</h3>
                    {diffFiles.length === 0 ? (
                      <p className="hint">没有哈希不同的文件</p>
                    ) : (
                      <ul className="diff-file-list">
                        {diffFiles.map((path) => (
                          <li key={path}>
                            <button
                              type="button"
                              className={
                                selectedDiffPath === path
                                  ? "diff-file-row selected"
                                  : "diff-file-row"
                              }
                              onClick={() => void openDiffFile(path)}
                            >
                              {path}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    {diffSides ? (
                      <div className="diff-panels">
                        <div className="diff-panel">
                          <h4 className="diff-panel-title">库</h4>
                          <pre className="diff-panel-body">{diffSides.libraryText}</pre>
                        </div>
                        <div className="diff-panel">
                          <h4 className="diff-panel-title">槽位</h4>
                          <pre className="diff-panel-body">{diffSides.slotText}</pre>
                        </div>
                      </div>
                    ) : null}
                    <div className="diff-actions">
                      <button
                        type="button"
                        disabled={busy || !selectedSlot.writable}
                        onClick={() => void overwriteSelected()}
                      >
                        用库覆盖
                      </button>
                      <button type="button" disabled={busy} onClick={() => void adoptSelected()}>
                        采纳
                      </button>
                    </div>
                  </div>
                ) : null}
              </section>
            ) : null}
          </>
        ) : (
          <p className="empty">登记 Agent 后可扫描其槽位</p>
        )}
      </section>
    </div>
  );
}

function findSkill(
  page: SkillPage,
  agentId: string,
  slotPath: string,
  skillName: string,
): SelectedSkill | null {
  const agent = page.agents.find((a) => a.id === agentId);
  const slot = agent?.slots.find((s) => s.path === slotPath) ?? agent?.slots[0];
  if (!slot) {
    return null;
  }
  for (const group of slot.groups) {
    const skill = group.skills.find((s) => s.name === skillName);
    if (skill) {
      return { skill, source: group.source };
    }
  }
  return null;
}
