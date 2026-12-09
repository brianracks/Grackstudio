import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildFloorPlanPdf,
  fitPlan,
  floorPlanPdfFilename,
  statedScale,
} from "./floor-plan-pdf.ts";
import type { Facility } from "./types.ts";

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
});
