import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  alongAxisAngle,
  deleteWallSegments,
  exteriorSegments,
  formatPlanLength,
  hitInteriorWall,
  hitWallSegment,
  nextPlanPoint,
  parsePlanLength,
  outwardPlanNormal,
  placeDimensionLabel,
  planDimensionOffsetPx,
  readableSegmentAngle,
  rebasePlanPoints,
  sanitizeFacility,
  sanitizeOutline,
  segmentLabelPose,
  snapPlanAxis,
} from "./plan-draw.ts";
import type { Facility } from "./types.ts";

describe("floor plan drawing", () => {
  it("snaps onto a 10 ft grid line within an inch, otherwise to the nearest inch", () => {
    assert.equal(snapPlanAxis(10 + 0.04), 10);
    assert.equal(formatPlanLength(snapPlanAxis(10.5)), "10' 6\"");
    assert.equal(formatPlanLength(snapPlanAxis(12 + 5 / 12)), "12' 5\"");
    assert.equal(formatPlanLength(snapPlanAxis(12.6)), "12' 7\"");
  });

  it("constrains a segment to horizontal or vertical on inch marks", () => {
    const from = { xFt: 10, yFt: 20 };
    assert.deepEqual(nextPlanPoint(from, { xFt: 34.2, yFt: 23.1 }, true), {
      xFt: Math.round(34.2 * 12) / 12,
      yFt: 20,
    });
    assert.deepEqual(nextPlanPoint(from, { xFt: 12.2, yFt: 48.4 }, true), {
      xFt: 10,
      yFt: Math.round(48.4 * 12) / 12,
    });
    assert.deepEqual(nextPlanPoint(from, { xFt: 34.2, yFt: 23.1 }, false), {
      xFt: Math.round(34.2 * 12) / 12,
      yFt: Math.round(23.1 * 12) / 12,
    });
  });

  it("rebases a notched outline onto its bounding box", () => {
    const rebased = rebasePlanPoints([
      { xFt: 10, yFt: 10 },
      { xFt: 70, yFt: 10 },
      { xFt: 70, yFt: 20 },
      { xFt: 50, yFt: 20 },
      { xFt: 50, yFt: 40 },
      { xFt: 10, yFt: 40 },
    ]);
    assert.equal(rebased.minX, 10);
    assert.equal(rebased.minY, 10);
    assert.equal(rebased.widthFt, 60);
    assert.equal(rebased.lengthFt, 30);
    assert.deepEqual(rebased.points[0], { xFt: 0, yFt: 0 });
    assert.deepEqual(rebased.points[2], { xFt: 60, yFt: 10 });
  });

  it("formats a segment in feet and inches", () => {
    assert.equal(formatPlanLength(12), "12' 0\"");
    assert.equal(formatPlanLength(12.5), "12' 6\"");
    assert.equal(formatPlanLength(24 + 6 / 12), "24' 6\"");
    assert.equal(formatPlanLength(24 + 6.5 / 12), "24' 6 1/2\"");
  });

  it("reads typed lengths in feet and inches", () => {
    assert.equal(parsePlanLength("24'6\""), 24.5);
    assert.equal(parsePlanLength("24' 6\""), 24.5);
    assert.equal(parsePlanLength("24'-6\""), 24.5);
    assert.equal(parsePlanLength("24 6"), 24.5);
    assert.equal(parsePlanLength('294"'), 24.5);
    assert.equal(parsePlanLength("24.5"), 24.5);
    assert.equal(parsePlanLength("24'"), 24);
    assert.equal(parsePlanLength("24' 6 1/2\""), 24 + 6.5 / 12);
    assert.equal(parsePlanLength("24' 1/2\""), 24 + 0.5 / 12);
    assert.equal(parsePlanLength(""), null);
  });

  it("places a wall label outside the wall, rotated to follow it", () => {
    const inside = { xFt: 50, yFt: 40 };
    const top = segmentLabelPose({ xFt: 0, yFt: 0 }, { xFt: 120, yFt: 0 }, inside, 4.5);
    assert.ok(top);
    assert.equal(top.text, "120' 0\"");
    assert.ok(Math.abs(top.angleRad) < 1e-9);
    assert.ok(top.normal.y < 0);
    assert.equal(top.offsetPx, planDimensionOffsetPx(top.fontPx));
    const side = segmentLabelPose({ xFt: 0, yFt: 100 }, { xFt: 0, yFt: 0 }, inside, 4.5);
    assert.ok(side);
    assert.equal(side.text, "100' 0\"");
    assert.ok(Math.abs(side.angleRad - Math.PI / 2) < 1e-6);
    assert.ok(side.normal.x < 0);
    assert.ok(Math.abs(alongAxisAngle(0)) < 1e-9);
    assert.ok(Math.abs(alongAxisAngle(90) - Math.PI / 2) < 1e-6);
    assert.ok(Math.abs(alongAxisAngle(180)) < 1e-6);
  });

  it("keeps a wall length label upright and outside the building", () => {
    const inside = { xFt: 50, yFt: 40 };
    assert.ok(Math.abs(readableSegmentAngle({ xFt: 0, yFt: 0 }, { xFt: 10, yFt: 0 })) < 1e-9);
    assert.ok(Math.abs(readableSegmentAngle({ xFt: 10, yFt: 0 }, { xFt: 0, yFt: 0 })) < 1e-9);
    const down = readableSegmentAngle({ xFt: 0, yFt: 0 }, { xFt: 0, yFt: 10 });
    assert.ok(down > -Math.PI / 2 - 1e-9 && down <= Math.PI / 2);
    const top = outwardPlanNormal({ xFt: 0, yFt: 0 }, { xFt: 10, yFt: 0 }, inside);
    assert.ok(top.y < 0);
    const left = outwardPlanNormal({ xFt: 0, yFt: 10 }, { xFt: 0, yFt: 0 }, inside);
    assert.ok(left.x < 0);
  });

  it("loads an older facility as a rectangle and keeps a saved outline", () => {
    const older = sanitizeFacility({ widthFt: 120, lengthFt: 100, aisleWidthFt: 12 } as Facility);
    assert.equal(older.outline, null);
    assert.deepEqual(older.interiorWalls, []);
    assert.equal(sanitizeOutline(undefined), null);
    assert.deepEqual(
      sanitizeOutline([
        { xFt: 0, yFt: 0 },
        { xFt: 40, yFt: 0 },
        { xFt: 0, yFt: 20 },
      ]),
      [
        { xFt: 0, yFt: 0 },
        { xFt: 40, yFt: 0 },
        { xFt: 0, yFt: 20 },
      ],
    );
  });

  it("hits the nearest interior wall", () => {
    const id = hitInteriorWall(
      { xFt: 10, yFt: 5.4 },
      [
        {
          id: "w1",
          points: [
            { xFt: 0, yFt: 5 },
            { xFt: 20, yFt: 5 },
          ],
        },
      ],
      1.25,
    );
    assert.equal(id, "w1");
    assert.equal(
      hitInteriorWall(
        { xFt: 10, yFt: 9 },
        [
          {
            id: "w1",
            points: [
              { xFt: 0, yFt: 5 },
              { xFt: 20, yFt: 5 },
            ],
          },
        ],
        1.25,
      ),
      null,
    );
  });
});

