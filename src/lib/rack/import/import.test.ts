import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { pathToFileURL } from "node:url";
import { GlobalWorkerOptions } from "pdfjs-dist/legacy/build/pdf.mjs";
import { computeBom } from "../bom.ts";
import { buildFloorPlanPdf } from "../floor-plan-pdf.ts";
import { DEMO_GROUPS, DEFAULT_FACILITY } from "../defaults.ts";
import type { ConfigGroup, Facility } from "../types.ts";
import { designFromPlan, designFromProject, type DesignSlice } from "./apply.ts";
import { interpretDrawing } from "./detect.ts";
import { parseDxfText, readInsertAttributes } from "./dxf.ts";
import { mergeCollinear, pairDoubleWalls } from "./geometry.ts";
import { suggestOutline } from "./image-outline.ts";
import { parsePdfBytes } from "./pdf.ts";
import { encodeLayoutKeyword, decodeLayoutKeyword } from "./pdf-meta.ts";
import { parseProjectJson } from "./parse.ts";
import { parseRackSpec } from "./specs.ts";
import { feetPerInsunits, parsePaperScale } from "./units.ts";
import type { InterpretedPlan } from "./types.ts";

const require = createRequire(import.meta.url);
GlobalWorkerOptions.workerSrc = pathToFileURL(
  require.resolve("pdfjs-dist/legacy/build/pdf.worker.mjs"),
).href;

const dxfPath = fileURLToPath(new URL("./fixtures/warehouse.dxf", import.meta.url));
const pdfPath = fileURLToPath(new URL("./fixtures/warehouse.pdf", import.meta.url));

const current: DesignSlice = {
  facility: { ...DEFAULT_FACILITY },
  groups: DEMO_GROUPS,
  safetyElements: [],
  buildingFeatures: [],
  manualBomLines: [],
};

function qty(lines: ReturnType<typeof computeBom>["lines"], type: string): number {
  return lines.filter((line) => line.type === type).reduce((sum, line) => sum + line.qty, 0);
}

function near(actual: number, expected: number, tolerance = 0.15) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `expected ${expected} ± ${tolerance}, got ${actual}`,
  );
}

