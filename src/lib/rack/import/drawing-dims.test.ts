import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { analyzeDrawingDimensions } from "./drawing-dims.ts";
import type { SrcText } from "./types.ts";

// Synthetic sheet mirroring a real CAD layout's dimension strings/positions
// (two elevations, partial text layer). Not the customer's file.
function sheetTexts(): SrcText[] {
  const t = (text: string, x: number, y: number): SrcText => ({ text, x, y, layer: "PDF text" });
  return [
    // Elevation A: 24' frame, 8' beam, 42" depth, spacing column x=219
    t("24'-0\"", 124, 1418),
    t("8'-0\"", 327, 1169),
    t("42 \"", 154, 1169),
    t("64 \"", 219, 1247),
    t("64 \"", 219, 1342),
    t("52 \"", 219, 1429),
    t("52 \"", 219, 1507),
    t("24 \"", 219, 1564),
    t("24 \"", 219, 1600),
    t("126 \"", 439, 1538),
    // Elevation B: 20' frame, spacing column x=722
    t("20'-0\"", 628, 1454),
    t("8'-0\"", 817, 1241),
    t("42 \"", 658, 1241),
    t("48 \"", 722, 1309),
    t("48 \"", 722, 1381),
    t("48 \"", 722, 1453),
    t("48 \"", 722, 1525),
    t("36 \"", 722, 1588),
    t("76 \"", 929, 1382),
    // Plan / title dims
    t("112'-2\"", 900, 300),
    t("28'-11\"", 500, 200),
    t("RACKING LAYOUT", 2418, 1488),
  ];
}

describe("analyzeDrawingDimensions", () => {
  it("finds both elevations with frame, beam, depth, and level elevations", () => {
    const analysis = analyzeDrawingDimensions(sheetTexts());
    assert.equal(analysis.elevations.length, 2);
    const [a, b] = analysis.elevations;
    assert.equal(a.frameHeightIn, 288);
    assert.equal(a.beamLengthIn, 96);
    assert.equal(a.frameDepthIn, 42);
    assert.deepEqual(a.levelSpacingsIn, [64, 64, 52, 52, 24, 24]);
    assert.deepEqual(a.beamElevationsIn, [24, 48, 100, 152, 216, 280]);
    assert.equal(b.frameHeightIn, 240);
    assert.deepEqual(b.levelSpacingsIn, [48, 48, 48, 48, 36]);
    assert.deepEqual(b.beamElevationsIn, [36, 84, 132, 180, 228]);
  });

  it("keeps plan dimensions unassigned instead of forcing them into specs", () => {
    const analysis = analyzeDrawingDimensions(sheetTexts());
    const unassigned = analysis.unassigned.map((m) => m.raw);
    assert.ok(unassigned.includes("112'-2\""));
    assert.ok(unassigned.includes("28'-11\""));
  });

  it("reads every dimension string on the sheet", () => {
    const analysis = analyzeDrawingDimensions(sheetTexts());
    assert.equal(analysis.measurements.length, 21);
  });

  it("splits two elevation chains stacked on the same dimension line", () => {
    const t = (text: string, x: number, y: number): SrcText => ({ text, x, y, layer: "PDF text" });
    const analysis = analyzeDrawingDimensions([
      t("16'-0\"", 1469, 860),
      t("8'-0\"", 1537, 683),
      t("42 \"", 1364, 683),
      t("60 \"", 1652, 952),
      t("60 \"", 1652, 862),
      t("60 \"", 1652, 772),
      t("16'-0\"", 1469, 1292),
      t("8'-0\"", 1537, 1114),
      t("42 \"", 1364, 1114),
      t("48 \"", 1652, 1176),
      t("54 \"", 1652, 1253),
      t("90 \"", 1652, 1361),
    ]);
    assert.equal(analysis.elevations.length, 2);
    const [a, b] = analysis.elevations;
    assert.deepEqual(a.levelSpacingsIn, [60, 60, 60]);
    assert.deepEqual(a.beamElevationsIn, [60, 120, 180]);
    assert.equal(a.frameHeightIn, 192);
    assert.equal(a.frameDepthIn, 42);
    assert.equal(a.beamLengthIn, 96);
    assert.deepEqual(b.levelSpacingsIn, [48, 54, 90]);
    assert.deepEqual(b.beamElevationsIn, [90, 144]);
    assert.equal(b.frameHeightIn, 192);
    assert.equal(b.frameDepthIn, 42);
    assert.equal(b.beamLengthIn, 96);
  });
});