const rect: Facility = { widthFt: 100, lengthFt: 80, aisleWidthFt: 12 };

describe("individual wall segments", () => {
  it("hits one segment of a drawn wall and an outer edge", () => {
    const facility: Facility = {
      ...rect,
      interiorWalls: [
        {
          id: "run",
          points: [
            { xFt: 10, yFt: 10 },
            { xFt: 40, yFt: 10 },
            { xFt: 40, yFt: 30 },
          ],
        },
      ],
    };
    const horizontal = hitWallSegment({ xFt: 20, yFt: 11 }, facility, 2);
    assert.equal(horizontal?.kind, "interior");
    assert.equal(horizontal?.wallId, "run");
    assert.equal(horizontal?.segment, 0);
    const vertical = hitWallSegment({ xFt: 41, yFt: 20 }, facility, 2);
    assert.equal(vertical?.segment, 1);
    const north = hitWallSegment({ xFt: 50, yFt: 1 }, facility, 2);
    assert.equal(north?.kind, "outline");
    assert.equal(north?.segment, 0);
    assert.equal(hitWallSegment({ xFt: 50, yFt: 20 }, facility, 2), null);
  });

  it("does not hit an outer edge that was already removed", () => {
    const facility: Facility = { ...rect, omittedOutline: [0] };
    assert.equal(hitWallSegment({ xFt: 50, yFt: 0.5 }, facility, 2), null);
    assert.equal(exteriorSegments(facility).some((segment) => segment.index === 0), false);
    assert.equal(exteriorSegments(facility).length, 3);
  });

  it("removes one drawn segment and leaves the rest of the run and other walls", () => {
    const facility: Facility = {
      ...rect,
      interiorWalls: [
        {
          id: "run",
          points: [
            { xFt: 0, yFt: 0 },
            { xFt: 10, yFt: 0 },
            { xFt: 10, yFt: 10 },
            { xFt: 20, yFt: 10 },
          ],
        },
        {
          id: "other",
          points: [
            { xFt: 5, yFt: 40 },
            { xFt: 15, yFt: 40 },
          ],
        },
      ],
    };
    const next = deleteWallSegments(
      facility,
      [{ type: "wall", wallId: "run", segment: 1 }],
      () => "split",
    );
    assert.deepEqual(
      next.interiorWalls?.map((wall) => ({ id: wall.id, points: wall.points })),
      [
        {
          id: "run",
          points: [
            { xFt: 0, yFt: 0 },
            { xFt: 10, yFt: 0 },
          ],
        },
        {
          id: "split",
          points: [
            { xFt: 10, yFt: 10 },
            { xFt: 20, yFt: 10 },
          ],
        },
        {
          id: "other",
          points: [
            { xFt: 5, yFt: 40 },
            { xFt: 15, yFt: 40 },
          ],
        },
      ],
    );
    assert.equal(next.widthFt, 100);
  });

  it("drops a single traced segment without touching the outline", () => {
    const facility: Facility = {
      ...rect,
      outline: [
        { xFt: 0, yFt: 0 },
        { xFt: 40, yFt: 0 },
        { xFt: 40, yFt: 30 },
      ],
      interiorWalls: [
        {
          id: "traced",
          points: [
            { xFt: 8, yFt: 8 },
            { xFt: 18, yFt: 8 },
          ],
        },
      ],
    };
    const next = deleteWallSegments(facility, [{ type: "wall", wallId: "traced", segment: 0 }]);
    assert.deepEqual(next.interiorWalls, []);
    assert.equal(next.outline, facility.outline);
  });

  it("removes one outer edge and leaves the other walls of the outline", () => {
    const custom: Facility = {
      ...rect,
      outline: [
        { xFt: 0, yFt: 0 },
        { xFt: 40, yFt: 0 },
        { xFt: 40, yFt: 30 },
        { xFt: 0, yFt: 30 },
      ],
      interiorWalls: [
        {
          id: "keep",
          points: [
            { xFt: 4, yFt: 4 },
            { xFt: 8, yFt: 4 },
          ],
        },
      ],
    };
    const next = deleteWallSegments(custom, [{ type: "outline", segment: 2 }]);
    assert.deepEqual(next.omittedOutline, [2]);
    assert.deepEqual(next.outline, custom.outline);
    assert.equal(next.interiorWalls?.[0].id, "keep");
    assert.deepEqual(
      exteriorSegments(next).map((segment) => segment.index),
      [0, 1, 3],
    );

    const rectangle = deleteWallSegments(rect, [{ type: "outline", segment: 1 }]);
    assert.deepEqual(rectangle.omittedOutline, [1]);
    assert.equal(rectangle.outline ?? null, null);
    assert.equal(rectangle.widthFt, 100);
    assert.equal(rectangle.lengthFt, 80);
  });

  it("keeps a saved omission that still names an edge", () => {
    const loaded = sanitizeFacility({
      ...rect,
      omittedOutline: [1, 1, 9, -1, 1.5],
    });
    assert.deepEqual(loaded.omittedOutline, [1]);
  });
});

describe("dimension label placement", () => {
  it("slides to a clear candidate instead of overlapping a placed label", () => {
    const placed: Array<{ left: number; top: number; width: number; height: number }> = [];
    const first = placeDimensionLabel([{ x: 100, y: 100 }], 60, 16, placed);
    assert.deepEqual(first, { x: 100, y: 100 });
    const second = placeDimensionLabel(
      [
        { x: 110, y: 104 },
        { x: 220, y: 100 },
      ],
      60,
      16,
      placed,
    );
    assert.deepEqual(second, { x: 220, y: 100 });
    assert.equal(placed.length, 2);
  });

  it("returns null when every candidate collides, so the label is dropped", () => {
    const placed = [{ left: 70, top: 92, width: 60, height: 16 }];
    const spot = placeDimensionLabel(
      [
        { x: 100, y: 100 },
        { x: 120, y: 96 },
      ],
      60,
      16,
      placed,
    );
    assert.equal(spot, null);
    assert.equal(placed.length, 1);
  });
});
