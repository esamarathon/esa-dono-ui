// Defensive localStorage access: a broken or blocked store (private mode,
// disabled storage, quota) never throws, so a stored preference degrades to
// "not stored" instead of breaking the page.

/** The stored value, or null when unset or storage is broken. */
export function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Store a value; when storage is broken the choice holds for this visit only. */
export function writeStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Only the persistence is lost.
  }
}