describe("floor plan import", () => {
  it("reads scale notes and DXF units", () => {
    assert.equal(feetPerInsunits(1).feetPerUnit, 1 / 12);
    assert.equal(feetPerInsunits(2).feetPerUnit, 1);
    near(feetPerInsunits(4).feetPerUnit, 1 / 304.8, 1e-9);
    const eighth = parsePaperScale('1/8" = 1\'-0"');
    assert.ok(eighth);
    near(eighth.feetPerInch, 8, 1e-9);
    near(eighth.feetPerPoint, 8 / 72, 1e-9);
    const engineering = parsePaperScale("SCALE 1 in = 20 ft");
    assert.ok(engineering);
    near(engineering.feetPerInch, 20, 1e-9);
  });

  it("reads beam, frame, and elevation notes", () => {
    const beam = parseRackSpec('96" BEAM');
    assert.equal(beam.beamLengthIn, 96);
    const frame = parseRackSpec('42"x192" FRAME');
    assert.equal(frame.frameDepthIn, 42);
    assert.equal(frame.frameHeightIn, 192);
    const levels = parseRackSpec('3 LEVELS @ 60", 120", 180"');
    assert.equal(levels.levelCount, 3);
    assert.deepEqual(levels.elevationsIn, [60, 120, 180]);
    const elev = parseRackSpec("ELEV 60, 120, 180");
    assert.deepEqual(elev.elevationsIn, [60, 120, 180]);
  });

  it("merges collinear walls and pairs double-line walls", () => {
    const merged = mergeCollinear(
      [
        { a: { x: 0, y: 0 }, b: { x: 10, y: 0 } },
        { a: { x: 10, y: 0 }, b: { x: 20, y: 0 } },
        { a: { x: 20, y: 0.2 }, b: { x: 30, y: 0 } },
      ],
      0.5,
    );
    assert.equal(merged.length, 1);
    const ends = [merged[0].a.x, merged[0].b.x].sort((a, b) => a - b);
    near(ends[0], 0, 0.01);
    near(ends[1], 30, 0.01);
    const paired = pairDoubleWalls(
      [
        { a: { x: 0, y: 0 }, b: { x: 480, y: 0 } },
        { a: { x: 0, y: 6 }, b: { x: 480, y: 6 } },
      ],
      3,
      18,
    );
    assert.equal(paired.centerlines.length, 1);
    assert.equal(paired.leftovers.length, 0);
    near(paired.centerlines[0].a.y, 3, 0.01);
    near(paired.centerlines[0].b.x - paired.centerlines[0].a.x, 480, 0.01);
  });

  it("imports the warehouse DXF into walls, racks, and a BOM", () => {
    const dxf = readFileSync(dxfPath, "utf8");
    const attributes = readInsertAttributes(dxf);
    assert.equal(attributes.length, 1);
    assert.equal(attributes[0].find((item) => item.tag === "BEAM")?.value, '144" BEAM');
    const parsed = parseDxfText(dxf, "warehouse.dxf");
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    const plan = interpretDrawing(parsed.source);
    assertWallsAndRacks(plan);
    const applied = designFromPlan(plan, parsed.source, current, { mode: "replace" });
    assert.equal(applied.groups.length, 2);
    const rack96 = applied.groups.find((group) => group.beamLength === 96);
    const rack144 = applied.groups.find((group) => group.beamLength === 144);
    assert.ok(rack96 && rack144);
    near(rack96.rowLayouts[0].xFt, 15);
    near(rack96.rowLayouts[0].yFt, 61.5);
    assert.equal(rack96.rowLayouts[0].rotation, 0);
    near(rack144.rowLayouts[0].xFt, 15);
    near(rack144.rowLayouts[0].yFt, 42.667);
    const bom = computeBom(applied.groups);
    assert.equal(qty(bom.lines, "Upright Frame"), 9);
    assert.equal(qty(bom.lines, "Step Beam"), 36);
    assert.equal(qty(bom.lines, "Wire Decking"), 42);
    assert.equal(qty(bom.lines, "Floor Concrete Anchor"), 18);
    assert.equal(qty(bom.lines, "Column Base Guard"), 0);
  });

  it("imports the vector PDF fixture the same way", async () => {
    const bytes = new Uint8Array(readFileSync(pdfPath));
    const parsed = await parsePdfBytes(bytes, "warehouse.pdf");
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    if (parsed.source.kind === "project") {
      assert.fail("expected a vector drawing");
    }
    assert.equal(parsed.source.needsScale, false);
    const plan = interpretDrawing(parsed.source);
    assertWallsAndRacks(plan);
    const applied = designFromPlan(plan, parsed.source, current, { mode: "replace" });
    const bom = computeBom(applied.groups);
    assert.equal(qty(bom.lines, "Upright Frame"), 9);
    assert.equal(qty(bom.lines, "Step Beam"), 36);
    assert.equal(qty(bom.lines, "Wire Decking"), 42);
    assert.equal(qty(bom.lines, "Floor Concrete Anchor"), 18);
  });

  it("round-trips an exported floor plan through the embedded layout", async () => {
    const facility: Facility = {
      widthFt: 100,
      lengthFt: 80,
      aisleWidthFt: 12,
      outline: [
        { xFt: 0, yFt: 0 },
        { xFt: 100, yFt: 0 },
        { xFt: 100, yFt: 80 },
        { xFt: 0, yFt: 80 },
      ],
      interiorWalls: [
        {
          id: "aisle",
          points: [
            { xFt: 10, yFt: 20 },
            { xFt: 40, yFt: 20 },
          ],
        },
      ],
    };
    const group: ConfigGroup = {
      ...DEMO_GROUPS[0],
      id: "A1",
      beamLength: 96,
      uprightDepth: 42,
      uprightHeight: 192,
      baysPerRow: 4,
      numRows: 1,
      beamLevels: [
        { height: 60, faceHeight: '4"', pinType: "4P", description: "Level 1" },
        { height: 120, faceHeight: '4"', pinType: "4P", description: "Level 2" },
        { height: 180, faceHeight: '4"', pinType: "4P", description: "Level 3" },
      ],
      rowLayouts: [{ id: "R1", xFt: 15, yFt: 20, rotation: 0 }],
    };
    const doc = buildFloorPlanPdf({
      name: "Warehouse A",
      date: new Date(2026, 11, 9),
      facility,
      groups: [group],
      safety: [],
      features: [],
      manualBomLines: [],
    });
    const parsed = await parsePdfBytes(new Uint8Array(doc.output("arraybuffer")), "plan.pdf");
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.equal(parsed.source.kind, "project");
    if (parsed.source.kind !== "project") return;
    const applied = designFromProject(parsed.source, current, { mode: "replace" });
    assert.equal(applied.facility.widthFt, 100);
    assert.equal(applied.facility.lengthFt, 80);
    assert.equal(applied.facility.interiorWalls?.length, 1);
    assert.equal(applied.groups[0].beamLength, 96);
    assert.equal(applied.groups[0].uprightDepth, 42);
    assert.equal(applied.groups[0].uprightHeight, 192);
    assert.equal(applied.groups[0].baysPerRow, 4);
    assert.deepEqual(
      applied.groups[0].beamLevels.map((level) => level.height),
      [60, 120, 180],
    );
    near(applied.groups[0].rowLayouts[0].xFt, 15, 0.01);
    const bom = computeBom(applied.groups);
    assert.equal(qty(bom.lines, "Upright Frame"), 5);
    assert.equal(qty(bom.lines, "Step Beam"), 24);
    assert.equal(qty(bom.lines, "Wire Decking"), 24);
    assert.equal(qty(bom.lines, "Floor Concrete Anchor"), 10);
  });

  it("still reads a RackCraft layout file", () => {
    const text = JSON.stringify({
      version: 2,
      facility: { widthFt: 90, lengthFt: 70, aisleWidthFt: 12 },
      groups: [{ ...DEMO_GROUPS[0], beamLength: 108 }],
      safetyElements: [],
      buildingFeatures: [],
      manualBomLines: [],
    });
    const parsed = parseProjectJson(text, "rackcraft-project.json");
    assert.equal(parsed.ok, true);
    if (!parsed.ok || parsed.source.kind !== "project") return;
    const applied = designFromProject(parsed.source, current, { mode: "replace" });
    assert.equal(applied.facility.widthFt, 90);
    assert.equal(applied.groups[0].beamLength, 108);
    const keyword = encodeLayoutKeyword(parsed.source.payload);
    const decoded = decodeLayoutKeyword(keyword);
    assert.equal(decoded?.groups[0].beamLength, 108);
  });

  it("suggests the largest rectangle in a scanned plan", () => {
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
      paint(x, 13);
      paint(x, 51);
      paint(x, 52);
    }
    for (let y = 12; y <= 52; y++) {
      paint(10, y);
      paint(11, y);
      paint(69, y);
      paint(70, y);
    }
    const outline = suggestOutline(width, height, rgba);
    assert.ok(outline);
    const xs = outline.map((point) => point.x);
    const ys = outline.map((point) => point.y);
    near(Math.min(...xs), 10, 3);
    near(Math.max(...xs), 70, 3);
    near(Math.min(...ys), 12, 3);
    near(Math.max(...ys), 52, 3);
  });
});

