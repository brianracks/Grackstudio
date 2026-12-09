import { jsPDF } from "jspdf";
import { FEATURE_TITLES, featureBodyCorners, featureClearanceCorners } from "./building-features.ts";
import { rowFootprint } from "./geometry.ts";
import { guardRailPath } from "./guard-rail.ts";
import { encodeLayoutKeyword } from "./import/pdf-meta.ts";
import {
  formatPlanLength,
  outwardPlanNormal,
  planCentroid,
  planSegmentLengths,
  readableSegmentAngle,
} from "./plan-draw.ts";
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
  const raw = target / pointsPerFoot;
  const steps = [5, 10, 20, 25, 50, 100];
  return steps.reduce((best, step) =>
    Math.abs(step * pointsPerFoot - target) < Math.abs(best * pointsPerFoot - target) ? step : best,
  );
}

type Rgb = [number, number, number];

export function buildFloorPlanPdf(input: FloorPlanPdfInput): jsPDF {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "letter", compress: false });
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
  const frame = { x: MARGIN, y: MARGIN, w: PAGE_W - MARGIN * 2, h: PAGE_H - MARGIN * 2 - BAND_H };
  const { facility } = input;
  const { scale, toPage } = fitPlan(facility.widthFt, facility.lengthFt, frame);
  const inside = { xFt: facility.widthFt / 2, yFt: facility.lengthFt / 2 };

  doc.setFillColor(248, 250, 252);
  doc.rect(0, 0, PAGE_W, PAGE_H, "F");

  drawGrid(doc, toPage, facility, scale);
  drawBoundary(doc, toPage, facility, inside);
  drawRacks(doc, toPage, input.groups, scale);
  drawSafety(doc, toPage, input.safety);
  drawFeatures(doc, toPage, input.features, inside);
  drawNorthArrow(doc, PAGE_W - MARGIN - 28, MARGIN + 8);
  drawTitleBand(doc, input, scale);

  doc.addPage("letter", "landscape");
  drawSummaryPage(doc, input);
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
  if (scale < 2.2) return;
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.4);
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
  inside: PlanPoint,
) {
  const outline = facility.outline && facility.outline.length >= 3 ? facility.outline : null;
  const corners: PlanPoint[] = outline ?? [
    { xFt: 0, yFt: 0 },
    { xFt: facility.widthFt, yFt: 0 },
    { xFt: facility.widthFt, yFt: facility.lengthFt },
    { xFt: 0, yFt: facility.lengthFt },
  ];
  doc.setDrawColor(2, 132, 199);
  doc.setLineWidth(1.6);
  strokeClosed(doc, toPage, corners);
  const anchor = outline ? planCentroid(outline) : inside;
  labelChain(doc, toPage, corners, true, anchor);

  for (const wall of facility.interiorWalls ?? []) {
    doc.setDrawColor(107, 114, 128);
    doc.setLineWidth(1.15);
    strokeOpen(doc, toPage, wall.points);
    labelChain(doc, toPage, wall.points, false, inside);
  }
}

function drawRacks(
  doc: jsPDF,
  toPage: (xFt: number, yFt: number) => { x: number; y: number },
  groups: ConfigGroup[],
  scale: number,
) {
  for (const group of groups) {
    if (group.visibleInFloorPlan === false) continue;
    const { lengthFt, depthFt } = rowFootprint(group);
    const mult = Math.max(1, Math.min(4, group.rowMultiplicity || (group.isDoubleRow ? 2 : 1)));
    const frameDepth = group.uprightDepth / 12;
    const flue = (group.rowSpacerLength || 12) / 12;
    for (const row of group.rowLayouts) {
      const cx = row.xFt + lengthFt / 2;
      const cy = row.yFt + depthFt / 2;
      doc.setDrawColor(45, 138, 78);
      doc.setFillColor(226, 232, 240);
      doc.setLineWidth(0.8);
      for (let s = 0; s < mult; s++) {
        const top = row.yFt + s * (frameDepth + flue);
        for (let b = 0; b < group.baysPerRow; b++) {
          const left = row.xFt + (b * lengthFt) / group.baysPerRow;
          const bayW = lengthFt / group.baysPerRow;
          const corners = rotatedRect(left + bayW / 2, top + frameDepth / 2, bayW, frameDepth, row.rotation || 0);
          fillClosed(doc, toPage, corners);
          strokeClosed(doc, toPage, corners);
          if (scale > 3) {
            const at = toPage(left + bayW / 2, top + frameDepth / 2);
            const side = mult > 1 ? `${row.id}${"ABCD"[s] ?? ""}` : row.id;
            textAt(doc, at.x, at.y, `${group.id}-${side}-B${b + 1}`, row.rotation || 0, 6);
          }
        }
      }
      if (group.hasEndProtectors) {
        doc.setDrawColor(202, 138, 4);
        doc.setLineWidth(2);
        const left = rotatedRect(row.xFt, cy, 0.35, depthFt, row.rotation || 0);
        const right = rotatedRect(row.xFt + lengthFt, cy, 0.35, depthFt, row.rotation || 0);
        strokeClosed(doc, toPage, left);
        strokeClosed(doc, toPage, right);
      }
      if (group.hasColumnProtectors) {
        doc.setFillColor(234, 179, 8);
        for (const corner of rotatedRect(cx, cy, lengthFt, depthFt, row.rotation || 0)) {
          const at = toPage(corner.xFt, corner.yFt);
          doc.rect(at.x - 2.2, at.y - 2.2, 4.4, 4.4, "F");
        }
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
      textAt(doc, at.x, at.y - 9, "BOLLARD", 0, 6);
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
      textAt(doc, mid.x, mid.y - 8, el.type === "guard_rail_double" ? "DGR" : "SGR", seg.headingDeg, 6);
    }
  }
}

function drawFeatures(
  doc: jsPDF,
  toPage: (xFt: number, yFt: number) => { x: number; y: number },
  features: BuildingFeature[],
  inside: PlanPoint,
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
    const normal = outwardPlanNormal(
      { xFt: feature.xFt - 1, yFt: feature.yFt },
      { xFt: feature.xFt + 1, yFt: feature.yFt },
      inside,
    );
    textAt(
      doc,
      at.x + normal.x * 10,
      at.y + normal.y * 10,
      feature.label || FEATURE_TITLES[feature.kind],
      feature.rotation,
      7,
    );
  }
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
  doc.setFontSize(8);
  doc.text(formatPlanLength(barFt), bx + bar + 6, by + 2);
  doc.setFontSize(8);
  doc.text("North is up, matching the floor plan.", MARGIN + 430, top + 16);
  doc.text("Blue wall   Gray interior wall   Green rack", MARGIN + 430, top + 32);
  doc.text("Yellow rail / bollard   Dashed clearance", MARGIN + 430, top + 46);
  doc.text("Yellow marks: end guards and column boots", MARGIN + 430, top + 60);
}

