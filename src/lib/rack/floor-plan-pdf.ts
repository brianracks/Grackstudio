import { jsPDF } from "jspdf";
import {
  FEATURE_TITLES,
  featureBodyCorners,
  featureClearanceCorners,
  featureMetrics,
} from "./building-features.ts";
import { fenceLayout, resolvedGates } from "./chain-link.ts";
import { guardRailPath } from "./guard-rail.ts";
import { encodeLayoutKeyword } from "./import/pdf-meta.ts";
import { drawRotatedLabel } from "./pdf-label.ts";
import { drawRackElevations } from "./pdf-elevation.ts";
import {
  exteriorLoop,
  exteriorSegments,
  formatPlanLength,
  planCentroid,
  planDistance,
  planSegmentLengths,
  segmentLabelPose,
} from "./plan-draw.ts";
import { rackEndBars, rackRunPlan } from "./rack-plan.ts";
import type {
  BuildingFeature,
  ConfigGroup,
  Facility,
  ManualBomLine,
  PlanPoint,
  SafetyElement,
} from "./types.ts";

const PAGE_W = 792;
const PAGE_H = 612;
const MARGIN = 28;
const BAND_H = 78;

export interface FloorPlanPdfInput {
  name: string;
  projectName?: string;
  date: Date;
  facility: Facility;
  groups: ConfigGroup[];
  safety: SafetyElement[];
  features: BuildingFeature[];
  manualBomLines?: ManualBomLine[];
}

