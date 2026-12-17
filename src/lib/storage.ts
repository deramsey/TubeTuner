export function readLocal<T>(key: string, fallback: T): T {
  try {
    const value = window.localStorage.getItem(`tt:${key}`);
    return value ? JSON.parse(value) as T : fallback;
  } catch {
    return fallback;
  }
}

export function writeLocal(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(`tt:${key}`, JSON.stringify(value));
  } catch {
    // The app remains usable with in-memory state when storage is unavailable.
  }
}
