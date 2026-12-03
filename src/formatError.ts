/** Strip Rust thiserror prefixes and keep the actionable Chinese/message body. */
export function formatInvokeError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const stripped = raw
    .replace(/^mcp error:\s*/i, "")
    .replace(/^skill error:\s*/i, "")
    .replace(/^io error:\s*/i, "读写失败：")
    .replace(/^sync network error:\s*/i, "同步网络错误：")
    .replace(/^git sync error:\s*/i, "Git 同步错误：")
    .replace(/^profile parse error:\s*/i, "本机档案无法解析：")
    .replace(/^profile write error:\s*/i, "本机档案无法写入：")
    .trim();
  return stripped || "操作失败";
}
