/** Split a filesystem path into non-empty segments (accepts `\` or `/`). */
export function pathParts(path: string): string[] {
  return path.replace(/\\/g, "/").split("/").filter(Boolean);
}

/**
 * Compact display for one path. Keeps the last `segments` parts (default 2).
 * Prefer {@link shortPaths} when several paths appear together so tails stay unique.
 */
export function shortPath(path: string, segments = 2): string {
  const parts = pathParts(path);
  if (parts.length === 0) {
    return path;
  }
  if (parts.length <= segments) {
    return path;
  }
  return `…/${parts.slice(-segments).join("/")}`;
}

/**
 * Short labels for a set of paths: start with `minSegments` trailing parts and
 * grow until every path gets a distinct label (or the full path is shown).
 */
export function shortPaths(
  paths: Iterable<string>,
  minSegments = 2,
): Map<string, string> {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const path of paths) {
    if (!seen.has(path)) {
      seen.add(path);
      unique.push(path);
    }
  }

  const out = new Map<string, string>();
  if (unique.length === 0) {
    return out;
  }
  if (unique.length === 1) {
    out.set(unique[0], shortPath(unique[0], minSegments));
    return out;
  }

  const maxLen = Math.max(
    minSegments,
    ...unique.map((path) => pathParts(path).length),
  );

  for (let n = minSegments; n <= maxLen; n += 1) {
    const labels = unique.map((path) => ({
      path,
      label: shortPath(path, n),
    }));
    const owners = new Map<string, string>();
    let collision = false;
    for (const { path, label } of labels) {
      const prior = owners.get(label);
      if (prior !== undefined && prior !== path) {
        collision = true;
        break;
      }
      owners.set(label, path);
    }
    if (!collision) {
      for (const { path, label } of labels) {
        out.set(path, label);
      }
      return out;
    }
  }

  for (const path of unique) {
    out.set(path, path);
  }
  return out;
}
