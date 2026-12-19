export function partitionLibraryInstallRows<
  T extends { name: string; secretsMissing?: boolean },
>(rows: T[]): { installable: T[]; blocked: T[] } {
  const installable: T[] = [];
  const blocked: T[] = [];
  for (const row of rows) {
    if (row.secretsMissing) {
      blocked.push(row);
    } else {
      installable.push(row);
    }
  }
  return { installable, blocked };
}

export function libraryInstallSecretsError(blockedNames: string[]): string {
  return `这些 MCP 还缺本机密钥，不能安装：${blockedNames.join("、")}。先在详情里填写密钥。`;
}
