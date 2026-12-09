import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PROJECT_LIBRARY_KEY } from "./projects.ts";
import { newLayoutDesign, scrubPersistedPlanOverlay } from "./new-layout.ts";

describe("new layout", () => {
  it("starts from the default building with no racks, walls, or project attachment", () => {
    const layout = newLayoutDesign();
    assert.equal(layout.facility.widthFt, 120);
    assert.equal(layout.facility.lengthFt, 100);
    assert.equal(layout.facility.aisleWidthFt, 12);
    assert.equal(layout.facility.outline, null);
    assert.deepEqual(layout.facility.interiorWalls, []);
    assert.equal(layout.groups.length, 1);
    assert.equal(layout.groups[0].numRows, 0);
    assert.deepEqual(layout.groups[0].rowLayouts, []);
    assert.equal(layout.safetyElements.length, 0);
    assert.equal(layout.buildingFeatures.length, 0);
    assert.equal(layout.manualBomLines.length, 0);
    assert.equal(layout.selectedItems.length, 0);
    assert.equal(layout.currentProjectId, null);
    assert.equal(layout.currentProjectName, null);
    assert.equal(layout.currentDesignId, null);
    assert.equal(layout.currentDesignName, null);
  });

  it("clears a saved backdrop without deleting the project log", () => {
    const saved = new Map<string, string>();
    saved.set(
      "rackcraft-pro-v2",
      JSON.stringify({
        state: {
          planBackdrop: { dataUrl: "data:image/png;base64,abc", xFt: 0, yFt: 0, widthFt: 10, lengthFt: 8 },
          facility: { widthFt: 121, lengthFt: 101 },
        },
      }),
    );
    saved.set(PROJECT_LIBRARY_KEY, JSON.stringify({ projects: [{ id: "keep-me", documents: [{ id: "spec" }] }] }));
    const storage = {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => {
        saved.set(key, value);
      },
    };
    scrubPersistedPlanOverlay(storage);
    const working = JSON.parse(saved.get("rackcraft-pro-v2") ?? "{}") as {
      state: { planBackdrop: unknown; facility: { widthFt: number } };
    };
    assert.equal(working.state.planBackdrop, null);
    assert.equal(working.state.facility.widthFt, 121);
    assert.match(saved.get(PROJECT_LIBRARY_KEY) ?? "", /keep-me/);
    assert.match(saved.get(PROJECT_LIBRARY_KEY) ?? "", /spec/);
  });
});