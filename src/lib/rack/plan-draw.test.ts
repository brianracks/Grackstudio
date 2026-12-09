import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  formatPlanLength,
  hitInteriorWall,
  nextPlanPoint,
  outwardPlanNormal,
  pointInPolygon,
  readableSegmentAngle,
  rebasePlanPoints,
  sanitizeFacility,
  sanitizeOutline,
  snapPlanAxis,
} from "./plan-draw.ts";
import type { Facility } from "./types.ts";

describe("floor plan drawing", () => {
  it("snaps near a 10 ft grid line and otherwise to the nearest foot", () => {
    assert.equal(snapPlanAxis(10.4), 10);
    assert.equal(snapPlanAxis(9.4), 10);
    assert.equal(snapPlanAxis(12.4), 12);
    assert.equal(snapPlanAxis(12.6), 13);
  });

  it("constrains a segment to horizontal or vertical", () => {
    const from = { xFt: 10, yFt: 20 };
    assert.deepEqual(nextPlanPoint(from, { xFt: 34.2, yFt: 23.1 }, true), { xFt: 34, yFt: 20 });
    assert.deepEqual(nextPlanPoint(from, { xFt: 12.2, yFt: 48.4 }, true), { xFt: 10, yFt: 48 });
    assert.deepEqual(nextPlanPoint(from, { xFt: 34.2, yFt: 23.1 }, false), { xFt: 34, yFt: 23 });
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
    assert.equal(formatPlanLength(12), "12'-0\"");
    assert.equal(formatPlanLength(12.5), "12'-6\"");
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

  it("counts a point inside a lasso and ignores one outside", () => {
    const square = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ];
    assert.equal(pointInPolygon(5, 5, square), true);
    assert.equal(pointInPolygon(15, 5, square), false);
    assert.equal(pointInPolygon(5, 5, square.slice(0, 2)), false);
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
      hitInteriorWall({ xFt: 10, yFt: 9 }, [{ id: "w1", points: [{ xFt: 0, yFt: 5 }, { xFt: 20, yFt: 5 }] }], 1.25),
      null,
    );
  });
});
