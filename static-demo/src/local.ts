/**
 * Per-visitor changes. Everything the demo lets a visitor change is kept here, in this browser's
 * localStorage, under one prefix. "Reset demo" removes the prefix; nothing leaves the browser.
 */
const PREFIX = "socket-rocket-demo:";

export function readLocal<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(PREFIX + key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function writeLocal(key: string, value: unknown) {
  try {
    window.localStorage.setItem(PREFIX + key, JSON.stringify(value));
    window.dispatchEvent(new Event("sr:local"));
  } catch {
    /* Private mode or a full store: the change simply is not kept. */
  }
}

export function resetLocal() {
  try {
    for (const k of Object.keys(window.localStorage)) if (k.startsWith(PREFIX)) window.localStorage.removeItem(k);
  } catch {
    /* nothing kept, nothing to remove */
  }
  window.dispatchEvent(new Event("sr:local"));
}
