// Determines whether locally cached unsynced edits should override a server answer row.
export interface LocalPendingEntry<T> {
  patch: T;
  editedAt: number; // epoch ms
}

export function shouldApplyRecovered(
  localEditedAt: number | undefined,
  serverUpdatedAt: string | null | undefined,
): boolean {
  if (!localEditedAt || !Number.isFinite(localEditedAt)) return false;
  if (!serverUpdatedAt) return true;
  const serverMs = Date.parse(serverUpdatedAt);
  if (Number.isNaN(serverMs)) return true;
  return localEditedAt > serverMs;
}
