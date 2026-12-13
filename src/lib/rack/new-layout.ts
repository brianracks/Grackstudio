import { DEFAULT_FACILITY } from "./defaults.ts";
import { freshWorkingDesign } from "./fresh-design.ts";
import { ensureRowLayouts } from "./geometry.ts";
import type { Facility } from "./types.ts";

/** The floor plan New Layout restores: default building, nothing imported, no racks on the plan. */
export function newLayoutDesign() {
  const fresh = freshWorkingDesign();
  const facility: Facility = {
    widthFt: DEFAULT_FACILITY.widthFt,
    lengthFt: DEFAULT_FACILITY.lengthFt,
    aisleWidthFt: DEFAULT_FACILITY.aisleWidthFt,
    outline: null,
    interiorWalls: [],
    chainLinkFences: [],
  };
  const groups = ensureRowLayouts(
    fresh.groups.map((group) => ({
      ...group,
      numRows: 0,
      rowLayouts: [],
    })),
    facility.aisleWidthFt,
  );
  return {
    ...fresh,
    groups,
    activeGroupId: groups[0]?.id ?? fresh.activeGroupId,
    facility,
    selectedItems: [],
    safetyElements: [],
    buildingFeatures: [],
    manualBomLines: [],
    currentDesignName: null,
    currentProjectId: null,
    currentProjectName: null,
    currentDesignId: null,
  };
}

const PERSIST_KEYS = ["rackcraft-pro-v2", "rackcraft-pro-v1"];

/**
 * Drop a saved backdrop image from the working-design storage.
 * Saved projects live under a different key and are left alone.
 */
export function scrubPersistedPlanOverlay(storage: {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}): void {
  for (const key of PERSIST_KEYS) {
    const raw = storage.getItem(key);
    if (!raw || !raw.includes("planBackdrop")) continue;
    try {
      const parsed = JSON.parse(raw) as { state?: Record<string, unknown> };
      if (!parsed.state || typeof parsed.state !== "object") continue;
      if (!("planBackdrop" in parsed.state) || parsed.state.planBackdrop == null) continue;
      parsed.state.planBackdrop = null;
      storage.setItem(key, JSON.stringify(parsed));
    } catch {
      /* leave a record we cannot read */
    }
  }
}

/** Best-effort removal if a backdrop was stored in IndexedDB under a rackcraft name. */
export function clearOverlayDatabases(): void {
  if (typeof indexedDB === "undefined" || typeof indexedDB.databases !== "function") return;
  void indexedDB
    .databases()
    .then((databases) => {
      for (const database of databases) {
        if (database.name && /rackcraft|plan-backdrop|floor-plan-image/i.test(database.name)) {
          indexedDB.deleteDatabase(database.name);
        }
      }
    })
    .catch(() => undefined);
}