export function floorPlanPdfFilename(name: string, date: Date): string {
  const base =
    (name.trim() || "untitled")
      .replace(/[^\w\s.-]+/g, "")
      .trim()
      .replace(/\s+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^[.-]+|[.-]+$/g, "")
      .slice(0, 80) || "untitled";
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${base}-floor-plan-${y}-${m}-${d}.pdf`;
}

export function isoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Points per foot, and the page origin of plan (0, 0). North (smaller yFt) stays toward the top. */
export function fitPlan(
  widthFt: number,
  lengthFt: number,
  frame: { x: number; y: number; w: number; h: number },
): {
  scale: number;
  toPage: (xFt: number, yFt: number) => { x: number; y: number };
} {
  const pad = 18;
  const innerW = Math.max(1, frame.w - pad * 2);
  const innerH = Math.max(1, frame.h - pad * 2);
  const scale = Math.min(innerW / Math.max(widthFt, 1), innerH / Math.max(lengthFt, 1));
  const usedW = widthFt * scale;
  const usedH = lengthFt * scale;
  const ox = frame.x + (frame.w - usedW) / 2;
  const oy = frame.y + (frame.h - usedH) / 2;
  return {
    scale,
    toPage: (xFt, yFt) => ({ x: ox + xFt * scale, y: oy + yFt * scale }),
  };
}

export function statedScale(pointsPerFoot: number): string {
  const feetPerInch = 72 / pointsPerFoot;
  const rounded = feetPerInch >= 10 ? feetPerInch.toFixed(1) : feetPerInch.toFixed(2);
  return `1 in = ${rounded} ft`;
}

function niceBarFeet(pointsPerFoot: number): number {
  const target = 90;
  const steps = [5, 10, 20, 25, 50, 100];
  return steps.reduce((best, step) =>
    Math.abs(step * pointsPerFoot - target) < Math.abs(best * pointsPerFoot - target) ? step : best,
  );
}

type Rgb = [number, number, number];

export function buildFloorPlanPdf(input: FloorPlanPdfInput): jsPDF {
  const doc = new jsPDF({
    orientation: "landscape",
    unit: "pt",
    format: "letter",
    compress: false,
  });
  doc.setProperties({
    title: input.name.trim() || "Floor plan",
    creator: "RackCraft Pro",
    keywords: encodeLayoutKeyword({
      version: 2,
      facility: input.facility,
      groups: input.groups,
      safetyElements: input.safety,
      buildingFeatures: input.features,
      manualBomLines: input.manualBomLines ?? [],
    }),
  });
  // Extra room above and below the building so wall-length tags sit outside the walls
  // and clear the title band, the same way the on-screen plan keeps them off the line.
  const frame = {
    x: MARGIN,
    y: MARGIN + 14,
    w: PAGE_W - MARGIN * 2,
    h: PAGE_H - MARGIN * 2 - BAND_H - 28,
  };
  const { facility } = input;
  const { scale, toPage } = fitPlan(facility.widthFt, facility.lengthFt, frame);
  const inside = { xFt: facility.widthFt / 2, yFt: facility.lengthFt / 2 };

  doc.setFillColor(232, 238, 244);
  doc.rect(0, 0, PAGE_W, PAGE_H, "F");

  drawGrid(doc, toPage, facility, scale);
  drawBoundary(doc, toPage, facility);
  drawRacks(doc, toPage, input.groups, scale);
  drawSafety(doc, toPage, input.safety);
  drawFeatures(doc, toPage, input.features, scale);
  drawWallLabels(doc, toPage, facility, scale, inside);
  drawNorthArrow(doc, PAGE_W - MARGIN - 28, MARGIN + 8);
  drawTitleBand(doc, input, scale);

  doc.addPage("letter", "landscape");
  const summaryY = drawSummaryPage(doc, input);
  drawRackElevations(doc, input.groups, summaryY + 16, {
    width: PAGE_W,
    height: PAGE_H,
    margin: MARGIN,
  });
  return doc;
}

export function floorPlanPdfBlob(input: FloorPlanPdfInput): Blob {
  return buildFloorPlanPdf(input).output("blob");
}

function drawGrid(
  doc: jsPDF,
  toPage: (xFt: number, yFt: number) => { x: number; y: number },
  facility: Facility,
  scale: number,
) {
  if (scale * 10 <= 6) return;
  doc.setDrawColor(213, 221, 230);
  doc.setLineWidth(0.75);
  for (let x = 0; x <= facility.widthFt; x += 10) {
    const a = toPage(x, 0);
    const b = toPage(x, facility.lengthFt);
    doc.line(a.x, a.y, b.x, b.y);
  }
  for (let y = 0; y <= facility.lengthFt; y += 10) {
    const a = toPage(0, y);
    const b = toPage(facility.widthFt, y);
    doc.line(a.x, a.y, b.x, b.y);
  }
}

function drawBoundary(
  doc: jsPDF,
  toPage: (xFt: number, yFt: number) => { x: number; y: number },
  facility: Facility,
) {
  doc.setDrawColor(2, 132, 199);
  doc.setLineWidth(2.4);
  doc.setLineCap("round");
  doc.setLineJoin("round");
  for (const segment of exteriorSegments(facility)) {
    const a = toPage(segment.a.xFt, segment.a.yFt);
    const b = toPage(segment.b.xFt, segment.b.yFt);
    doc.line(a.x, a.y, b.x, b.y);
  }

  for (const wall of facility.interiorWalls ?? []) {
    doc.setDrawColor(156, 163, 175);
    doc.setLineWidth(1.7);
    strokeOpen(doc, toPage, wall.points);
    doc.setFillColor(156, 163, 175);
    for (const point of wall.points) {
      const at = toPage(point.xFt, point.yFt);
      doc.circle(at.x, at.y, 2.4, "F");
    }
  }
  for (const fence of facility.chainLinkFences ?? []) {
    const gates = resolvedGates(fence);
    doc.setDrawColor(15, 118, 110);
    doc.setLineWidth(1.7);
    doc.setLineDashPattern([5, 3], 0);
    // Fence line with gate openings cut out, segment by segment.
    for (let index = 1; index < fence.points.length; index++) {
      const segA = fence.points[index - 1];
      const segB = fence.points[index];
      const segLen = Math.hypot(segB.xFt - segA.xFt, segB.yFt - segA.yFt);
      if (segLen <= 0) continue;
      const openings = gates
        .filter((gate) => gate.segment === index - 1)
        .map((gate) => ({ startFt: gate.startFt, endFt: gate.endFt }))
        .sort((x, y) => x.startFt - y.startFt);
      const stretches: Array<{ startFt: number; endFt: number }> = [];
      let cursor = 0;
      for (const opening of openings) {
        if (opening.startFt > cursor) stretches.push({ startFt: cursor, endFt: opening.startFt });
        cursor = Math.max(cursor, opening.endFt);
      }
      if (cursor < segLen) stretches.push({ startFt: cursor, endFt: segLen });
      for (const stretch of stretches) {
        const at = (ft: number) =>
          toPage(
            segA.xFt + ((segB.xFt - segA.xFt) * ft) / segLen,
            segA.yFt + ((segB.yFt - segA.yFt) * ft) / segLen,
          );
        const a = at(stretch.startFt);
        const b = at(stretch.endFt);
        doc.line(a.x, a.y, b.x, b.y);
      }
    }
    doc.setLineDashPattern([], 0);
    // Gate leaves swung open with labels.
    for (const gate of gates) {
      const swing = (60 * Math.PI) / 180;
      const leaves =
        gate.widthFt >= 10
          ? [
              { hinge: gate.a, leafFt: gate.openingFt / 2, dir: 1 },
              { hinge: gate.b, leafFt: gate.openingFt / 2, dir: -1 },
            ]
          : [{ hinge: gate.a, leafFt: gate.openingFt, dir: 1 }];
      doc.setDrawColor(15, 118, 110);
      doc.setLineWidth(1.7);
      for (const leaf of leaves) {
        const hinge = toPage(leaf.hinge.xFt, leaf.hinge.yFt);
        const closedAngle = leaf.dir > 0 ? gate.angleRad : gate.angleRad + Math.PI;
        const openAngle = closedAngle - leaf.dir * swing;
        const tipFt = {
          xFt: leaf.hinge.xFt + Math.cos(openAngle) * leaf.leafFt,
          yFt: leaf.hinge.yFt + Math.sin(openAngle) * leaf.leafFt,
        };
        const tip = toPage(tipFt.xFt, tipFt.yFt);
        doc.line(hinge.x, hinge.y, tip.x, tip.y);
      }
      const center = toPage(gate.center.xFt, gate.center.yFt);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8);
      doc.setTextColor(19, 78, 74);
      doc.text(`GATE ${gate.widthFt}'`, center.x, center.y - 5, { align: "center" });
      doc.setTextColor(0, 0, 0);
    }
    for (const post of fenceLayout(fence.points, fence.gates ?? []).posts) {
      const at = toPage(post.point.xFt, post.point.yFt);
      if (post.kind === "line") doc.setFillColor(20, 184, 166);
      else doc.setFillColor(19, 78, 74);
      doc.circle(at.x, at.y, post.kind === "line" ? 2 : 3, "F");
    }
    const mid = fence.points[Math.floor(fence.points.length / 2)] ?? fence.points[0];
    if (mid) {
      const at = toPage(mid.xFt, mid.yFt);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8);
      doc.setTextColor(19, 78, 74);
      doc.text(`CL ${fence.heightFt}'`, at.x, at.y - 5, { align: "center" });
      doc.setTextColor(0, 0, 0);
    }
  }
  doc.setLineCap("butt");
  doc.setLineJoin("miter");
}

