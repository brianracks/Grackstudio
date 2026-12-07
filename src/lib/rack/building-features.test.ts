import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BUILDING_FEATURES_QUOTED,
  buildFeature,
  clearanceCallout,
  featureClearanceCorners,
  featureClearanceOverlaps,
  featureMetrics,
  manDoorWidth,
  nextFeatureLabel,
  rackRuns,
  sanitizeBuildingFeatures,
  snapFeatureToWall,
} from "./building-features.ts";
import type { BuildingFeature } from "./types.ts";

const facility = { widthFt: 100, lengthFt: 80 };

function feature(partial: Partial<BuildingFeature> & Pick<BuildingFeature, "kind">): BuildingFeature {
  return {
    id: partial.id ?? "f1",
    kind: partial.kind,
    xFt: partial.xFt ?? 10,
    yFt: partial.yFt ?? 10,
    rotation: partial.rotation ?? 0,
    label: partial.label ?? "DOOR 1",
    size: partial.size ?? 9,
    manDoor: partial.manDoor,
  };
}

describe("building features", () => {
  it("keeps building features out of the quote", () => {
    assert.equal(BUILDING_FEATURES_QUOTED, false);
  });

  it("uses the door, column, and panel sizes from the form", () => {
    assert.equal(featureMetrics(feature({ kind: "dock_door", size: 9 })).widthFt, 9);
    assert.equal(featureMetrics(feature({ kind: "dock_door", size: 9 })).clearance?.depthFt, 10);
    assert.equal(manDoorWidth("3-0-single"), 3);
    assert.equal(manDoorWidth("3-0-double"), 6);
    assert.equal(manDoorWidth("6-0-double"), 6);
    assert.equal(manDoorWidth("3-6-single"), 3.5);
    assert.equal(featureMetrics(feature({ kind: "column", size: 12 })).widthFt, 1);
    assert.equal(featureMetrics(feature({ kind: "column", size: 12 })).clearance, null);
    const panel = featureMetrics(feature({ kind: "elec_panel", size: 2.5 }));
    assert.equal(panel.widthFt, 2.5);
    assert.equal(panel.clearance?.depthFt, 3);
    assert.equal(panel.clearance?.widthFt, 3);
    assert.equal(clearanceCallout(feature({ kind: "elec_panel", size: 2.5 })), `36" clear`);
    assert.equal(clearanceCallout(feature({ kind: "fire_riser" })), `3' clear`);
  });

  it("warns when a rack sits in a clearance zone and lets a rack cover a column", () => {
    const dock = feature({ kind: "dock_door", size: 9, xFt: 10, yFt: 10, rotation: 0 });
    const covering = [{ xFt: 6, yFt: 12, lengthFt: 8, depthFt: 4, rotation: 0 }];
    const clear = [{ xFt: 40, yFt: 40, lengthFt: 8, depthFt: 4, rotation: 0 }];
    assert.equal(featureClearanceOverlaps(dock, covering), true);
    assert.equal(featureClearanceOverlaps(dock, clear), false);
    const column = feature({ kind: "column", size: 12, xFt: 10, yFt: 10 });
    assert.equal(featureClearanceOverlaps(column, covering), false);
    const zone = featureClearanceCorners(dock);
    assert.ok(zone);
    assert.ok(zone.every((point) => point.yFt > dock.yFt));
  });

  it("matches the rack footprint used on the floor plan", () => {
    const runs = rackRuns([
      {
        visibleInFloorPlan: true,
        baysPerRow: 2,
        beamLength: 96,
        uprightDepth: 42,
        rowSpacerLength: 12,
        rowMultiplicity: 1,
        isDoubleRow: false,
        rowLayouts: [{ xFt: 0, yFt: 0, rotation: 0 }],
      },
    ]);
    assert.equal(runs.length, 1);
    assert.equal(runs[0].lengthFt, 16);
    assert.ok(Math.abs(runs[0].depthFt - 3.5) < 1e-9);
  });

  it("snaps a nearby door onto the wall with clearance facing into the building", () => {
    const snapped = snapFeatureToWall(
      feature({ kind: "dock_door", size: 9, xFt: 2, yFt: 40, rotation: 0 }),
      facility,
      4,
    );
    assert.ok(Math.abs(snapped.xFt - 0.25) < 1e-6);
    assert.equal(snapped.yFt, 40);
    assert.ok(Math.abs(snapped.rotation - 270) < 1e-6);
    const placed = feature({
      kind: "dock_door",
      size: 9,
      xFt: snapped.xFt,
      yFt: snapped.yFt,
      rotation: snapped.rotation,
    });
    const zone = featureClearanceCorners(placed);
    assert.ok(zone);
    assert.ok(zone.every((point) => point.xFt > 0.2));
  });

  it("leaves a column where it was dropped", () => {
    const snapped = snapFeatureToWall(
      feature({ kind: "column", size: 12, xFt: 2, yFt: 40, rotation: 15 }),
      facility,
      4,
    );
    assert.equal(snapped.xFt, 2);
    assert.equal(snapped.yFt, 40);
    assert.equal(snapped.rotation, 15);
  });

  it("drops a new feature near the middle of the building", () => {
    const placed = buildFeature({ kind: "dock_door", facility, existing: [], size: 9, label: "DOOR 1" });
    assert.equal(placed.xFt, facility.widthFt / 2 - 20);
    assert.equal(placed.yFt, facility.lengthFt / 2 - 6);
    assert.equal(placed.label, "DOOR 1");
    assert.equal(placed.size, 9);
    const next = buildFeature({
      kind: "man_door",
      facility,
      existing: [placed],
      manDoor: "3-0-single",
    });
    assert.equal(next.xFt - placed.xFt, 16);
    assert.equal(next.yFt, placed.yFt);
  });

  it("numbers the next door label", () => {
    const existing = [feature({ kind: "dock_door", label: "DOOR 1" })];
    assert.equal(nextFeatureLabel(existing, "dock_door"), "DOOR 2");
    assert.equal(nextFeatureLabel([], "man_door"), "EXIT");
    assert.equal(
      nextFeatureLabel([feature({ kind: "man_door", label: "EXIT" })], "man_door"),
      "EXIT 2",
    );
  });

  it("loads an older save with no features as an empty list", () => {
    assert.deepEqual(sanitizeBuildingFeatures(undefined), []);
    assert.deepEqual(sanitizeBuildingFeatures(null), []);
    assert.deepEqual(sanitizeBuildingFeatures({}), []);
    const kept = sanitizeBuildingFeatures([
      { id: "a", kind: "dock_door", xFt: 1, yFt: 2, rotation: 0, label: "DOOR 1", size: 9 },
      { kind: "not-a-feature", xFt: 1, yFt: 2 },
      { kind: "column", xFt: 4, yFt: 5 },
    ]);
    assert.equal(kept.length, 2);
    assert.equal(kept[0].label, "DOOR 1");
    assert.equal(kept[1].kind, "column");
    assert.equal(kept[1].size, 12);
    assert.equal(kept[1].label, "COL");
  });
});
