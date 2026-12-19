import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildDigitizedPlanLayout, findPlanScaleNotes } from "./digitizer-plan.ts";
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
    // Row centre is the drawing's row centre; RowLayout stores the
    // unrotated box's top-left so the rotated row lands in place.
    const centerX = (100 + 18 - 50) * layout.ftPerPx;
    const centerY = (200 + 667 / 2 - 100) * layout.ftPerPx;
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
