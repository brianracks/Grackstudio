import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CHUNK_RELOAD_KEY, claimChunkReload } from "./chunk-reload.ts";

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
