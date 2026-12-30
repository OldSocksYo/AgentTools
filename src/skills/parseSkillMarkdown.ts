export type ParsedSkillMd = {
  title: string | null;
  description: string | null;
  meta: { key: string; value: string }[];
  body: string;
};

const BLOCK_SCALAR = /^[>|][-+]?$/;

/** Read SKILL.md YAML frontmatter; folded `>` / `|` descriptions become plain text. */
export function parseSkillMarkdown(raw: string): ParsedSkillMd {
  const trimmed = raw.replace(/^\uFEFF/, "");
  if (!trimmed.startsWith("---")) {
    return { title: null, description: null, meta: [], body: trimmed.trim() };
  }
  const end = trimmed.indexOf("\n---", 3);
  if (end < 0) {
    return { title: null, description: null, meta: [], body: trimmed.trim() };
  }
  const front = trimmed.slice(3, end).replace(/^\r?\n/, "");
  const body = trimmed.slice(end + 4).replace(/^\r?\n/, "");
  let title: string | null = null;
  let description: string | null = null;
  const meta: { key: string; value: string }[] = [];
  const lines = front.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const match = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!match) {
      continue;
    }
    const key = match[1];
    let value = match[2].trim();
    if (BLOCK_SCALAR.test(value)) {
      const folded = value.startsWith(">");
      const parts: string[] = [];
      while (i + 1 < lines.length) {
        const next = lines[i + 1];
        if (next === "" || /^\s/.test(next)) {
          i += 1;
          parts.push(next.trim());
        } else {
          break;
        }
      }
      value = folded
        ? parts.filter((part) => part.length > 0).join(" ").trim()
        : parts.join("\n").trim();
    } else {
      value = value.replace(/^["']|["']$/g, "");
    }
    if (!value) {
      continue;
    }
    if (key === "name" || key === "title") {
      title = value;
    } else if (key === "description") {
      description = value;
    } else {
      meta.push({ key, value });
    }
  }
  return { title, description, meta, body: body.trim() };
}
