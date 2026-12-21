import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computeBom } from "./bom.ts";
import { DEMO_GROUPS } from "./defaults.ts";
import {
  buildDigitizedGroups,
  digitizedQuantities,
  resultingBomTotal,
  reviewFromDetection,
  type DigitizerTypeReview,
} from "./digitizer-layout.ts";
import type { PlanRowsDetection } from "./import/plan-rows.ts";
import { extractTypeSpecs } from "./digitize.ts";
import { analyzeDrawingDimensions } from "./import/drawing-dims.ts";
import type { SrcText } from "./import/types.ts";

const template = structuredClone(DEMO_GROUPS[0]);

function build(types: DigitizerTypeReview[], existing = [template]) {
  return buildDigitizedGroups(types, template, {
    existingGroups: existing,
    aisleFt: 12,
    startYFt: 15,
  });
}

describe("buildDigitizedGroups", () => {
  it("hand-checked small case: one single row, 2 bays, 1 level", () => {
    const groups = build([
      {
        label: "Type A",
        manufacturer: "Mecalux",
        frameHeightIn: 192,
        beamLengthIn: 96,
        frameDepthIn: 42,
        beamLevelsIn: [96],
        rows: [{ double: false, bays: 2, count: 1 }],
      },
    ]);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].name, "Type A single");
    assert.equal(groups[0].numRows, 1);
    assert.equal(groups[0].baysPerRow, 2);
    assert.equal(groups[0].rowMultiplicity, 1);
    const { totals } = digitizedQuantities(groups);
    // By hand: 3 frames (2 bays + 1), 2 beams/level/bay = 4 beams,
    // 2 wire decks per level per bay (96" bay) = 4, no spacers on a
    // single row, 2 anchors per frame = 6, template has column
    // protectors on (3) and end protectors off (0).
    assert.deepEqual(totals, {
      uprightFrames: 3,
      beams: 4,
      decking: 4,
      rowSpacers: 0,
      anchors: 6,
      columnProtectors: 3,
      endProtectors: 0,
    });
  });

  it("mixed single/double rows with differing bays become separate groups", () => {
    // Shape of a real two-type sheet, counted by hand in the test below.
    const types: DigitizerTypeReview[] = [
      {
        label: "Type A",
        manufacturer: "Mecalux",
        frameHeightIn: 288,
        beamLengthIn: 96,
        frameDepthIn: 42,
        beamLevelsIn: [126, 202],
        rows: [
          { double: true, bays: 5, count: 5 },
          { double: false, bays: 7, count: 1 },
          { double: false, bays: 5, count: 1 },
        ],
      },
      {
        label: "Type B",
        manufacturer: "Unarco",
        frameHeightIn: 240,
        beamLengthIn: 96,
        frameDepthIn: 42,
        beamLevelsIn: [126, 202],
        rows: [
          { double: true, bays: 5, count: 6 },
          { double: false, bays: 8, count: 1 },
        ],
      },
    ];
    const groups = build(types);
    assert.deepEqual(
      groups.map((g) => [g.name, g.numRows, g.baysPerRow, g.rowMultiplicity, g.manufacturer]),
      [
        ["Type A double", 5, 5, 2, "Mecalux"],
        ["Type A single 7-bay", 1, 7, 1, "Mecalux"],
        ["Type A single 5-bay", 1, 5, 1, "Mecalux"],
        ["Type B double", 6, 5, 2, "Unarco"],
        ["Type B single", 1, 8, 1, "Unarco"],
      ],
    );
    // Row layouts stack without overlap and match numRows.
    let lastY = -Infinity;
    for (const group of groups) {
      assert.equal(group.rowLayouts.length, group.numRows);
      for (const row of group.rowLayouts) {
        assert.ok(row.yFt > lastY, "rows stack downward");
        lastY = row.yFt;
      }
    }
    const { totals, lines } = digitizedQuantities(groups);
    // By hand. Bay faces: A = 5*2*5 + 7 + 5 = 62, B = 6*2*5 + 8 = 68.
    // Frames (bays+1 per face): A = 5*2*6 + 8 + 6 = 74, B = 6*2*6 + 9 = 81.
    // Beams (2 per level per bay face, 2 drawn levels each type):
    // A = 62*2*2 = 248, B = 68*2*2 = 272. Wire decking same.
    // Row spacers (double rows, 3 per frame line over 192"): A = 5*6*3 = 90,
    // B = 6*6*3 = 108. Anchors 2/frame, column protectors 1/frame.
    assert.deepEqual(totals, {
      uprightFrames: 155,
      beams: 520,
      decking: 520,
      rowSpacers: 198,
      anchors: 310,
      columnProtectors: 155,
      endProtectors: 0,
    });
    // Beams grouped by length x face from the BOM computation.
    const beamLines = lines.filter((line) => line.partKey === "beam");
    assert.ok(beamLines.every((line) => line.description.startsWith('96" L x 4" face')));
    assert.equal(
      beamLines.reduce((sum, line) => sum + line.qty, 0),
      520,
    );
  });

  it("preview totals are the BOM totals of the groups apply inserts", () => {
    const groups = build([
      {
        label: "Type A",
        frameHeightIn: 240,
        beamLengthIn: 96,
        frameDepthIn: 42,
        beamLevelsIn: [48, 96, 144, 192],
        rows: [
          { double: true, bays: 4, count: 2 },
          { double: false, bays: 3, count: 1 },
        ],
      },
    ]);
    const preview = digitizedQuantities(groups);
    const bom = computeBom(groups);
    assert.equal(preview.digitizedTotal, bom.grandTotal);
    assert.deepEqual(
      preview.lines.map((l) => [l.groupName, l.type, l.qty]),
      bom.lines.map((l) => [l.groupName, l.type, l.qty]),
    );
    // Resulting design total honors the add/replace scope.
    const manual = [
      { id: "M1", description: "Freight", partNo: "", unitPrice: 100, qty: 1 },
    ];
    assert.equal(
      resultingBomTotal([template], groups, "replace", [], manual, []),
      computeBom(groups, [], manual, []).grandTotal,
    );
    assert.equal(
      resultingBomTotal([template], groups, "add", [], manual, []),
      computeBom([template, ...groups], [], manual, []).grandTotal,
    );
  });

  it("clamps edited counts and falls back to template spec", () => {
    const groups = build([
      {
        label: "  ",
        beamLevelsIn: [],
        rows: [{ double: false, bays: 0, count: -3 }],
      },
    ]);
    assert.equal(groups[0].name, "Type 1 single");
    assert.equal(groups[0].baysPerRow, 1);
    assert.equal(groups[0].numRows, 1);
    assert.equal(groups[0].uprightHeight, template.uprightHeight);
    assert.equal(groups[0].beamLevels.length, template.beamLevels.length);
  });
});

