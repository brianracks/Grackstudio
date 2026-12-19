/**
 * Recovery for deploy-time stale chunks.
 *
 * Lazy views (BOM, 3D, floor plan, digitizer) are hashed Vite chunks. A tab
 * opened before a redeploy still holds the old index/manifest, so clicking a
 * lazy tab tries to fetch an asset the new deploy replaced → 404 and
 * "Failed to fetch dynamically imported module". The lazy loader treats that
 * as a stale-chunk signal and reloads once to pick up the new manifest.
 */

export const CHUNK_RELOAD_KEY = "rackcraft:last-chunk-reload";
/** One automatic reload per window; a second failure surfaces the error instead of looping. */
export const CHUNK_RELOAD_COOLDOWN_MS = 15_000;

interface ReloadClockStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function claimChunkReload(
  storage: ReloadClockStorage | null | undefined,
  now = Date.now(),
  cooldownMs = CHUNK_RELOAD_COOLDOWN_MS,
): boolean {
  try {
    const last = Number(storage?.getItem(CHUNK_RELOAD_KEY) ?? "0");
    if (Number.isFinite(last) && now - last < cooldownMs) return false;
    storage?.setItem(CHUNK_RELOAD_KEY, String(now));
    return true;
  } catch {
    // Storage can be blocked (private mode); reload once rather than hang.
    return true;
  }
}

/** True for the browser/Vite errors a redeploy produces when a chunk is gone. */
export function isChunkLoadError(error: unknown): boolean {
  const text =
    error instanceof Error
      ? `${error.name} ${error.message}`
      : typeof error === "string"
        ? error
        : String((error as { message?: unknown } | null)?.message ?? "");
  return (
    /failed to fetch dynamically imported module/i.test(text) ||
    /error loading dynamically imported module/i.test(text) ||
    /importing a module script failed/i.test(text) ||
    /chunkloaderror/i.test(text)
  );
}
