import { lazy, type ComponentType } from "react";
import { claimChunkReload, isChunkLoadError } from "./chunk-reload";

type AnyComponent = ComponentType<any>;
type LazyModule = { default: AnyComponent };

function reloadOnceForStaleChunk(): boolean {
  let storage: Storage | null = null;
  try {
    storage = window.sessionStorage;
  } catch {
    storage = null;
  }
  if (!claimChunkReload(storage)) return false;
  window.location.reload();
  return true;
}

/**
 * React.lazy with one automatic reload when the chunk is missing after a
 * redeploy. While reloading we keep the Suspense fallback up (pending
 * promise) instead of flashing the error screen.
 */
export function lazyChunk<M extends Record<string, unknown>, K extends keyof M & string>(
  importer: () => Promise<M>,
  pick: K,
) {
  return lazy((): Promise<LazyModule> => {
    return importer().then(
      (mod): LazyModule => ({ default: mod[pick] as AnyComponent }),
      (error: unknown): Promise<LazyModule> | LazyModule => {
        if (isChunkLoadError(error) && reloadOnceForStaleChunk()) {
          return new Promise<LazyModule>(() => {});
        }
        throw error;
      },
    );
  });
}