function parseHex(color: string): Rgb {
  const match = /^#?([0-9a-f]{6})$/i.exec(color.trim());
  if (!match) return [45, 138, 78];
  const n = Number.parseInt(match[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function paintPagePolygon(
  doc: jsPDF,
  points: Array<{ x: number; y: number }>,
  mode: "F" | "S" | "FD",
) {
  if (points.length < 3) return;
  doc.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) doc.lineTo(points[i].x, points[i].y);
  doc.close();
  if (mode === "F") doc.fill();
  else if (mode === "S") doc.stroke();
  else {
    doc.fill();
    doc.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) doc.lineTo(points[i].x, points[i].y);
    doc.close();
    doc.stroke();
  }
}

function drawRacks(
  doc: jsPDF,
  toPage: (xFt: number, yFt: number) => { x: number; y: number },
  groups: ConfigGroup[],
  scale: number,
) {
  doc.setLineCap("butt");
  doc.setLineJoin("miter");
  for (const group of groups) {
    if (group.visibleInFloorPlan === false) continue;
    const [r, g, b] = parseHex(group.colorAccent || "#2d8a4e");
    for (const row of group.rowLayouts) {
      const run = rackRunPlan(group, row);
      doc.setDrawColor(r, g, b);
      doc.setFillColor(226, 232, 240);
      doc.setLineWidth(1.35);
      for (const bay of run.bays) {
        paintPagePolygon(
          doc,
          bay.corners.map((point) => toPage(point.xFt, point.yFt)),
          "FD",
        );
      }
      if (run.flueTies.length > 0) {
        doc.setDrawColor(100, 116, 139);
        doc.setLineWidth(1.25);
        for (const [from, to] of run.flueTies) {
          const a = toPage(from.xFt, from.yFt);
          const b = toPage(to.xFt, to.yFt);
          doc.line(a.x, a.y, b.x, b.y);
        }
      }
      if (group.hasEndProtectors) {
        doc.setFillColor(234, 179, 8);
        doc.setDrawColor(202, 138, 4);
        doc.setLineWidth(1.1);
        for (const bar of rackEndBars(group, row, scale)) {
          paintPagePolygon(
            doc,
            bar.map((point) => toPage(point.xFt, point.yFt)),
            "FD",
          );
        }
      }
      for (const bay of run.bays) {
        const widthPt = bay.widthFt * scale;
        if (widthPt <= 28) continue;
        let size = 8;
        doc.setFont("courier", "bold");
        doc.setFontSize(size);
        let textW = doc.getTextWidth(bay.label);
        while (textW > widthPt - 2 && size > 6) {
          size -= 0.5;
          doc.setFontSize(size);
          textW = doc.getTextWidth(bay.label);
        }
        if (textW > widthPt + 1) continue;
        const at = toPage(bay.center.xFt, bay.center.yFt);
        drawRotatedLabel(doc, at, bay.label, bay.labelAngleRad, size, false);
      }
    }
  }
}

function drawSafety(
  doc: jsPDF,
  toPage: (xFt: number, yFt: number) => { x: number; y: number },
  safety: SafetyElement[],
) {
  for (const el of safety) {
    if (el.type === "bollard") {
      const at = toPage(el.xFt, el.yFt);
      doc.setFillColor(234, 179, 8);
      doc.setDrawColor(15, 23, 32);
      doc.circle(at.x, at.y, 4, "FD");
      inkLabel(doc, at.x, at.y - 9, "BOLLARD", 7);
      continue;
    }
    const path = guardRailPath(el);
    doc.setDrawColor(202, 138, 4);
    doc.setLineWidth(el.type === "guard_rail_double" ? 2.2 : 1.4);
    for (const seg of path.segments) {
      const a = toPage(seg.x1, seg.y1);
      const b = toPage(seg.x2, seg.y2);
      doc.line(a.x, a.y, b.x, b.y);
    }
    doc.setFillColor(202, 138, 4);
    for (const post of path.posts) {
      const at = toPage(post.xFt, post.yFt);
      doc.rect(at.x - 1.8, at.y - 1.8, 3.6, 3.6, "F");
    }
    if (path.segments[0]) {
      const seg = path.segments[0];
      const mid = toPage((seg.x1 + seg.x2) / 2, (seg.y1 + seg.y2) / 2);
      inkLabel(doc, mid.x, mid.y - 8, el.type === "guard_rail_double" ? "DGR" : "SGR", 7);
    }
  }
}

function drawFeatures(
  doc: jsPDF,
  toPage: (xFt: number, yFt: number) => { x: number; y: number },
  features: BuildingFeature[],
  scale: number,
) {
  for (const feature of features) {
    const zone = featureClearanceCorners(feature);
    if (zone) {
      doc.setDrawColor(2, 132, 199);
      doc.setLineWidth(0.7);
      doc.setLineDashPattern([3, 2], 0);
      strokeClosed(doc, toPage, zone);
      doc.setLineDashPattern([], 0);
    }
    const body = featureBodyCorners(feature);
    const fill = featureFill(feature.kind);
    doc.setFillColor(...fill);
    doc.setDrawColor(15, 23, 32);
    doc.setLineWidth(0.8);
    fillClosed(doc, toPage, body);
    strokeClosed(doc, toPage, body);
    const at = toPage(feature.xFt, feature.yFt);
    const metrics = featureMetrics(feature);
    inkLabel(
      doc,
      at.x,
      at.y - (metrics.depthFt * scale) / 2 - 10,
      feature.label || FEATURE_TITLES[feature.kind],
      7,
    );
  }
}

function inkLabel(doc: jsPDF, x: number, y: number, text: string, size: number) {
  doc.setFont("courier", "bold");
  doc.setFontSize(size);
  doc.setTextColor(15, 23, 32);
  doc.text(text, x, y, { align: "center", baseline: "middle" });
}

function drawNorthArrow(doc: jsPDF, x: number, y: number) {
  doc.setDrawColor(15, 23, 32);
  doc.setFillColor(15, 23, 32);
  doc.setLineWidth(1.2);
  doc.line(x, y + 22, x, y + 4);
  doc.lines(
    [
      [-5, 7],
      [5, -7],
      [5, 7],
    ],
    x,
    y + 4,
    [1, 1],
    "S",
    true,
  );
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 32);
  doc.text("N", x, y, { align: "center" });
}

