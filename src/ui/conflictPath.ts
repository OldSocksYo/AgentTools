/** Git conflict paths are library-relative; Explorer needs an absolute path. */
export function resolveConflictRevealPath(libraryRoot: string, conflictPath: string): string {
  const raw = conflictPath.trim();
  if (!raw) {
    return raw;
  }
  if (/^[a-zA-Z]:[\\/]/.test(raw) || raw.startsWith("\\\\") || raw.startsWith("/")) {
    return raw;
  }
  const root = libraryRoot.replace(/[\\/]+$/, "");
  if (!root) {
    return raw;
  }
  const sep = root.includes("\\") ? "\\" : "/";
  const rel = raw.replace(/^[\\/]+/, "").replace(/[\\/]/g, sep);
  return `${root}${sep}${rel}`;
}
