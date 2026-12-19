/** Remaining client ids after a conflict on `currentId`. Copy and migrate both continue. */
export function remainingCopyTargetIds(
  targetIds: string[],
  currentId: string,
): string[] {
  const index = targetIds.indexOf(currentId);
  if (index < 0) {
    return [];
  }
  return targetIds.slice(index + 1);
}
