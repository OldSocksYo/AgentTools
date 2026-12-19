/** Copy for list panes: loading must not look like an empty library. */
export function listEmptyKind(opts: {
  loading: boolean;
  itemCount: number;
  visibleCount: number;
  registeredCount: number;
  kind: "skill-library" | "mcp-library" | "skill-agent" | "mcp-client";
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
  if (opts.kind === "skill-library" || opts.kind === "mcp-library") {
    if (opts.registeredCount === 0) {
      return "no-agents";
    }
    return "empty-library";
  }
  return "empty-slot";
}

export function listEmptyCopy(
  kind: ReturnType<typeof listEmptyKind>,
  page: "skill" | "mcp",
): { title: string; sub?: string; action?: string } | null {
  if (!kind) {
    return null;
  }
  if (kind === "loading") {
    return { title: "读取中…" };
  }
  if (kind === "no-match") {
    return {
      title: page === "skill" ? "没有匹配的 skill。试试清空搜索或换筛选。" : "没有匹配的 MCP。试试清空搜索或换筛选。",
    };
  }
  if (kind === "no-agents") {
    return page === "skill"
      ? {
          title: "尚未登记 Agent。",
          sub: "先登记这台电脑上的 Agent，才能对照安装状态。库里的 skill 仍会列在这里。",
          action: "去设置登记 Agent",
        }
      : {
          title: "尚未登记客户端。",
          sub: "先登记 MCP 客户端，才能对照安装状态。库里的 server 仍会列在这里。",
          action: "去设置登记客户端",
        };
  }
  if (kind === "empty-library") {
    return page === "skill"
      ? {
          title: "库里还没有 skill。",
          sub: "从某个 Agent 保存到技能库，或导入文件夹 / 新建一份。",
          action: "新建 skill",
        }
      : {
          title: "库里还没有 MCP。",
          sub: "先登记客户端，再把客户端上的定义保存到 MCP 库。",
        };
  }
  return {
    title: page === "skill" ? "这个 Agent 里还没有 skill。" : "这个客户端还没有 MCP。",
  };
}
