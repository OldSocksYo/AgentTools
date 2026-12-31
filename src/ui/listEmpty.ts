/** Copy for list panes: loading must not look like an empty library. */
export function listEmptyKind(opts: {
  loading: boolean;
  itemCount: number;
  visibleCount: number;
  registeredCount: number;
  kind: "skill-library" | "skill-agent";
}): "loading" | "no-agents" | "empty-library" | "no-match" | "empty-slot" | null {
  if (opts.loading) {
    return "loading";
  }
  if (opts.visibleCount > 0) {
    return null;
  }
  if (opts.itemCount > 0) {
    return "no-match";
  }
  if (opts.kind === "skill-library") {
    if (opts.registeredCount === 0) {
      return "no-agents";
    }
    return "empty-library";
  }
  return "empty-slot";
}

export function listEmptyCopy(
  kind: ReturnType<typeof listEmptyKind>,
): { title: string; sub?: string; action?: string } | null {
  if (!kind) {
    return null;
  }
  if (kind === "loading") {
    return { title: "读取中…" };
  }
  if (kind === "no-match") {
    return {
      title: "没有匹配的 skill。试试清空搜索或换筛选。",
    };
  }
  if (kind === "no-agents") {
    return {
      title: "尚未登记 Agent。",
      sub: "先登记这台电脑上的 Agent，才能对照安装状态。库里的 skill 仍会列在这里。",
      action: "去设置登记 Agent",
    };
  }
  if (kind === "empty-library") {
    return {
      title: "库里还没有 skill。",
      sub: "从某个 Agent 保存到技能库，或新建一份。",
      action: "新建 skill",
    };
  }
  return {
    title: "这个 Agent 里还没有 skill。",
  };
}
