/** Case-insensitive substring on a name and an optional description. Empty query matches all. */
export function matchesNameQuery(name: string, extra: string, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) {
    return true;
  }
  return (
    name.toLowerCase().includes(needle) || extra.toLowerCase().includes(needle)
  );
}

/** Why a row matched the current search, for the list. */
export function nameQueryMatchReason(
  name: string,
  extra: string,
  query: string,
): string | null {
  const needle = query.trim().toLowerCase();
  if (!needle) {
    return null;
  }
  const nameHit = name.toLowerCase().includes(needle);
  const extraHit = extra.toLowerCase().includes(needle);
  if (nameHit && extraHit) {
    return "名称和说明都匹配";
  }
  if (nameHit) {
    return "名称匹配";
  }
  if (extraHit) {
    return "说明匹配";
  }
  return null;
}
