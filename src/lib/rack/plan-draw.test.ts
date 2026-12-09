import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  alongAxisAngle,
  formatPlanLength,
  hitInteriorWall,
  nextPlanPoint,
  parsePlanLength,
  outwardPlanNormal,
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
