import type { jsPDF } from "jspdf";
import { drawRotatedLabel } from "./pdf-label.ts";
import { formatPlanLength } from "./plan-draw.ts";
import type { ConfigGroup } from "./types.ts";
import { resolveBay } from "./bay-config.ts";

const DIM_LEFT = 46;
const DIM_BOTTOM = 18;
const VIEW_GAP = 16;
const MAX_FRAME_H = 168;
const TITLE_H = 18;
const BLOCK_PAD = 12;

export interface ElevationBeamMark {
  bay: number;
  elevationIn: number;
  /** Page y of the beam top, relative to the graphic origin. */
  topY: number;
  heightPt: number;
  column: number;
}

export interface RackElevationLayout {
  scale: number;
  /** Graphic height from the top of the uprights through the dimension band. */
  height: number;
  groundY: number;
  uprightTopY: number;
  sideX: number;
  sideW: number;
  frontX: number;
  frontW: number;
  postXs: number[];
  postPt: number;
  bayWidthPt: number;
  bayWidthsPt: number[];
  beams: ElevationBeamMark[];
  uprightIn: number;
  depthIn: number;
  bayIn: number;
  bays: number;
}

function faceInches(faceHeight: string): number {
  const parsed = Number.parseFloat(faceHeight);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 5;
}

/**
 * Front elevation of one rack group, plus a side view of the frame.
 * Beam `height` is the top of the beam, matching the on-screen elevation.
 * Coordinates are relative to the top-left of the graphic.
 */
export function layoutRackElevation(
  group: Pick<
    ConfigGroup,
    "baysPerRow" | "beamLength" | "uprightDepth" | "uprightHeight" | "beamLevels" | "bayOverrides"
  > &
    Partial<Pick<ConfigGroup, "numRows">>,
  max: { w: number; h: number },
): RackElevationLayout {
  const bays = Math.max(1, group.baysPerRow);
  const bayConfigs = Array.from({ length: bays }, (_, b) =>
    resolveBay(group as ConfigGroup, 0, b),
  );
  const bayIn = Math.max(1, bayConfigs[0].beamLength);
  const rowIn = bayConfigs.reduce((sum, bay) => sum + bay.beamLength, 0);
  const depthIn = Math.max(1, group.uprightDepth);
  const uprightIn = Math.max(1, group.uprightHeight);
  const levels = bayConfigs.flatMap((bay) =>
    bay.beamLevels.map((level) => ({ height: level.height, faceIn: faceInches(level.faceHeight) })),
  );
  const topIn = Math.max(uprightIn, ...levels.map((level) => level.height), 1);
  const dimRight = levels.length > 0 ? 104 : 14;
  const maxFrame = Math.max(48, Math.min(MAX_FRAME_H, max.h - DIM_BOTTOM));
  const innerW = Math.max(48, max.w - DIM_LEFT - dimRight - VIEW_GAP);
  const scale = Math.min(maxFrame / topIn, innerW / (depthIn + rowIn));
  const sideW = depthIn * scale;
  const bayWidthsPt = bayConfigs.map((bay) => bay.beamLength * scale);
  const bayWidthPt = bayWidthsPt[0];
  const frontW = rowIn * scale;
  const frameH = topIn * scale;
  const groundY = frameH;
  const uprightTopY = groundY - uprightIn * scale;
  const sideX = DIM_LEFT;
  const frontX = sideX + sideW + VIEW_GAP;
  let postPt = Math.max(1.1, Math.min(3.2, 3 * scale));
  if (postPt > bayWidthPt * 0.35) postPt = Math.max(0.8, bayWidthPt * 0.22);

  const beamDrafts = bayConfigs.flatMap((bayConfig, bay) =>
    bayConfig.beamLevels.map((level) => {
      const topY = groundY - level.height * scale;
      const room = Math.max(0, groundY - topY);
      const faceIn = faceInches(level.faceHeight);
      const heightPt = room < 0.8 ? 0 : Math.min(Math.max(1.1, faceIn * scale), room);
      return { bay, elevationIn: level.height, topY, heightPt, column: 0 };
    }),
  );
  const uniqueTops = [...new Set(beamDrafts.map((beam) => beam.topY))].sort((a, b) => a - b);
  const columns: number[][] = [];
  const columnOf = new Map<number, number>();
  for (const topY of uniqueTops) {
    let column = 0;
    while (columns[column]?.some((placed) => Math.abs(placed - topY) < 8)) column += 1;
    if (!columns[column]) columns[column] = [];
    columns[column].push(topY);
    columnOf.set(topY, Math.min(column, 2));
  }
  const beams = beamDrafts.map((beam) => ({ ...beam, column: columnOf.get(beam.topY) ?? 0 }));
  const postXs = [frontX];
  for (const w of bayWidthsPt) postXs.push(postXs[postXs.length - 1] + w);
  return {
    scale,
    height: groundY + DIM_BOTTOM,
    groundY,
    uprightTopY,
    sideX,
    sideW,
    frontX,
    frontW,
    postXs,
    postPt,
    bayWidthPt,
    bayWidthsPt,
    beams,
    uprightIn,
    depthIn,
    bayIn,
    bays,
  };
}