describe("reviewFromDetection", () => {
  const detection: PlanRowsDetection = {
    types: [
      {
        label: "Type A",
        rows: [{ double: true, bays: 5, count: 5 }],
        bayFaces: 50,
        labeledFaces: 10,
        faces: 10,
      },
      {
        label: "Type B",
        rows: [{ double: false, bays: 8, count: 1 }],
        bayFaces: 8,
        labeledFaces: 1,
        faces: 1,
      },
    ],
    faces: 11,
    bayFaces: 58,
    orientation: "vertical",
    confidence: "high",
    notes: [],
    placements: [],
    pitchPx: 80,
    faceWidthPx: 32,
  };

  it("matches per-type elevation specs by type letter", () => {
    const review = reviewFromDetection(
      detection,
      [
        { label: "Type B", manufacturer: "Unarco", frameHeightIn: 240, beamLevelsIn: [36, 84] },
        { label: "Type A", manufacturer: "Mecalux", frameHeightIn: 288, beamLevelsIn: [24, 48] },
      ],
      null,
    );
    assert.equal(review[0].manufacturer, "Mecalux");
    assert.equal(review[0].frameHeightIn, 288);
    assert.deepEqual(review[0].beamLevelsIn, [24, 48]);
    assert.equal(review[1].manufacturer, "Unarco");
    assert.equal(review[1].frameHeightIn, 240);
  });

  it("falls back to the single spec when no type specs were read", () => {
    const review = reviewFromDetection(detection, [], {
      manufacturer: "Mecalux",
      uprightHeight: 288,
      beamLength: 96,
      uprightDepth: 42,
      beamLevels: [{ height: 24 }, { height: 48 }],
    });
    assert.equal(review[0].frameHeightIn, 288);
    assert.deepEqual(review[0].beamLevelsIn, [24, 48]);
    assert.equal(review[1].frameHeightIn, 288);
  });
});

