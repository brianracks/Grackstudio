import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computeBom } from "../bom.ts";
import { DEMO_GROUPS } from "../defaults.ts";
import { applySpecsToGroups, parseSpecSheet } from "./documents.ts";
import { detectPlanLines } from "./image-outline.ts";
import { scaleFromNearbyDimensions, lockMeasuredWalls } from "./measure.ts";
import { parseRackSpec } from "./specs.ts";
import type { InterpretedPlan } from "./types.ts";

function near(actual: number, expected: number, tolerance = 0.05) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `expected ${expected} ± ${tolerance}, got ${actual}`,
  );
}

describe("automatic wall measurements", () => {
  it("sets the scale from a dimension written next to a line", () => {
    const feetPerUnit = scaleFromNearbyDimensions(
      [{ layer: "WALL", closed: false, points: [{ x: 0, y: 0 }, { x: 100, y: 0 }] }],
      [{ x: 50, y: 2, text: "10'-0\"", layer: "DIM" }],
    );
    assert.ok(feetPerUnit);
    near(feetPerUnit ?? 0, 0.1);
  });

  it("stretches a wall edge to the dimension printed beside it", () => {
    const plan: InterpretedPlan = {
      walls: [
        {
          id: "wall-1",
          role: "interior",
          closed: false,
          points: [
            { x: 0, y: 0 },
            { x: 90, y: 0 },
          ],
          lengthsFt: [9],
        },
      ],
      racks: [],
      warnings: [],
      feetPerUnit: 0.1,
      yUp: false,
      widthFt: 9,
      lengthFt: 1,
    };
    const locked = lockMeasuredWalls(plan, [{ x: 45, y: 1, text: "10'-0\"", layer: "DIM" }]);
    near(locked.walls[0].lengthsFt[0], 10);
    near(locked.walls[0].points[1].x, 100);
  });

  it("finds the rectangle and an interior wall in a scan", () => {
    const width = 100;
    const height = 80;
    const rgba = new Uint8ClampedArray(width * height * 4);
    rgba.fill(255);
    const paint = (x: number, y: number) => {
      const offset = (y * width + x) * 4;
      rgba[offset] = 0;
      rgba[offset + 1] = 0;
      rgba[offset + 2] = 0;
      rgba[offset + 3] = 255;
    };
    for (let x = 10; x <= 70; x++) {
      paint(x, 12);
      paint(x, 51);
      paint(x, 32);
    }
    for (let y = 12; y <= 51; y++) {
      paint(10, y);
      paint(70, y);
    }
    const lines = detectPlanLines(width, height, rgba);
    assert.ok(lines.some((path) => path.length >= 4));
    assert.ok(lines.some((path) => path.length === 2 && path.every((point) => point.y === 32)));
  });
});

describe("spec sheets", () => {
  it("reads capacities and a spreadsheet row", () => {
    const note = parseRackSpec('96" beam, 5000 lb beam, 42"x192" frame, 15000 lb upright');
    assert.equal(note.beamLengthIn, 96);
    assert.equal(note.beamCapacityLb, 5000);
    assert.equal(note.frameDepthIn, 42);
    assert.equal(note.frameHeightIn, 192);
    assert.equal(note.uprightCapacityLb, 15000);
    const sheet = parseSpecSheet("beam,capacity,elevations\n96,5000,\"60, 120, 180\"");
    assert.equal(sheet.beamLengthIn, 96);
    assert.equal(sheet.beamCapacityLb, 5000);
    assert.deepEqual(sheet.elevationsIn, [60, 120, 180]);
  });

  it("updates the matching rack and the bill of materials", () => {
    const groups = applySpecsToGroups(DEMO_GROUPS, {
      beamLengthIn: 96,
      beamCapacityLb: 6500,
      frameHeightIn: 192,
      uprightCapacityLb: 18000,
      elevationsIn: [48, 96, 144],
    });
    assert.equal(groups[0].beamCapacity, 6500);
    assert.equal(groups[0].uprightCapacityLb, 18000);
    assert.equal(groups[0].uprightHeight, 192);
    assert.deepEqual(
      groups[0].beamLevels.map((level) => level.height),
      [48, 96, 144],
    );
    const bom = computeBom(groups);
    const beam = bom.lines.find((line) => line.type === "Step Beam");
    const upright = bom.lines.find((line) => line.type === "Upright Frame");
    assert.ok(beam?.description.replace(/,/g, "").includes("6500"));
    assert.ok(upright?.description.replace(/,/g, "").includes("18000"));
  });
});
