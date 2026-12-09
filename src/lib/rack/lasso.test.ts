import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEMO_GROUPS } from "./defaults.ts";
import {
  floorPlanPointerAction,
  itemsInLasso,
  mergeFloorPlanSelection,
  pointInPolygon,
} from "./lasso.ts";
import type { BuildingFeature, ConfigGroup, SafetyElement } from "./types.ts";

const group: ConfigGroup = {
  ...DEMO_GROUPS[0],
  rowLayouts: [
    { id: "1", xFt: 10, yFt: 10, rotation: 0 },
    { id: "2", xFt: 90, yFt: 90, rotation: 0 },
  ],
};

const safety: SafetyElement[] = [
  {
    id: "rail",
    type: "guard_rail_single",
    xFt: 20,
    yFt: 50,
    rotation: 0,
    sectionLengthFt: 10,
    numSections: 1,
  },
  {
    id: "double",
    type: "guard_rail_double",
    xFt: 20,
    yFt: 58,
    rotation: 0,
    sectionLengthFt: 8,
    numSections: 1,
  },
  {
    id: "post",
    type: "bollard",
    xFt: 30,
    yFt: 60,
    rotation: 0,
    sectionLengthFt: 10,
    numSections: 1,
  },
];

const column: BuildingFeature = {
  id: "col",
  kind: "column",
  xFt: 50,
  yFt: 50,
  rotation: 0,
  label: "C1",
  size: 12,
};

const outside: BuildingFeature = {
  id: "far",
  kind: "column",
  xFt: 100,
  yFt: 10,
  rotation: 0,
  label: "C2",
  size: 12,
};

const loop = [
  { xFt: 0, yFt: 0 },
  { xFt: 65, yFt: 0 },
  { xFt: 65, yFt: 85 },
  { xFt: 0, yFt: 85 },
];

describe("desktop floor-plan pointer", () => {
  it("pans on a mouse left button and lassos on the right button", () => {
    assert.equal(
      floorPlanPointerAction({
        pointerType: "mouse",
        button: 0,
        shiftKey: false,
        drawing: false,
        activePointers: 1,
      }),
      "mouse-primary",
    );
    assert.equal(
      floorPlanPointerAction({
        pointerType: "mouse",
        button: 2,
        shiftKey: false,
        drawing: false,
        activePointers: 1,
      }),
      "lasso",
    );
    assert.equal(
      floorPlanPointerAction({
        pointerType: "mouse",
        button: 2,
        shiftKey: true,
        drawing: false,
        activePointers: 1,
      }),
      "lasso",
    );
  });

  it("keeps touch, pinch, wheel-style middle pan, and wall drawing", () => {
    assert.equal(
      floorPlanPointerAction({
        pointerType: "touch",
        button: 0,
        shiftKey: false,
        drawing: false,
        activePointers: 1,
      }),
      "touch-primary",
    );
    assert.equal(
      floorPlanPointerAction({
        pointerType: "touch",
        button: 0,
        shiftKey: false,
        drawing: false,
        activePointers: 2,
      }),
      "pinch",
    );
    assert.equal(
      floorPlanPointerAction({
        pointerType: "mouse",
        button: 1,
        shiftKey: false,
        drawing: false,
        activePointers: 1,
      }),
      "pan",
    );
    assert.equal(
      floorPlanPointerAction({
        pointerType: "mouse",
        button: 0,
        shiftKey: false,
        drawing: true,
        activePointers: 1,
      }),
      "draw",
    );
    assert.equal(
      floorPlanPointerAction({
        pointerType: "mouse",
        button: 2,
        shiftKey: false,
        drawing: true,
        activePointers: 1,
      }),
      "ignore",
    );
  });
});

describe("lasso selection", () => {
  it("keeps a point inside a freeform loop", () => {
    assert.equal(pointInPolygon(10, 10, loop.map((point) => ({ x: point.xFt, y: point.yFt }))), true);
    assert.equal(pointInPolygon(90, 90, loop.map((point) => ({ x: point.xFt, y: point.yFt }))), false);
  });

  it("selects racks, rails, bollards, features, and walls inside the loop", () => {
    const hits = itemsInLasso(
      loop,
      [group],
      safety,
      [column, outside],
      [
        {
          id: "in",
          points: [
            { xFt: 5, yFt: 70 },
            { xFt: 40, yFt: 70 },
          ],
        },
        {
          id: "out",
          points: [
            { xFt: 5, yFt: 95 },
            { xFt: 40, yFt: 95 },
          ],
        },
        {
          id: "cross",
          points: [
            { xFt: 60, yFt: 20 },
            { xFt: 80, yFt: 20 },
          ],
        },
      ],
    );
    const keys = hits.map((hit) =>
      hit.type === "rack"
        ? `rack:${hit.rowIndex}`
        : hit.type === "safety"
          ? `safety:${hit.safetyIndex}`
          : hit.type === "feature"
            ? `feature:${hit.featureId}`
            : `wall:${hit.wallId}`,
    );
    assert.deepEqual(keys.sort(), [
      "feature:col",
      "rack:0",
      "safety:0",
      "safety:1",
      "safety:2",
      "wall:cross",
      "wall:in",
    ]);
  });

  it("adds lasso hits without dropping the current selection", () => {
    const merged = mergeFloorPlanSelection(
      [{ type: "feature", featureId: "kept" }],
      [
        { type: "feature", featureId: "kept" },
        { type: "wall", wallId: "in" },
      ],
      true,
    );
    assert.equal(merged.length, 2);
    assert.equal(mergeFloorPlanSelection([{ type: "wall", wallId: "old" }], [], false).length, 0);
  });
});