function drawTitleBand(doc: jsPDF, input: FloorPlanPdfInput, scale: number) {
  const top = PAGE_H - MARGIN - BAND_H;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.8);
  doc.rect(MARGIN, top, PAGE_W - MARGIN * 2, BAND_H, "FD");
  doc.setTextColor(15, 23, 32);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.text("RackCraft Pro  ·  Floor plan", MARGIN + 10, top + 16);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  const project = input.projectName?.trim() || "Untitled";
  const name = input.name.trim() || "Untitled";
  doc.text(`Project: ${project}`, MARGIN + 10, top + 32);
  doc.text(`Design: ${name}`, MARGIN + 10, top + 46);
  doc.text(`Date: ${isoDate(input.date)}  ·  feet and inches`, MARGIN + 10, top + 60);
  doc.text(
    `Overall: ${formatPlanLength(input.facility.widthFt)} W  ×  ${formatPlanLength(input.facility.lengthFt)} L`,
    MARGIN + 250,
    top + 32,
  );
  doc.text(`Scale: ${statedScale(scale)}`, MARGIN + 250, top + 46);
  const barFt = niceBarFeet(scale);
  const bar = barFt * scale;
  const bx = MARGIN + 250;
  const by = top + 62;
  doc.setDrawColor(15, 23, 32);
  doc.setLineWidth(1.4);
  doc.line(bx, by, bx + bar, by);
  doc.line(bx, by - 3, bx, by + 3);
  doc.line(bx + bar, by - 3, bx + bar, by + 3);
  doc.setFont("courier", "bold");
  doc.setFontSize(8);
  doc.text(formatPlanLength(barFt), bx + bar + 6, by + 2);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.text("North is up, matching the floor plan.", MARGIN + 430, top + 16);
  doc.text("Blue wall   Gray interior wall   Green rack", MARGIN + 430, top + 32);
  doc.text("Yellow rail / bollard   Dashed clearance", MARGIN + 430, top + 46);
  doc.text("Yellow bars: end-of-aisle guards", MARGIN + 430, top + 60);
}

