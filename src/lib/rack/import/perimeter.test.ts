import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { detectPlanLines } from "./image-outline.ts";
import { outerPerimeter, type PlanSegment } from "./perimeter.ts";

function near(actual: number, expected: number, tolerance = 1.5) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `expected ${expected} ± ${tolerance}, got ${actual}`,
  );
}

function rect(x0: number, y0: number, x1: number, y1: number): PlanSegment[] {
  const corners = [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
  return corners.map((point, index) => ({
    a: point,
    b: corners[(index + 1) % corners.length],
  }));
}

describe("outer wall perimeter", () => {
  it("keeps the building outline and drops interior walls, racks, dimensions, and the sheet frame", () => {
    const segments: PlanSegment[] = [
      ...rect(-20, -20, 220, 180),
      ...rect(0, 0, 200, 160),
      { a: { x: 0, y: 70 }, b: { x: 200, y: 70 } },
      ...rect(40, 90, 90, 120),
      { a: { x: 0, y: -8 }, b: { x: 200, y: -8 } },
      { a: { x: 20, y: -12 }, b: { x: 20, y: -4 } },
      { a: { x: 180, y: -12 }, b: { x: 180, y: -4 } },
    ];
    const outline = outerPerimeter(segments, 0.5);
    assert.ok(outline);
    assert.ok(outline.length >= 4);
    const xs = outline.map((point) => point.x);
    const ys = outline.map((point) => point.y);
    near(Math.min(...xs), 0, 1);
    near(Math.max(...xs), 200, 1);
    near(Math.min(...ys), 0, 1);
    near(Math.max(...ys), 160, 1);
    assert.ok(Math.min(...xs) > -5);
    assert.ok(Math.min(...ys) > -5);
  });

  it("keeps a real angled corner instead of forcing a rectangle", () => {
    const segments: PlanSegment[] = [
      { a: { x: 0, y: 0 }, b: { x: 100, y: 0 } },
      { a: { x: 100, y: 0 }, b: { x: 100, y: 40 } },
      { a: { x: 100, y: 40 }, b: { x: 70, y: 80 } },
      { a: { x: 70, y: 80 }, b: { x: 0, y: 80 } },
      { a: { x: 0, y: 80 }, b: { x: 0, y: 0 } },
      { a: { x: 20, y: 20 }, b: { x: 60, y: 20 } },
    ];
    const outline = outerPerimeter(segments, 0.5);
    assert.ok(outline);
    assert.ok(
      outline.some((point) => Math.abs(point.x - 70) < 2 && Math.abs(point.y - 80) < 2),
      "angled corner should remain",
    );
    assert.ok(
      outline.some((point) => Math.abs(point.x - 100) < 2 && Math.abs(point.y - 40) < 2),
      "angled corner should remain",
    );
  });

  it("traces only the building in a cluttered scan", () => {
    const width = 180;
    const height = 140;
    const rgba = new Uint8ClampedArray(width * height * 4);
    rgba.fill(255);
    const paint = (x: number, y: number) => {
      if (x < 0 || y < 0 || x >= width || y >= height) return;
      const offset = (y * width + x) * 4;
      rgba[offset] = 0;
      rgba[offset + 1] = 0;
      rgba[offset + 2] = 0;
      rgba[offset + 3] = 255;
    };
    const hline = (y: number, x0: number, x1: number) => {
      for (let x = x0; x <= x1; x++) paint(x, y);
    };
    const vline = (x: number, y0: number, y1: number) => {
      for (let y = y0; y <= y1; y++) paint(x, y);
    };
    hline(2, 2, 177);
    hline(137, 2, 177);
    vline(2, 2, 137);
    vline(177, 2, 137);
    hline(24, 30, 150);
    hline(110, 30, 150);
    vline(30, 24, 110);
    vline(150, 24, 110);
    hline(60, 30, 150);
    hline(70, 50, 90);
    hline(95, 50, 90);
    vline(50, 70, 95);
    vline(90, 70, 95);
    hline(8, 30, 150);
    vline(40, 6, 12);
    vline(140, 6, 12);
    const lines = detectPlanLines(width, height, rgba);
    assert.equal(lines.length, 1);
    const xs = lines[0].map((point) => point.x);
    const ys = lines[0].map((point) => point.y);
    near(Math.min(...xs), 30, 4);
    near(Math.max(...xs), 150, 4);
    near(Math.min(...ys), 24, 4);
    near(Math.max(...ys), 110, 4);
  });
});
