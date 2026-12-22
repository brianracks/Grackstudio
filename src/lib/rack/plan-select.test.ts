import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEMO_GROUPS } from "./defaults.ts";
import { canvasToFeet, computeFloorPlanView } from "./plan-view.ts";
import { planGestureCamera } from "./plan-gesture.ts";
import {
  floorPlanPointerAction,
  groupRackSelection,
  itemsInBox,
  mergeFloorPlanSelection,
  singleRackRowSelection,
  wholeGroupSelection,
} from "./plan-select.ts";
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

const box = { minX: 0, minY: 0, maxX: 65, maxY: 85 };

describe("desktop floor-plan pointer", () => {
  it("pans on a mouse left button and box-selects on the right button", () => {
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
      "box",
    );
    assert.equal(
      floorPlanPointerAction({
        pointerType: "mouse",
        button: 2,
        shiftKey: true,
        drawing: false,
        activePointers: 1,
      }),
      "box",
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
    assert.equal(
      floorPlanPointerAction({
        pointerType: "touch",
        button: 0,
        shiftKey: false,
        drawing: true,
        activePointers: 2,
      }),
      "pinch",
    );
  });
});

describe("box selection", () => {
  it("selects racks, rails, bollards, features, and walls inside the rectangle", () => {
    const hits = itemsInBox(
      box,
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
            : hit.type === "wall"
              ? `wall:${hit.wallId}`
              : hit.type === "fence"
                ? `fence:${hit.fenceId}`
                : hit.type === "gate"
                  ? `gate:${hit.gateId}`
                  : `outline:${hit.segment}`,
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

  it("adds box hits without dropping the current selection", () => {
    const merged = mergeFloorPlanSelection(
      [{ type: "feature", featureId: "kept" }],
      [
        { type: "feature", featureId: "kept" },
        { type: "wall", wallId: "in", segment: 0 },
      ],
      true,
    );
    assert.equal(merged.length, 2);
    assert.equal(
      mergeFloorPlanSelection([{ type: "wall", wallId: "old", segment: 0 }], [], false).length,
      0,
    );
  });

  it("selects only the wall segment that meets the rectangle", () => {
    const hits = itemsInBox(
      box,
      [],
      [],
      [],
      [
        {
          id: "chain",
          points: [
            { xFt: 10, yFt: 20 },
            { xFt: 30, yFt: 20 },
            { xFt: 90, yFt: 90 },
            { xFt: 100, yFt: 95 },
          ],
        },
      ],
    );
    assert.deepEqual(hits, [
      { type: "wall", wallId: "chain", segment: 0 },
      { type: "wall", wallId: "chain", segment: 1 },
    ]);
  });
});

describe("two-finger floor plan camera", () => {
  const facility = { widthFt: 100, lengthFt: 80, aisleWidthFt: 12 };
  const start = { dist: 100, zoom: 1, panX: 0, panY: 0, midX: 400, midY: 300 };

  it("pans with the midpoint when the fingers stay the same distance apart", () => {
    const next = planGestureCamera(start, 440, 280, 100, 800, 600, facility);
    assert.ok(Math.abs(next.zoom - 1) < 1e-6);
    assert.ok(Math.abs(next.panX - 40) < 1e-6);
    assert.ok(Math.abs(next.panY + 20) < 1e-6);
  });

  it("pinches around the midpoint and keeps that point under both fingers", () => {
    const before = computeFloorPlanView(800, 600, facility, 1, 0, 0);
    const anchor = canvasToFeet(400, 300, before);
    const zoomed = planGestureCamera(start, 400, 300, 150, 800, 600, facility);
    assert.ok(Math.abs(zoomed.zoom - 1.5) < 1e-6);
    const after = computeFloorPlanView(800, 600, facility, zoomed.zoom, zoomed.panX, zoomed.panY);
    const still = canvasToFeet(400, 300, after);
    assert.ok(Math.abs(still.xFt - anchor.xFt) < 1e-4);
    assert.ok(Math.abs(still.yFt - anchor.yFt) < 1e-4);

    const both = planGestureCamera(start, 460, 260, 200, 800, 600, facility);
    const moved = computeFloorPlanView(800, 600, facility, both.zoom, both.panX, both.panY);
    const at = canvasToFeet(460, 260, moved);
    assert.ok(Math.abs(at.xFt - anchor.xFt) < 1e-4);
    assert.ok(Math.abs(at.yFt - anchor.yFt) < 1e-4);
    assert.ok(Math.abs(both.zoom - 2) < 1e-6);
  });
});

describe("group selection on the floor plan", () => {
  const groupA: ConfigGroup = {
    ...DEMO_GROUPS[0],
    id: "G1",
    rowLayouts: [
      { id: "R1", xFt: 10, yFt: 10, rotation: 90 },
      { id: "R2", xFt: 20, yFt: 10, rotation: 90 },
      { id: "R3", xFt: 30, yFt: 10, rotation: 90 },
    ],
  };
  const groupB: ConfigGroup = {
    ...DEMO_GROUPS[0],
    id: "G2",
    rowLayouts: [
      { id: "R1", xFt: 60, yFt: 10, rotation: 90 },
      { id: "R2", xFt: 70, yFt: 10, rotation: 90 },
    ],
  };

  it("selects every row of the picked group and nothing else", () => {
    assert.deepEqual(groupRackSelection([groupA, groupB], "G2"), [
      { type: "rack", groupIndex: 1, rowIndex: 0 },
      { type: "rack", groupIndex: 1, rowIndex: 1 },
    ]);
    assert.equal(groupRackSelection([groupA, groupB], "G1").length, 3);
  });

  it("selects nothing for an unknown or floor-plan-hidden group", () => {
    assert.deepEqual(groupRackSelection([groupA, groupB], "G9"), []);
    const hidden = { ...groupB, visibleInFloorPlan: false };
    assert.deepEqual(groupRackSelection([groupA, hidden], "G2"), []);
  });

  it("recognizes a whole-group selection for labeling", () => {
    const groups = [groupA, groupB];
    assert.equal(wholeGroupSelection(groups, groupRackSelection(groups, "G1"))?.id, "G1");
    // Partial, mixed, and non-rack selections are not a whole group.
    assert.equal(
      wholeGroupSelection(groups, [{ type: "rack", groupIndex: 0, rowIndex: 0 }]),
      null,
    );
    assert.equal(
      wholeGroupSelection(groups, [
        ...groupRackSelection(groups, "G2"),
        { type: "rack", groupIndex: 0, rowIndex: 0 },
      ]),
      null,
    );
    assert.equal(wholeGroupSelection(groups, [{ type: "safety", safetyIndex: 0 }]), null);
    assert.equal(wholeGroupSelection(groups, []), null);
  });

  it("clicking one row selects only it and activates its group", () => {
    const groups = [groupA, groupB];
    // Second row of G2: only that row is highlighted (not all of G2), and
    // G2 becomes active so the group selector / config specs follow.
    assert.deepEqual(singleRackRowSelection(groups, 1, 1), {
      activeGroupId: "G2",
      selectedItems: [{ type: "rack", groupIndex: 1, rowIndex: 1 }],
      elevationRowIndex: 1,
    });
    assert.deepEqual(singleRackRowSelection(groups, 0, 2), {
      activeGroupId: "G1",
      selectedItems: [{ type: "rack", groupIndex: 0, rowIndex: 2 }],
      elevationRowIndex: 2,
    });
  });

  it("clicking an unknown or floor-plan-hidden row selects nothing", () => {
    const hidden = { ...groupB, visibleInFloorPlan: false };
    assert.equal(singleRackRowSelection([groupA, groupB], 2, 0), null);
    assert.equal(singleRackRowSelection([groupA, groupB], 0, 3), null);
    assert.equal(singleRackRowSelection([groupA, hidden], 1, 0), null);
  });
});