describe("extractTypeSpecs", () => {
  it("assigns each elevation and manufacturer to its type label by position", () => {
    const t = (text: string, x: number, y: number): SrcText => ({ text, x, y, layer: "OCR" });
    const texts = [
      // Elevation A (left): 24' frame, spacing column x=219
      t("24'-0\"", 124, 1418), t("8'-0\"", 327, 1169), t("42 \"", 154, 1169),
      t("64 \"", 219, 1247), t("64 \"", 219, 1342), t("52 \"", 219, 1429),
      t("52 \"", 219, 1507), t("24 \"", 219, 1564), t("24 \"", 219, 1600),
      t("76 \"", 439, 1382), t("126 \"", 439, 1538),
      t("TYPE", 180, 1700), t("A", 230, 1700), t("MECALUX", 200, 1740),
      // Elevation B (right): 20' frame, spacing column x=722
      t("20'-0\"", 628, 1454), t("8'-0\"", 817, 1241), t("42 \"", 658, 1241),
      t("48 \"", 722, 1309), t("48 \"", 722, 1381), t("48 \"", 722, 1453),
      t("48 \"", 722, 1525), t("36 \"", 722, 1588),
      t("76 \"", 929, 1382), t("126 \"", 929, 1538),
      t("TYPE B RACK ELEVATION", 700, 1700), t("UNARCO", 710, 1740),
    ];
    const specs = extractTypeSpecs(texts, analyzeDrawingDimensions(texts));
    assert.equal(specs.length, 2);
    assert.equal(specs[0].label, "Type A");
    assert.equal(specs[0].manufacturer, "Mecalux");
    assert.equal(specs[0].frameHeightIn, 288);
    assert.deepEqual(specs[0].beamLevelsIn, [126, 202]);
    assert.equal(specs[1].label, "Type B");
    assert.equal(specs[1].manufacturer, "Unarco");
    assert.equal(specs[1].frameHeightIn, 240);
    assert.deepEqual(specs[1].beamLevelsIn, [126, 202]);
  });

  it("assigns elevations left-to-right when type labels were not read", () => {
    const t = (text: string, x: number, y: number): SrcText => ({ text, x, y, layer: "PDF text" });
    const texts = [
      t("24'-0\"", 124, 1418), t("8'-0\"", 327, 1169), t("42 \"", 154, 1169),
      t("64 \"", 219, 1247), t("64 \"", 219, 1342), t("52 \"", 219, 1429),
      t("52 \"", 219, 1507), t("24 \"", 219, 1564), t("24 \"", 219, 1600),
      t("20'-0\"", 628, 1454), t("8'-0\"", 817, 1241), t("42 \"", 658, 1241),
      t("48 \"", 722, 1309), t("48 \"", 722, 1381), t("48 \"", 722, 1453),
      t("48 \"", 722, 1525), t("36 \"", 722, 1588),
    ];
    const specs = extractTypeSpecs(texts, analyzeDrawingDimensions(texts));
    assert.deepEqual(
      specs.map((spec) => [spec.label, spec.frameHeightIn, spec.beamLevelsIn.length]),
      [
        ["Type A", 288, 6],
        ["Type B", 240, 5],
      ],
    );
  });
});

describe("placement matching after review edits", () => {
  it("edited bay counts keep their drawn placement instead of stacking", () => {
    const groups = buildDigitizedGroups(
      [{
        label: "Type A",
        manufacturer: "Mecalux",
        frameHeightIn: 288,
        beamLengthIn: 96,
        frameDepthIn: 42,
        beamLevelsIn: [126, 202],
        // Reviewer corrected 5 -> 7 bays after detection placed a 5.
        rows: [{ double: false, bays: 7, count: 1 }],
      }],
      template,
      {
        existingGroups: [template],
        aisleFt: 5,
        startYFt: 15,
        plan: {
          facility: { widthFt: 224.33, lengthFt: 96, aisleWidthFt: 5 },
          placements: [
            { label: "Type A", double: false, bays: 5, xFt: 16.63, yFt: 19.4, rotation: 90 },
          ],
          ftPerPx: 0.128,
          scaleSource: "row-spacing",
          warnings: [],
        },
      },
    );
    assert.equal(groups[0].rowLayouts[0].xFt, 16.63);
    assert.equal(groups[0].rowLayouts[0].rotation, 90);
  });

  it("Type 3 label matches Type B placements and specs", () => {
    const review = reviewFromDetection(
      {
        types: [{ label: "Type 3", rows: [{ double: true, bays: 5, count: 6 }], bayFaces: 60, labeledFaces: 12, faces: 12 }],
        faces: 12, bayFaces: 60, orientation: "vertical", confidence: "medium",
        notes: [], placements: [], pitchPx: 69, faceWidthPx: 26,
      },
      [{ label: "Type B", manufacturer: "Unarco", frameHeightIn: 240, beamLengthIn: 96, frameDepthIn: 42, beamLevelsIn: [126, 202] }],
      null,
    );
    assert.equal(review[0].manufacturer, "Unarco");
    assert.equal(review[0].frameHeightIn, 240);
  });
});