function drawSummaryPage(doc: jsPDF, input: FloorPlanPdfInput): number {
  doc.setFillColor(255, 255, 255);
  doc.rect(0, 0, PAGE_W, PAGE_H, "F");
  doc.setTextColor(15, 23, 32);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.text("Rack summary", MARGIN, MARGIN + 16);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  const project = input.projectName?.trim() || "Untitled";
  const name = input.name.trim() || "Untitled";
  doc.text(
    `${project}   ·   ${name}   ·   ${isoDate(input.date)}   ·   units: feet and inches`,
    MARGIN,
    MARGIN + 32,
  );
  const headers = ["Group", "Rows", "Bays", "Beam", "Frame depth", "Upright", "On plan"];
  let y = MARGIN + 52;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  headers.forEach((header, index) => doc.text(header, MARGIN + index * 100, y));
  doc.setFont("helvetica", "normal");
  y += 6;
  doc.setDrawColor(203, 213, 225);
  doc.line(MARGIN, y, PAGE_W - MARGIN, y);
  for (const group of input.groups) {
    y += 16;
    if (y > PAGE_H - MARGIN) break;
    const cells = [
      group.id,
      String(group.numRows),
      String(group.baysPerRow),
      formatPlanLength(group.beamLength / 12),
      formatPlanLength(group.uprightDepth / 12),
      formatPlanLength(group.uprightHeight / 12),
      group.visibleInFloorPlan === false ? "hidden" : "yes",
    ];
    cells.forEach((cell, index) => doc.text(cell, MARGIN + index * 100, y));
  }
  y += 28;
  doc.setFont("helvetica", "bold");
  doc.text("Building features", MARGIN, y);
  doc.setFont("helvetica", "normal");
  y += 14;
  if (input.features.length === 0) {
    doc.text("None on this layout.", MARGIN, y);
  }
  for (const feature of input.features) {
    if (y > PAGE_H - MARGIN) break;
    doc.text(
      `${feature.label || FEATURE_TITLES[feature.kind]}  ·  ${FEATURE_TITLES[feature.kind]}`,
      MARGIN,
      y,
    );
    y += 13;
  }
  y += 16;
  if (y <= PAGE_H - MARGIN) {
    doc.setFont("helvetica", "bold");
    doc.text("Walls", MARGIN, y);
    doc.setFont("helvetica", "normal");
    y += 14;
    const exteriorLengths = exteriorSegments(input.facility).map((segment) =>
      planDistance(segment.a, segment.b),
    );
    if (y <= PAGE_H - MARGIN) {
      doc.text(
        exteriorLengths.length > 0
          ? `Exterior  ${exteriorLengths.map(formatPlanLength).join("  ·  ")}`
          : "No exterior walls.",
        MARGIN,
        y,
      );
      y += 13;
    }
    const interiors = input.facility.interiorWalls ?? [];
    for (const fence of input.facility.chainLinkFences ?? []) {
      if (y > PAGE_H - MARGIN) break;
      const layout = fenceLayout(fence.points, fence.gates ?? []);
      doc.text(
        `Chain-link fence ${fence.heightFt}' H  ${planSegmentLengths(fence.points, false).map(formatPlanLength).join("  ·  ")}  ·  ${layout.terminalPosts} terminal + ${layout.linePosts} line posts${layout.gateCount > 0 ? `  ·  ${layout.gateCount} gate${layout.gateCount > 1 ? "s" : ""} + ${layout.gatePosts} gate posts` : ""}`,
        MARGIN,
        y,
      );
      y += 13;
    }
    if (interiors.length === 0) {
      if (y <= PAGE_H - MARGIN) doc.text("No interior walls.", MARGIN, y);
    } else {
      for (const wall of interiors) {
        if (y > PAGE_H - MARGIN) break;
        doc.text(
          `Interior  ${planSegmentLengths(wall.points, false).map(formatPlanLength).join("  ·  ")}`,
          MARGIN,
          y,
        );
        y += 13;
      }
    }
  }
  return y;
}

