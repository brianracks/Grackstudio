import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { detectPlanRows, type PixelText, type RasterPixels } from "./plan-rows.ts";

// Synthetic CAD-style sheet drawn pixel by pixel: colored ladder faces
// (red side lines, blue rungs) with a black type letter in each bay
// cell, mirroring how rack layout plans are drawn. Not a customer file.

const CELL_W = 60;
const PITCH = 150;
const TOP = 100;

class Sheet {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.data = new Uint8ClampedArray(width * height * 4).fill(255);
  }
  set(x: number, y: number, r: number, g: number, b: number) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const i = (y * this.width + x) * 4;
    this.data[i] = r;
    this.data[i + 1] = g;
    this.data[i + 2] = b;
    this.data[i + 3] = 255;
  }
  rect(x0: number, y0: number, x1: number, y1: number, r: number, g: number, b: number) {
    for (let y = Math.round(y0); y <= Math.round(y1); y++)
      for (let x = Math.round(x0); x <= Math.round(x1); x++) this.set(x, y, r, g, b);
  }
  line(x0: number, y0: number, x1: number, y1: number, thick: number, r: number, g: number, b: number) {
    const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
    for (let s = 0; s <= steps; s++) {
      const x = x0 + ((x1 - x0) * s) / steps;
      const y = y0 + ((y1 - y0) * s) / steps;
      this.rect(x - thick / 2, y - thick / 2, x + thick / 2, y + thick / 2, r, g, b);
    }
  }
  letter(kind: "A" | "B", cx: number, cy: number) {
    if (kind === "A") {
      // ~36 wide x 34 tall, like the printed cell letters: apex, legs, crossbar.
      this.line(cx, cy - 15, cx - 16, cy + 15, 3, 0, 0, 0);
      this.line(cx, cy - 15, cx + 16, cy + 15, 3, 0, 0, 0);
      this.line(cx - 10, cy + 5, cx + 10, cy + 5, 3, 0, 0, 0);
    } else {
      // ~30 wide x 34 tall: left stem, three bars, right bowl edges.
      this.line(cx - 13, cy - 15, cx - 13, cy + 15, 3, 0, 0, 0);
      this.line(cx - 13, cy - 14, cx + 11, cy - 14, 3, 0, 0, 0);
      this.line(cx - 13, cy, cx + 11, cy, 3, 0, 0, 0);
      this.line(cx - 13, cy + 14, cx + 11, cy + 14, 3, 0, 0, 0);
      this.line(cx + 13, cy - 14, cx + 13, cy, 3, 0, 0, 0);
      this.line(cx + 13, cy, cx + 13, cy + 14, 3, 0, 0, 0);
    }
  }
  /** One row face: red sides, blue rungs, letter per bay. Returns cell centers. */
  face(x: number, bays: number, kind: "A" | "B", top = TOP): Array<{ x: number; y: number }> {
    const bottom = top + bays * PITCH;
    this.rect(x - 1, top, x + 1, bottom, 255, 0, 0);
    this.rect(x + CELL_W - 1, top, x + CELL_W + 1, bottom, 255, 0, 0);
    const centers = [];
    for (let k = 0; k <= bays; k++) {
      this.rect(x, top + k * PITCH - 2, x + CELL_W, top + k * PITCH + 2, 0, 0, 255);
      if (k < bays) {
        const cy = top + k * PITCH + PITCH / 2;
        this.letter(kind, x + CELL_W / 2, cy);
        centers.push({ x: x + CELL_W / 2, y: cy });
      }
    }
    return centers;
  }
  pixels(): RasterPixels {
    return { data: this.data, width: this.width, height: this.height };
  }
}

/**
 * Hand-counted layout:
 *   Type A: 1 single row x 3 bays + 1 double row x 2 bays = 7 bay faces
 *   Type B: 2 double rows x 4 bays = 16 bay faces
 */
function syntheticSheet(): { sheet: Sheet; centersA: Array<{ x: number; y: number }> } {
  const sheet = new Sheet(1600, 1100);
  const centersA = sheet.face(100, 3, "A");
  sheet.face(300, 2, "A");
  sheet.face(384, 2, "A"); // flue gap 24 -> double with previous
  sheet.face(600, 4, "B");
  sheet.face(684, 4, "B");
  sheet.face(900, 4, "B");
  sheet.face(984, 4, "B");
  return { sheet, centersA };
}