export interface PdfPageBox {
  width: number;
  height: number;
  margin: number;
}

function elevationTitle(group: ConfigGroup): string {
  const name = group.name?.trim();
  const who = name && name !== group.id ? `${group.id}  ${name}` : group.id;
  const bayWord = group.baysPerRow === 1 ? "bay" : "bays";
  const rows = group.numRows > 1 ? `  ·  ${group.numRows} rows` : "";
  const hidden = group.visibleInFloorPlan === false ? "  ·  hidden on plan" : "";
  return `${who}  ·  Front elevation  ·  ${Math.max(0, group.baysPerRow)} ${bayWord}${rows}${hidden}`;
}

function scaleLabel(pointsPerInch: number): string {
  if (!(pointsPerInch > 0)) return "";
  const feetPerInch = 6 / pointsPerInch;
  const rounded = feetPerInch >= 10 ? feetPerInch.toFixed(1) : feetPerInch.toFixed(2);
  return `1 in = ${rounded} ft`;
}

function drawGround(doc: jsPDF, x0: number, x1: number, y: number) {
  doc.setDrawColor(51, 65, 85);
  doc.setLineWidth(1.15);
  doc.line(x0, y, x1, y);
  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.55);
  for (let x = x0 + 2; x < x1 - 3; x += 10) {
    doc.line(x, y, x - 3.5, y + 4);
  }
}

function drawPost(doc: jsPDF, x: number, top: number, ground: number, postPt: number) {
  doc.setDrawColor(15, 23, 32);
  doc.setLineWidth(1.05);
  doc.rect(x - postPt / 2, top, postPt, Math.max(1, ground - top), "S");
  doc.setLineWidth(1.25);
  doc.line(x - postPt * 0.9, ground, x + postPt * 0.9, ground);
}

function drawSideBraces(
  doc: jsPDF,
  xL: number,
  xR: number,
  ground: number,
  uprightTop: number,
  uprightIn: number,
  scale: number,
) {
  const span = ground - uprightTop;
  if (span < 8) return;
  const inset = Math.min(6 * scale, span * 0.12);
  const bot = ground - inset;
  const top = uprightTop + inset;
  if (bot - top < 4) return;
  doc.setDrawColor(100, 116, 139);
  doc.setLineWidth(0.7);
  doc.line(xL, bot, xR, bot);
  doc.line(xL, top, xR, top);
  const panels = Math.max(2, Math.round(uprightIn / 48));
  const step = (bot - top) / panels;
  let y = bot;
  let fromRight = true;
  for (let i = 0; i < panels; i++) {
    const next = i === panels - 1 ? top : y - step;
    doc.line(fromRight ? xR : xL, y, fromRight ? xL : xR, next);
    if (i < panels - 1) doc.line(xL, next, xR, next);
    y = next;
    fromRight = !fromRight;
  }
}

function drawHeightDim(
  doc: jsPDF,
  x: number,
  top: number,
  ground: number,
  label: string,
  anchorX: number,
) {
  doc.setDrawColor(180, 83, 9);
  doc.setLineWidth(0.7);
  doc.line(x, top, x, ground);
  doc.line(x - 3, top, x + 3, top);
  doc.line(x - 3, ground, x + 3, ground);
  drawRotatedLabel(
    doc,
    { x: anchorX, y: (top + ground) / 2 },
    label,
    Math.PI / 2,
    7,
    false,
    [180, 83, 9],
  );
}