function featureFill(kind: BuildingFeature["kind"]): Rgb {
  if (kind === "dock_door") return [2, 132, 199];
  if (kind === "man_door") return [214, 211, 209];
  if (kind === "column") return [100, 116, 139];
  if (kind === "elec_panel") return [209, 213, 219];
  return [220, 38, 38];
}

function strokeOpen(
  doc: jsPDF,
  toPage: (xFt: number, yFt: number) => { x: number; y: number },
  points: PlanPoint[],
) {
  for (let i = 1; i < points.length; i++) {
    const a = toPage(points[i - 1].xFt, points[i - 1].yFt);
    const b = toPage(points[i].xFt, points[i].yFt);
    doc.line(a.x, a.y, b.x, b.y);
  }
}

function strokeClosed(
  doc: jsPDF,
  toPage: (xFt: number, yFt: number) => { x: number; y: number },
  points: PlanPoint[],
) {
  strokeOpen(doc, toPage, points.length > 1 ? [...points, points[0]] : points);
}

function fillClosed(
  doc: jsPDF,
  toPage: (xFt: number, yFt: number) => { x: number; y: number },
  points: PlanPoint[],
) {
  if (points.length < 3) return;
  const mapped = points.map((point) => toPage(point.xFt, point.yFt));
  const rel: Array<[number, number]> = [];
  for (let i = 1; i < mapped.length; i++) {
    rel.push([mapped[i].x - mapped[i - 1].x, mapped[i].y - mapped[i - 1].y]);
  }
  rel.push([mapped[0].x - mapped[mapped.length - 1].x, mapped[0].y - mapped[mapped.length - 1].y]);
  doc.lines(rel, mapped[0].x, mapped[0].y, [1, 1], "F", true);
}