function drawSummaryPage(doc: jsPDF, input: FloorPlanPdfInput) {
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
    doc.text(`${feature.label || FEATURE_TITLES[feature.kind]}  ·  ${FEATURE_TITLES[feature.kind]}`, MARGIN, y);
    y += 13;
  }
  y += 16;
  if (y > PAGE_H - MARGIN) return;
  doc.setFont("helvetica", "bold");
  doc.text("Walls", MARGIN, y);
  doc.setFont("helvetica", "normal");
  y += 14;
  const exterior =
    input.facility.outline && input.facility.outline.length >= 3
      ? input.facility.outline
      : [
          { xFt: 0, yFt: 0 },
          { xFt: input.facility.widthFt, yFt: 0 },
          { xFt: input.facility.widthFt, yFt: input.facility.lengthFt },
          { xFt: 0, yFt: input.facility.lengthFt },
        ];
  doc.text(`Exterior  ${planSegmentLengths(exterior, true).map(formatPlanLength).join("  ·  ")}`, MARGIN, y);
  y += 13;
  const interiors = input.facility.interiorWalls ?? [];
  if (interiors.length === 0) {
    doc.text("No interior walls.", MARGIN, y);
    return;
  }
  for (const wall of interiors) {
    if (y > PAGE_H - MARGIN) break;
    doc.text(`Interior  ${planSegmentLengths(wall.points, false).map(formatPlanLength).join("  ·  ")}`, MARGIN, y);
    y += 13;
  }
}

function featureFill(kind: BuildingFeature["kind"]): Rgb {
  if (kind === "dock_door") return [2, 132, 199];
  if (kind === "man_door") return [214, 211, 209];
  if (kind === "column") return [100, 116, 139];
  if (kind === "elec_panel") return [209, 213, 219];
  return [220, 38, 38];
}

function rotatedRect(cx: number, cy: number, w: number, d: number, rotationDeg: number): PlanPoint[] {
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const hw = w / 2;
  const hd = d / 2;
  return [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
  ].map(([lx, ly]) => ({
    xFt: cx + lx * cos - ly * sin,
    yFt: cy + lx * sin + ly * cos,
  }));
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

function labelChain(
  doc: jsPDF,
  toPage: (xFt: number, yFt: number) => { x: number; y: number },
  points: PlanPoint[],
  closed: boolean,
  inside: PlanPoint,
) {
  const segs: Array<[PlanPoint, PlanPoint]> = [];
  for (let i = 1; i < points.length; i++) segs.push([points[i - 1], points[i]]);
  if (closed && points.length > 2) segs.push([points[points.length - 1], points[0]]);
  for (const [from, to] of segs) {
    const dx = to.xFt - from.xFt;
    const dy = to.yFt - from.yFt;
    if (Math.hypot(dx, dy) < 0.05) continue;
    const normal = outwardPlanNormal(from, to, inside);
    const mid = toPage((from.xFt + to.xFt) / 2 + normal.x * 1.2, (from.yFt + to.yFt) / 2 + normal.y * 1.2);
    textAt(doc, mid.x, mid.y, formatPlanLength(Math.hypot(dx, dy)), readableSegmentAngle(from, to) * (180 / Math.PI), 7);
  }
}

function textAt(doc: jsPDF, x: number, y: number, text: string, angleDeg: number, size: number) {
  doc.setFont("helvetica", "bold");
  doc.setFontSize(size);
  const width = doc.getTextWidth(text) + 6;
  const height = size + 3;
  const vertical = Math.abs(Math.abs(angleDeg) - 90) < 20;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.4);
  if (vertical) doc.rect(x - height / 2, y - width / 2, height, width, "FD");
  else doc.rect(x - width / 2, y - height / 2, width, height, "FD");
  doc.setTextColor(15, 23, 32);
  doc.text(text, x, y, { align: "center", baseline: "middle", angle: vertical ? -angleDeg : 0 });
}