function drawGroupElevation(
  doc: jsPDF,
  group: ConfigGroup,
  x: number,
  y: number,
  contentW: number,
  layout: RackElevationLayout,
) {
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 32);
  doc.text(elevationTitle(group), x, y + 11);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  const note = scaleLabel(layout.scale);
  doc.text(note, x + contentW, y + 11, { align: "right" });

  const ox = x;
  const oy = y + TITLE_H;
  const ground = oy + layout.groundY;
  const uprightTop = oy + layout.uprightTopY;
  const sideL = ox + layout.sideX;
  const sideR = sideL + layout.sideW;
  const frontL = ox + layout.frontX;
  const frontR = frontL + layout.frontW;

  drawSideBraces(doc, sideL, sideR, ground, uprightTop, layout.uprightIn, layout.scale);
  drawPost(doc, sideL, uprightTop, ground, layout.postPt);
  drawPost(doc, sideR, uprightTop, ground, layout.postPt);
  drawGround(doc, sideL - 4, sideR + 4, ground);

  for (const postX of layout.postXs) {
    drawPost(doc, ox + postX, uprightTop, ground, layout.postPt);
  }
  doc.setFillColor(241, 245, 249);
  doc.setDrawColor(15, 23, 32);
  doc.setLineWidth(0.9);
  for (const beam of layout.beams) {
    const left = ox + layout.postXs[beam.bay] + layout.postPt / 2;
    const right = ox + layout.postXs[beam.bay + 1] - layout.postPt / 2;
    if (right - left < 0.5 || beam.heightPt < 0.6) continue;
    doc.setDrawColor(15, 23, 32);
    doc.setLineWidth(0.9);
    doc.rect(left, oy + beam.topY, right - left, beam.heightPt, "FD");
    if (group.deckingType === "Wire Decking" || group.deckingType === "ProDeck (Punched Steel)") {
      // Front waterfall edge of the wire deck, matching the on-screen
      // elevation: one horizontal wire across the beam face, in the
      // wire-deck color (#0284c7).
      doc.setDrawColor(2, 132, 199);
      doc.setLineWidth(0.7);
      const waterfallY = oy + beam.topY + beam.heightPt * 0.45;
      doc.line(left, waterfallY, right, waterfallY);
    }
  }
  drawGround(doc, frontL - 4, frontR + 4, ground);

  drawHeightDim(doc, ox + 30, uprightTop, ground, formatPlanLength(layout.uprightIn / 12), ox + 14);
  doc.line(ox + 30, uprightTop, sideL, uprightTop);
  doc.line(ox + 30, ground, sideL, ground);

  doc.setFont("courier", "bold");
  doc.setFontSize(7);
  doc.setTextColor(180, 83, 9);
  const depthLabel = formatPlanLength(layout.depthIn / 12);
  doc.text(depthLabel, (sideL + sideR) / 2, ground + 12, { align: "center", baseline: "middle" });

  const bayLabels = layout.bayWidthsPt.map((w) => formatPlanLength(w / layout.scale / 12));
  const labelsFit = bayLabels.every(
    (label, bay) => doc.getTextWidth(label) <= layout.bayWidthsPt[bay] - 1,
  );
  if (labelsFit) {
    for (let bay = 0; bay < layout.bays; bay++) {
      const cx = ox + layout.postXs[bay] + layout.bayWidthsPt[bay] / 2;
      doc.text(bayLabels[bay], cx, ground + 12, { align: "center", baseline: "middle" });
    }
  } else {
    const uniform = bayLabels.every((label) => label === bayLabels[0]);
    doc.text(
      uniform ? `${layout.bays} @ ${bayLabels[0]}` : `${layout.bays} bays (mixed lengths)`,
      (frontL + frontR) / 2,
      ground + 12,
      { align: "center", baseline: "middle" },
    );
  }

  const seen = new Set<number>();
  for (const beam of layout.beams) {
    if (seen.has(beam.elevationIn)) continue;
    seen.add(beam.elevationIn);
    const dimY = oy + beam.topY;
    const tickX = frontR + 8 + beam.column * 30;
    doc.setDrawColor(180, 83, 9);
    doc.setLineWidth(0.6);
    doc.line(frontR, dimY, tickX, dimY);
    doc.line(tickX, dimY - 2.4, tickX, dimY + 2.4);
    doc.setFont("courier", "bold");
    doc.setFontSize(7);
    doc.setTextColor(180, 83, 9);
    doc.text(formatPlanLength(beam.elevationIn / 12), tickX + 3, dimY, {
      align: "left",
      baseline: "middle",
    });
  }
}

/** Elevations under the rack summary, continuing onto extra pages when needed. */
export function drawRackElevations(
  doc: jsPDF,
  groups: ConfigGroup[],
  startY: number,
  page: PdfPageBox,
): void {
  if (groups.length === 0) return;
  doc.setLineCap("butt");
  doc.setLineJoin("miter");
  const contentW = page.width - page.margin * 2;
  const bottom = page.height - page.margin;
  let y = startY;
  let titled = false;

  const header = () => {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12);
    doc.setTextColor(15, 23, 32);
    doc.text(titled ? "Elevations (continued)" : "Elevations", page.margin, y + 12);
    y += 22;
    titled = true;
  };
  const newPage = () => {
    doc.addPage("letter", "landscape");
    doc.setFillColor(255, 255, 255);
    doc.rect(0, 0, page.width, page.height, "F");
    y = page.margin;
    header();
  };

  if (y + 22 + 80 > bottom) newPage();
  else header();

  for (const group of groups) {
    const layout = layoutRackElevation(group, { w: contentW, h: MAX_FRAME_H + DIM_BOTTOM });
    const blockH = TITLE_H + layout.height + BLOCK_PAD;
    if (y + blockH > bottom) newPage();
    drawGroupElevation(doc, group, page.margin, y, contentW, layout);
    y += blockH;
  }
}
