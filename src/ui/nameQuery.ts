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