describe("detectPlanRows", () => {
  it("counts rows and bays by type from colored ladders and cell letters", () => {
    const { sheet } = syntheticSheet();
    const result = detectPlanRows(sheet.pixels());
    assert.ok(result);
    assert.equal(result.orientation, "vertical");
    assert.equal(result.faces, 7);
    assert.equal(result.bayFaces, 23);
    const a = result.types.find((t) => t.label === "Type A");
    const b = result.types.find((t) => t.label === "Type B");
    assert.ok(a && b);
    assert.equal(a.bayFaces, 7);
    assert.deepEqual(
      [...a.rows].sort((x, y) => Number(y.double) - Number(x.double)),
      [
        { double: true, bays: 2, count: 1 },
        { double: false, bays: 3, count: 1 },
      ],
    );
    assert.equal(b.bayFaces, 16);
    assert.deepEqual(b.rows, [{ double: true, bays: 4, count: 2 }]);
  });

  it("returns row placements with pixel boxes, pitch, and face width", () => {
    const { sheet } = syntheticSheet();
    const result = detectPlanRows(sheet.pixels());
    assert.ok(result);
    assert.equal(result.placements.length, 4);
    assert.equal(result.pitchPx, PITCH);
    assert.equal(result.faceWidthPx, CELL_W);
    const aDouble = result.placements.find((p) => p.label === "Type A" && p.double);
    assert.ok(aDouble);
    assert.equal(aDouble.bays, 2);
    assert.ok(Math.abs(aDouble.x - 300) < 4);
    assert.ok(Math.abs(aDouble.y - TOP) < 4);
    assert.ok(aDouble.width > CELL_W * 1.5);
    assert.ok(Math.abs(aDouble.height - 2 * PITCH) < 6);
    const bRows = result.placements.filter((p) => p.label === "Type B");
    assert.equal(bRows.length, 2);
    assert.ok(Math.abs(bRows[0].x - 600) < 4);
    assert.ok(Math.abs(bRows[1].x - 900) < 4);
  });

  it("trims hand-drawn extensions past the last lettered cell", () => {
    const { sheet } = syntheticSheet();
    // Annotation strokes extending the Type A double row by two cells:
    // side lines and rungs, but no letters.
    for (const x of [300, 384]) {
      sheet.rect(x - 1, TOP + 2 * PITCH, x + 1, TOP + 4 * PITCH, 255, 0, 0);
      sheet.rect(x + CELL_W - 1, TOP + 2 * PITCH, x + CELL_W + 1, TOP + 4 * PITCH, 255, 0, 0);
      for (const k of [3, 4]) {
        sheet.rect(x, TOP + k * PITCH - 2, x + CELL_W, TOP + k * PITCH + 2, 0, 0, 255);
      }
    }
    const result = detectPlanRows(sheet.pixels());
    assert.ok(result);
    const a = result.types.find((t) => t.label === "Type A");
    assert.ok(a);
    assert.equal(a.bayFaces, 7);
  });

  it("names glyph clusters from single-letter words when supplied", () => {
    const { sheet, centersA } = syntheticSheet();
    const texts: PixelText[] = centersA.map((c) => ({ x: c.x, y: c.y, text: "C" }));
    const result = detectPlanRows(sheet.pixels(), texts);
    assert.ok(result);
    assert.ok(result.types.some((t) => t.label === "Type C" && t.bayFaces === 7));
    assert.ok(result.types.some((t) => t.label === "Type B" && t.bayFaces === 16));
  });

  it("detects horizontal rows on a transposed sheet", () => {
    const { sheet } = syntheticSheet();
    const transposed = new Sheet(sheet.height, sheet.width);
    for (let y = 0; y < sheet.height; y++) {
      for (let x = 0; x < sheet.width; x++) {
        const i = (y * sheet.width + x) * 4;
        transposed.set(y, x, sheet.data[i], sheet.data[i + 1], sheet.data[i + 2]);
      }
    }
    const result = detectPlanRows(transposed.pixels());
    assert.ok(result);
    assert.equal(result.orientation, "horizontal");
    assert.equal(result.bayFaces, 23);
    assert.deepEqual(
      result.types.map((t) => t.bayFaces).sort((x, y) => x - y),
      [7, 16],
    );
  });

  it("returns null for a blank sheet and for black-and-white ladders", () => {
    const blank = new Sheet(800, 600);
    assert.equal(detectPlanRows(blank.pixels()), null);
    const bw = new Sheet(800, 600);
    // Same ladder geometry in black: no colored ink to segment.
    bw.rect(99, TOP, 101, TOP + 3 * PITCH, 0, 0, 0);
    bw.rect(159, TOP, 161, TOP + 3 * PITCH, 0, 0, 0);
    for (let k = 0; k <= 3; k++) bw.rect(100, TOP + k * PITCH - 2, 160, TOP + k * PITCH + 2, 0, 0, 0);
    assert.equal(detectPlanRows(bw.pixels()), null);
  });
});
