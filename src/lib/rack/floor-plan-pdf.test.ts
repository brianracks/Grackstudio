import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, it } from "node:test";
import { pathToFileURL } from "node:url";
import { getDocument, GlobalWorkerOptions } from "pdfjs-dist/legacy/build/pdf.mjs";
import { DEMO_GROUPS } from "./defaults.ts";
import { buildFloorPlanPdf, fitPlan, floorPlanPdfFilename, statedScale } from "./floor-plan-pdf.ts";
import { decodeLayoutKeyword } from "./import/pdf-meta.ts";
import { JSPDF_MIDDLE_RISE } from "./pdf-label.ts";
import { layoutRackElevation } from "./pdf-elevation.ts";
import type { ConfigGroup, Facility } from "./types.ts";

const require = createRequire(import.meta.url);
GlobalWorkerOptions.workerSrc = pathToFileURL(
  require.resolve("pdfjs-dist/legacy/build/pdf.worker.mjs"),
).href;

const facility: Facility = { widthFt: 120, lengthFt: 100, aisleWidthFt: 12 };

describe("floor plan pdf", () => {
  it("names the file from the layout and the date", () => {
    const date = new Date(2026, 11, 8);
    assert.equal(floorPlanPdfFilename("Untitled", date), "Untitled-floor-plan-2026-12-08.pdf");
    assert.equal(floorPlanPdfFilename("Acme Bay 4", date), "Acme-Bay-4-floor-plan-2026-12-08.pdf");
    assert.equal(floorPlanPdfFilename("  ", date), "untitled-floor-plan-2026-12-08.pdf");
  });

  it("keeps north toward the top of the page and fits the building", () => {
    const frame = { x: 28, y: 28, w: 736, h: 478 };
    const fitted = fitPlan(facility.widthFt, facility.lengthFt, frame);
    const north = fitted.toPage(0, 0);
    const south = fitted.toPage(0, facility.lengthFt);
    const east = fitted.toPage(facility.widthFt, 0);
    assert.ok(north.y < south.y);
    assert.ok(east.x > north.x);
    assert.ok(north.x >= frame.x && east.x <= frame.x + frame.w);
    assert.ok(north.y >= frame.y && south.y <= frame.y + frame.h);
    assert.match(statedScale(fitted.scale), /^1 in = \d+(\.\d+)? ft$/);
  });

  it("writes a vector PDF that names the layout", () => {
    const doc = buildFloorPlanPdf({
      name: "Acme Bay",
      projectName: "North Warehouse",
      date: new Date(2026, 11, 8),
      facility,
      groups: [],
      safety: [],
      features: [],
    });
    assert.equal(doc.getNumberOfPages(), 2);
    const raw = doc.output();
    assert.ok(raw.startsWith("%PDF"));
    assert.ok(raw.includes("North Warehouse"));
    assert.ok(raw.includes("Acme Bay"));
    assert.ok(raw.includes("feet and inches"));
    assert.ok(raw.includes("120' 0\""));
    assert.ok(raw.includes("100' 0\""));
    assert.ok(raw.includes("(N)"));
  });

  it("scales a front elevation to the beam, bay, and frame sizes", () => {
    const layout = layoutRackElevation(sampleGroup(), { w: 736, h: 186 });
    assert.equal(layout.postXs.length, 5);
    assert.ok(Math.abs(layout.bayWidthPt / layout.scale - 96) < 0.05);
    assert.ok(Math.abs(layout.sideW / layout.scale - 42) < 0.05);
    assert.ok(Math.abs((layout.groundY - layout.uprightTopY) / layout.scale - 192) < 0.05);
    const tops = [...new Set(layout.beams.map((beam) => beam.topY))].sort((a, b) => b - a);
    assert.equal(tops.length, 3);
    const rise = (inches: number) => layout.groundY - inches * layout.scale;
    assert.ok(Math.abs(tops[0] - rise(60)) < 0.05);
    assert.ok(Math.abs(tops[1] - rise(120)) < 0.05);
    assert.ok(Math.abs(tops[2] - rise(180)) < 0.05);
    assert.ok(layout.height <= 186);
  });

  it("draws the plan like the floor-plan view and keeps the layout keyword", async () => {
    const doc = buildFloorPlanPdf({
      name: "Acme Bay",
      projectName: "North Warehouse",
      date: new Date(2026, 11, 8),
      facility,
      groups: [
        sampleGroup({
          id: "R45",
          beamLength: 144,
          hasColumnProtectors: true,
          hasEndProtectors: false,
        }),
      ],
      safety: [],
      features: [],
    });
    assert.equal(doc.getNumberOfPages(), 2);
    const raw = doc.output();
    assert.equal(raw.includes("0.9176470588235294"), false);

    const pdf = await getDocument({ data: new Uint8Array(doc.output("arraybuffer")) }).promise;
    const meta = await pdf.getMetadata();
    const keywords = String((meta.info as { Keywords?: string } | undefined)?.Keywords ?? "");
    const decoded = decodeLayoutKeyword(keywords);
    assert.equal(decoded?.groups[0].id, "R45");
    assert.equal(decoded?.groups[0].baysPerRow, 4);
    assert.deepEqual(
      decoded?.groups[0].beamLevels.map((level) => level.height),
      [60, 120, 180],
    );

    const plan = await pageTexts(pdf, 1);
    const frame = { x: 28, y: 42, w: 736, h: 450 };
    const fitted = fitPlan(facility.widthFt, facility.lengthFt, frame);
    const left = leftmost(plan, "100'");
    const north = highest(plan, "120'");
    const leftWall = fitted.toPage(0, facility.lengthFt / 2);
    const northWall = fitted.toPage(facility.widthFt / 2, 0);
    assert.ok(left.x < leftWall.x - 8, `left label ${left.x} should sit outside ${leftWall.x}`);
    assert.ok(Math.abs(left.y - leftWall.y) < 14);
    assert.ok(Math.abs(Math.abs(left.angle) - Math.PI / 2) < 0.2);
    assert.ok(north.y < northWall.y - 8, `top label ${north.y} should sit above ${northWall.y}`);
    assert.ok(Math.abs(north.angle) < 0.2);

    const bay = plan.find((item) => item.str === "R45-R1-B1");
    assert.ok(bay, "bay label should be real text");
    assert.ok(Math.abs(Math.abs(bay.angle) - Math.PI / 4) < 0.2);

    const summary = await pageTexts(pdf, 2);
    const summaryText = summary
      .map((item) => item.str)
      .join(" ")
      .replace(/\s+/g, " ");
    assert.match(summaryText, /Front elevation/);
    assert.match(summaryText, /4 bays/);
    assert.match(summaryText, /5' 0"/);
    assert.match(summaryText, /10' 0"/);
    assert.match(summaryText, /15' 0"/);
  });

  it("continues rack elevations onto extra pages", () => {
    const groups = Array.from({ length: 8 }, (_, index) =>
      sampleGroup({ id: `G${index + 1}`, name: `Run ${index + 1}` }),
    );
    const doc = buildFloorPlanPdf({
      name: "Yard",
      date: new Date(2026, 11, 8),
      facility,
      groups,
      safety: [],
      features: [],
    });
    assert.ok(doc.getNumberOfPages() >= 3);
    assert.ok(doc.output().includes("G8"));
    assert.ok(doc.output().includes("Elevations"));
  });
});

function sampleGroup(overrides: Partial<ConfigGroup> = {}): ConfigGroup {
  return {
    ...DEMO_GROUPS[0],
    id: "A1",
    name: "A1",
    baysPerRow: 4,
    numRows: 1,
    beamLength: 96,
    uprightDepth: 42,
    uprightHeight: 192,
    rowMultiplicity: 1,
    isDoubleRow: false,
    hasColumnProtectors: true,
    hasEndProtectors: false,
    visibleInFloorPlan: true,
    beamLevels: [
      { height: 60, faceHeight: '4"', pinType: "4P", description: "Level 1" },
      { height: 120, faceHeight: '4"', pinType: "4P", description: "Level 2" },
      { height: 180, faceHeight: '5"', pinType: "4P", description: "Level 3" },
    ],
    rowLayouts: [{ id: "R1", xFt: 20, yFt: 30, rotation: 45 }],
    ...overrides,
  };
}

interface PdfText {
  str: string;
  x: number;
  y: number;
  angle: number;
}

async function pageTexts(
  pdf: {
    getPage: (
      n: number,
    ) => Promise<{ getTextContent: () => Promise<{ items: unknown[] }>; view: number[] }>;
  },
  pageNumber: number,
): Promise<PdfText[]> {
  const page = await pdf.getPage(pageNumber);
  const content = await page.getTextContent();
  const pageH = page.view[3] ?? 0;
  const texts: PdfText[] = [];
  for (const entry of content.items) {
    if (!entry || typeof entry !== "object" || !("str" in entry)) continue;
    const item = entry as { str?: string; transform?: number[]; width?: number };
    const text = item.str?.trim() ?? "";
    if (!text || !item.transform) continue;
    const [a, b, c, d, e, f] = item.transform;
    const font = Math.hypot(a, b) || 1;
    const width = item.width ?? 0;
    const mid = font * JSPDF_MIDDLE_RISE;
    const x = e + (a / font) * (width / 2) + (c / font) * mid;
    const pdfY = f + (b / font) * (width / 2) + (d / font) * mid;
    texts.push({ str: text, x, y: pageH - pdfY, angle: Math.atan2(b, a) });
  }
  return texts;
}

function leftmost(items: PdfText[], text: string): PdfText {
  const matches = items.filter((item) => item.str === text);
  assert.ok(matches.length > 0, `missing ${text}`);
  return matches.reduce((best, item) => (item.x < best.x ? item : best));
}

function highest(items: PdfText[], text: string): PdfText {
  const matches = items.filter((item) => item.str === text);
  assert.ok(matches.length > 0, `missing ${text}`);
  return matches.reduce((best, item) => (item.y < best.y ? item : best));
}
