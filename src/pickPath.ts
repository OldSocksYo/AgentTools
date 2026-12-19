import { open, save } from "@tauri-apps/plugin-dialog";

/** Native folder picker; returns absolute path or null if cancelled. */
export async function pickDirectory(title: string): Promise<string | null> {
  const selected = await open({
    directory: true,
    multiple: false,
    title,
  });
  if (typeof selected === "string" && selected.length > 0) {
    return selected;
  }
  return null;
}

/** Native file picker for MCP config files; returns absolute path or null. */
export async function pickMcpConfigFile(title: string): Promise<string | null> {
  const selected = await open({
    multiple: false,
    title,
    filters: [
      { name: "MCP 配置", extensions: ["json", "toml"] },
      { name: "全部文件", extensions: ["*"] },
    ],
  });
  if (typeof selected === "string" && selected.length > 0) {
    return selected;
  }
  return null;
}

/** Native file picker for a skill zip; returns absolute path or null. */
export async function pickSkillZipFile(title: string): Promise<string | null> {
  const selected = await open({
    multiple: false,
    title,
    filters: [
      { name: "Skill zip", extensions: ["zip"] },
      { name: "全部文件", extensions: ["*"] },
    ],
  });
  if (typeof selected === "string" && selected.length > 0) {
    return selected;
  }
  return null;
}

/** Native save dialog for a skill zip; returns absolute path or null. */
export async function pickSaveSkillZip(
  title: string,
  defaultName: string,
): Promise<string | null> {
  const selected = await save({
    title,
    defaultPath: defaultName,
    filters: [{ name: "Skill zip", extensions: ["zip"] }],
  });
  if (typeof selected === "string" && selected.length > 0) {
    return selected;
  }
  return null;
}

/** Native file picker for peer skill lock JSON; returns absolute path or null. */
export async function pickSkillLockFile(title: string): Promise<string | null> {
  const selected = await open({
    multiple: false,
    title,
    filters: [
      { name: "Skill 锁", extensions: ["json"] },
      { name: "全部文件", extensions: ["*"] },
    ],
  });
  if (typeof selected === "string" && selected.length > 0) {
    return selected;
  }
  return null;
}
