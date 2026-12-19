import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CHUNK_RELOAD_KEY, claimChunkReload, isChunkLoadError } from "./chunk-reload.ts";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    dump: () => Object.fromEntries(map),
  };
}

describe("stale chunk reload guard", () => {
  it("allows the first reload and records the timestamp", () => {
    const storage = memoryStorage();
    assert.equal(claimChunkReload(storage, 1_000_000), true);
    assert.equal(storage.getItem(CHUNK_RELOAD_KEY), "1000000");
  });

  it("suppresses a second reload inside the cooldown", () => {
    const storage = memoryStorage();
    assert.equal(claimChunkReload(storage, 1_000_000), true);
    assert.equal(claimChunkReload(storage, 1_005_000), false);
    assert.equal(storage.getItem(CHUNK_RELOAD_KEY), "1000000");
  });

  it("allows another reload after the cooldown", () => {
    const storage = memoryStorage();
    assert.equal(claimChunkReload(storage, 1_000_000), true);
    assert.equal(claimChunkReload(storage, 1_020_000), true);
    assert.equal(storage.getItem(CHUNK_RELOAD_KEY), "1020000");
  });

  it("recognizes stale-chunk import errors only", () => {
    assert.equal(
      isChunkLoadError(
        new TypeError(
          "Failed to fetch dynamically imported module: https://grackstudio.vercel.app/assets/BomView-Ds-mRD9s.js",
        ),
      ),
      true,
    );
    assert.equal(
      isChunkLoadError(new Error("error loading dynamically imported module")),
      true,
    );
    assert.equal(isChunkLoadError(new Error("Loading chunk 42 failed")), false);
    assert.equal(isChunkLoadError(new Error("ChunkLoadError: Loading chunk 1 failed")), true);
    assert.equal(isChunkLoadError(new Error("network timeout")), false);
    assert.equal(isChunkLoadError(null), false);
  });

  it("fails open when storage throws or is missing", () => {
    const throwing = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    assert.equal(claimChunkReload(throwing, 1_000_000), true);
    assert.equal(claimChunkReload(null, 1_000_000), true);
  });
});
