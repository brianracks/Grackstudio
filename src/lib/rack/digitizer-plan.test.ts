import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildDigitizedPlanLayout,
  findAisleWidthFt,
  findPlanScaleNotes,
} from "./digitizer-plan.ts";
import { detectPlanFootprint } from "./import/plan-footprint.ts";
import type { PlanRowsDetection } from "./import/plan-rows.ts";
import type { SrcText } from "./import/types.ts";

describe("plan scale notes", () => {
  it("reads SCALE: 1/8\"1' even when OCR drops the equals sign", () => {
    const texts: SrcText[] = [
      { text: "SCALE:", x: 383, y: 1565, layer: "OCR" },
      { text: "1/8\"1'", x: 468, y: 1564, layer: "OCR" },
    ];
    const notes = findPlanScaleNotes(texts);
    assert.equal(notes.length, 1);
    assert.equal(notes[0].paperInchesPerFoot, 0.125);
  });
});

describe("buildDigitizedPlanLayout", () => {
  const detection: PlanRowsDetection = {
    types: [],
    faces: 1,
    bayFaces: 8,
    orientation: "vertical",
    confidence: "high",
    notes: [],
    pitchPx: 83.3,
    faceWidthPx: 36.5,
    placements: [
      { label: "Type A", double: false, bays: 8, x: 100, y: 200, width: 36, height: 667 },
    ],
  };
  const footprint = { left: 50, top: 100, right: 1085, bottom: 1499, outline: null };
  const rasterScale = 1.157407; // 3000px over 2592pt

  it("uses the drawing's own scale and places a vertical row as drawn", () => {
    const texts: SrcText[] = [
      { text: "SCALE:", x: 383, y: 1565, layer: "OCR" },
      { text: "1/8\"1'", x: 468, y: 1564, layer: "OCR" },
    ];
    const layout = buildDigitizedPlanLayout({
      detection,
      footprint,
      texts,
      rasterScale,
      beamLengthIn: 96,
    });
    assert.ok(layout);
    assert.equal(layout.scaleSource, "paper-scale");
    assert.ok(Math.abs(layout.ftPerPx - 0.096) < 0.001);
    // 1035px × 1400px at 0.096 ft/px snaps to 99'-6" × 134'-6"
    assert.equal(layout.facility.widthFt, 99.5);
    const placed = layout.placements[0];
    assert.equal(placed.rotation, 90);
    // Across-axis centre is the drawing's; along the row the start
    // edge anchors at its drawn position. RowLayout stores the
    // unrotated box's top-left so the rotated row lands in place.
    const centerX = (100 + 18 - 50) * layout.ftPerPx;
    const centerY = (200 - 100) * layout.ftPerPx + 32;
    assert.ok(Math.abs(placed.xFt - (centerX - 32)) < 0.05);
    assert.ok(Math.abs(placed.yFt - (centerY - 1.75)) < 0.05);
  });

  it("falls back to bay pitch when no scale note is readable", () => {
    const layout = buildDigitizedPlanLayout({
      detection,
      footprint,
      texts: [],
      rasterScale,
      beamLengthIn: 96,
    });
    assert.ok(layout);
    assert.equal(layout.scaleSource, "bay-pitch");
    assert.ok(Math.abs(layout.ftPerPx - 8 / 83.3) < 0.001);
  });
});

describe("rev3-geometry synthetic sheet", () => {
  it("row-spacing scale, 5 ft aisles, doubled dimension snap, N-S rows inside", () => {
    // 14 physical rows like the rev3 sheet: A single + 5 doubles +
    // single, B 6 doubles + single, centres 101.5px apart across the
    // plan (13 ft = 8 ft double depth + 5 ft aisle), bay pitch along
    // the row stretched to 69px. Building 1756 x 772 px.
    const placements: PlanRowsDetection["placements"] = [];
    let x = 431;
    const add = (label: string, double: boolean, bays: number, gapAfter: number) => {
      placements.push({
        label, double, bays, x, y: 268,
        width: double ? 60 : 26, height: bays * 69,
      });
      x += (double ? 60 : 26) + gapAfter;
    };
    add("Type A", false, 7, 41);
    for (let i = 0; i < 5; i++) add("Type A", true, 5, 41.5);
    add("Type A", false, 5, 180);
    for (let i = 0; i < 6; i++) add("Type B", true, 5, 41.5);
    add("Type B", false, 8, 0);
    const detection: PlanRowsDetection = {
      types: [], faces: 25, bayFaces: 130, orientation: "vertical",
      confidence: "high", notes: [], pitchPx: 69, faceWidthPx: 26,
      placements,
    };
    const texts: SrcText[] = Array.from({ length: 11 }, (_, i) => ({
      text: '60 "', x: 400 + i * 100, y: 349, layer: "PDF text",
    }));
    assert.equal(findAisleWidthFt(texts), 5);
    const layout = buildDigitizedPlanLayout({
      detection,
      footprint: { left: 158, top: 259, right: 1914, bottom: 1031, outline: null },
      texts,
      rasterScale: 1.157407,
      beamLengthIn: 96,
      dimensionFeet: [112.17, 112.17, 96],
    });
    assert.ok(layout);
    assert.equal(layout.scaleSource, "row-spacing");
    assert.equal(layout.facility.aisleWidthFt, 5);
    assert.ok(Math.abs(layout.facility.widthFt - 224.33) < 0.1, `${layout.facility.widthFt}`);
    assert.equal(layout.facility.lengthFt, 96);
    assert.equal(layout.placements.length, 14);
    assert.deepEqual(layout.warnings, []);
    for (const placed of layout.placements) {
      assert.equal(placed.rotation, 90);
      const centerX = placed.xFt + placed.bays * 4;
      assert.ok(centerX > 0 && centerX < layout.facility.widthFt, placed.label);
    }
  });

  it("footprint unions compartments split by a demising partition", () => {
    const width = 1200;
    const height = 600;
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    const wall = (x: number, y: number) => {
      const i = (y * width + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = 40;
      data[i + 3] = 255;
    };
    for (let x = 100; x <= 1100; x++) { wall(x, 100); wall(x, 500); }
    for (let y = 100; y <= 500; y++) { wall(100, y); wall(1100, y); wall(600, y); }
    const pixels = { data, width, height };
    const westOnly = detectPlanFootprint(pixels, { x: 300, y: 300 });
    assert.ok(westOnly);
    assert.ok(westOnly.right < 650, `single seed stops at partition: ${westOnly.right}`);
    const union = detectPlanFootprint(pixels, [
      { x: 300, y: 300 },
      { x: 900, y: 300 },
    ]);
    assert.ok(union);
    assert.ok(union.left <= 105 && union.right >= 1095, JSON.stringify(union));
    assert.ok(union.top <= 105 && union.bottom >= 495);
  });
});