function drawWallLabels(
  doc: jsPDF,
  toPage: (xFt: number, yFt: number) => { x: number; y: number },
  facility: Facility,
  scale: number,
  inside: PlanPoint,
) {
  const loop = exteriorLoop(facility);
  const labelInside = loop.length >= 3 ? planCentroid(loop) : inside;
  for (const segment of exteriorSegments(facility)) {
    labelSegments(doc, toPage, [segment.a, segment.b], false, labelInside, scale);
  }
  for (const wall of facility.interiorWalls ?? []) {
    labelSegments(doc, toPage, wall.points, false, inside, scale);
  }
}

function labelSegments(
  doc: jsPDF,
  toPage: (xFt: number, yFt: number) => { x: number; y: number },
  points: PlanPoint[],
  closed: boolean,
  inside: PlanPoint,
  scale: number,
) {
  const segs: Array<[PlanPoint, PlanPoint]> = [];
  for (let i = 1; i < points.length; i++) segs.push([points[i - 1], points[i]]);
  if (closed && points.length > 2) segs.push([points[points.length - 1], points[0]]);
  for (const [from, to] of segs) {
    const pose = segmentLabelPose(from, to, inside, scale);
    if (!pose) continue;
    const a = toPage(from.xFt, from.yFt);
    const b = toPage(to.xFt, to.yFt);
    if (Math.hypot(b.x - a.x, b.y - a.y) < 2) continue;
    drawRotatedLabel(
      doc,
      {
        x: (a.x + b.x) / 2 + pose.normal.x * pose.offsetPx,
        y: (a.y + b.y) / 2 + pose.normal.y * pose.offsetPx,
      },
      pose.text,
      pose.angleRad,
      pose.fontPx,
      true,
    );
  }
}
