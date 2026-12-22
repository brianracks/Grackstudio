import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEMO_GROUPS } from "./defaults.ts";
import { groupRackSelection } from "./plan-select.ts";
import {
  focusCameraForBounds,
  fadedColor,
  rackRowKey,
  rowHighlightMaterial,
  selectedRackRowKeys,
  selectionBoundsIn,
} from "./three-focus.ts";
import type { ConfigGroup, FloorPlanItem } from "./types.ts";

// Two groups like the digitized rev3 layout: A rows west running north-south
// (rotation 90), B rows east. Synthetic geometry only.
const groupA: ConfigGroup = {
  ...DEMO_GROUPS[0],
  id: "G1",
  uprightHeight: 288,
  rowLayouts: [
    { id: "A1", xFt: 10, yFt: 5, rotation: 90 },
    { id: "A2", xFt: 25, yFt: 5, rotation: 90 },
  ],
};
const groupB: ConfigGroup = {
  ...DEMO_GROUPS[0],
  id: "G2",
  uprightHeight: 240,
  rowLayouts: [{ id: "B1", xFt: 120, yFt: 5, rotation: 90 }],
};
const groups = [groupA, groupB];

describe("3D selection highlight mapping", () => {
  it("keys only the rack rows in the selection", () => {
    const selected: FloorPlanItem[] = [
      ...groupRackSelection(groups, "G1"),
      { type: "feature", featureId: "col" },
    ];
    assert.deepEqual([...selectedRackRowKeys(selected)].sort(), [
      rackRowKey(0, 0),
      rackRowKey(0, 1),
    ]);
  });

  it("bounds a whole group around its rows, not the building", () => {
    const bounds = selectionBoundsIn(groups, groupRackSelection(groups, "G1"));
    assert.ok(bounds);
    assert.equal(bounds.rowCount, 2);
    assert.equal(bounds.heightIn, 288);
    // Center sits over the west block (x well under the B block at 120 ft).
    assert.ok(bounds.center[0] < 60 * 12, `center x ${bounds.center[0]}`);
    assert.ok(bounds.radiusIn > 100);
  });

  it("bounds a single row tighter than its group", () => {
    const one = selectionBoundsIn(groups, [{ type: "rack", groupIndex: 0, rowIndex: 0 }]);
    const all = selectionBoundsIn(groups, groupRackSelection(groups, "G1"));
    assert.ok(one && all);
    assert.equal(one.rowCount, 1);
    assert.ok(one.radiusIn < all.radiusIn);
  });

  it("returns null for empty, non-rack, and hidden selections", () => {
    assert.equal(selectionBoundsIn(groups, []), null);
    assert.equal(selectionBoundsIn(groups, [{ type: "safety", safetyIndex: 0 }]), null);
    const hidden = [{ ...groupA, visibleInFloorPlan: false }, groupB];
    assert.equal(
      selectionBoundsIn(hidden, [{ type: "rack", groupIndex: 0, rowIndex: 0 }]),
      null,
    );
  });
});

describe("3D focus camera", () => {
  it("frames the selection from the south, closer than the whole building", () => {
    const bounds = selectionBoundsIn(groups, groupRackSelection(groups, "G2"));
    assert.ok(bounds);
    const view = focusCameraForBounds(bounds, 1.6, 40);
    assert.deepEqual(view.target, bounds.center);
    assert.ok(view.position[2] > view.target[2], "camera south of target");
    assert.ok(view.position[1] > view.target[1], "camera elevated");
    const distance = Math.hypot(
      view.position[0] - view.target[0],
      view.position[1] - view.target[1],
      view.position[2] - view.target[2],
    );
    // Bounding sphere fits the 40 degree vertical fov.
    assert.ok(distance * Math.sin((20 * Math.PI) / 180) >= bounds.radiusIn);
    // A one-row group frames far tighter than a 224 ft building shot.
    assert.ok(distance < 224 * 12, `distance ${distance}`);
  });

  it("steps back further on a narrow phone aspect", () => {
    const bounds = selectionBoundsIn(groups, groupRackSelection(groups, "G1"));
    assert.ok(bounds);
    const wide = focusCameraForBounds(bounds, 1.6, 40);
    const phone = focusCameraForBounds(bounds, 0.46, 40);
    const dist = (v: typeof wide) =>
      Math.hypot(v.position[0] - v.target[0], v.position[1] - v.target[1], v.position[2] - v.target[2]);
    assert.ok(dist(phone) > dist(wide));
  });
});

describe("3D highlight material treatment", () => {
  it("keeps rows fully solid in every state — no ghost fade", () => {
    for (const state of ["selected", "dimmed", "none"] as const) {
      const material = rowHighlightMaterial(state);
      assert.equal(material.opacity, 1, state);
      assert.equal(material.transparent, false, state);
      assert.equal(material.depthWrite, true, state);
    }
  });

  it("selected rows keep normal color with only a slight neutral lift", () => {
    const selected = rowHighlightMaterial("selected");
    // Warm white, not amber: no color cast on the true rack colors.
    assert.equal(selected.emissive, "#fff7ed");
    assert.ok(selected.frameHighlight > 0 && selected.frameHighlight <= 0.15);
    assert.ok(selected.loadHighlight > 0 && selected.loadHighlight < selected.frameHighlight);
    assert.equal(selected.fadeColors, false);
  });

  it("non-selected rows fade by color only; no selection is untouched", () => {
    const dimmed = rowHighlightMaterial("dimmed");
    assert.equal(dimmed.emissive, undefined);
    assert.equal(dimmed.frameHighlight, 0);
    assert.equal(dimmed.loadHighlight, 0);
    assert.equal(dimmed.fadeColors, true);

    const none = rowHighlightMaterial("none");
    assert.equal(none.emissive, undefined);
    assert.equal(none.fadeColors, false);
  });

  it("fades colors toward pale gray, leaving non-hex alone", () => {
    const fadedOrange = fadedColor("#f97316");
    assert.match(fadedOrange, /^#[0-9a-f]{6}$/);
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(fadedOrange.slice(i, i + 2), 16));
    // Saturation collapses vs the original orange (249/115/22) and the
    // weak channels lighten a lot: washed out, not darkened.
    assert.ok(Math.max(r, g, b) - Math.min(r, g, b) < 40, fadedOrange);
    assert.ok(g > 115 && b > 22, fadedOrange);
    assert.ok(Math.min(r, g, b) > 140, fadedOrange);
    // Dark colors fade up toward gray instead of staying near-black.
    const fadedDark = fadedColor("#1e293b");
    const darkChannels = [1, 3, 5].map((i) => parseInt(fadedDark.slice(i, i + 2), 16));
    assert.ok(Math.min(...darkChannels) > 100, fadedDark);
    assert.equal(fadedColor("orange"), "orange");
    assert.match(fadedColor("#abc"), /^#[0-9a-f]{6}$/);
  });
});