function assertWallsAndRacks(plan: InterpretedPlan) {
  near(plan.widthFt, 100, 0.2);
  near(plan.lengthFt, 80, 0.2);
  const exterior = plan.walls.filter((wall) => wall.role === "exterior");
  assert.equal(exterior.length, 1);
  const lengths = exterior[0].lengthsFt.map((length) => Math.round(length));
  assert.deepEqual(lengths, [100, 80, 100, 80]);
  const interior = plan.walls.filter((wall) => wall.role === "interior");
  assert.equal(interior.length, 1);
  near(
    interior[0].lengthsFt.reduce((sum, length) => sum + length, 0),
    40,
    0.2,
  );
  assert.equal(plan.racks.length, 2);
  const byBeam = new Map(plan.racks.map((rack) => [rack.beamLengthIn, rack]));
  const wide = byBeam.get(96);
  const deep = byBeam.get(144);
  assert.ok(wide && deep);
  assert.equal(wide.bays, 4);
  assert.equal(wide.frameDepthIn, 42);
  assert.equal(wide.frameHeightIn, 192);
  assert.deepEqual(wide.elevationsIn, [60, 120, 180]);
  assert.equal(wide.multiplicity, 1);
  assert.equal(deep.bays, 3);
  assert.equal(deep.frameDepthIn, 48);
  assert.equal(deep.frameHeightIn, 240);
  assert.deepEqual(deep.elevationsIn, [72, 144]);
}
