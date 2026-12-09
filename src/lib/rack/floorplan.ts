import {
  FEATURE_TITLES,
  clearanceCallout,
  featureClearanceCorners,
  featureClearanceOverlaps,
  featureContains,
  featureMetrics,
  rackRuns,
} from "./building-features";
import { getRowMultiplicity, rowFootprint } from "./geometry";
import { guardRailBounds, guardRailHit, guardRailPath } from "./guard-rail";
import {
  formatPlanLength,
  outwardPlanNormal,
  planCentroid,
  planDistance,
  pointInPolygon,
  readableSegmentAngle,
} from "./plan-draw";
import type {
  BuildingFeature,
  BuildingFeatureKind,
  ConfigGroup,
  Facility,
  FloorPlanItem,
  InteriorWall,
  MeasurementsMode,
  PlanPoint,
  SafetyElement,
} from "./types";

export interface FloorPlanView {
  scale: number;
  startX: number;
  startY: number;
  facPxW: number;
  facPxL: number;
}

export interface MarqueeRect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface FacilityItemBounds {
  item: FloorPlanItem;
  kind: "rack" | SafetyElement["type"] | BuildingFeatureKind;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  cX: number;
  cY: number;
}

export function sameFloorPlanItem(a: FloorPlanItem, b: FloorPlanItem): boolean {
  if (a.type !== b.type) return false;
  if (a.type === "rack" && b.type === "rack") {
    return a.groupIndex === b.groupIndex && a.rowIndex === b.rowIndex;
  }
  if (a.type === "safety" && b.type === "safety") {
    return a.safetyIndex === b.safetyIndex;
  }
  if (a.type === "feature" && b.type === "feature") {
    return a.featureId === b.featureId;
  }
  return false;
}

export function isItemSelected(item: FloorPlanItem, selected: FloorPlanItem[]): boolean {
  return selected.some((s) => sameFloorPlanItem(s, item));
}

export function computeFloorPlanView(
  width: number,
  height: number,
  facility: Facility,
  zoom = 1,
  panX = 0,
  panY = 0,
): FloorPlanView {
  const baseScale = Math.min(
    (width - 120) / facility.widthFt,
    (height - 120) / facility.lengthFt,
  );
  const scale = baseScale * zoom;
  const facPxW = facility.widthFt * scale;
  const facPxL = facility.lengthFt * scale;
  return {
    scale,
    startX: (width - facPxW) / 2 + panX,
    startY: (height - facPxL) / 2 + panY,
    facPxW,
    facPxL,
  };
}

function feetToCanvas(point: PlanPoint, view: FloorPlanView): { x: number; y: number } {
  return {
    x: view.startX + point.xFt * view.scale,
    y: view.startY + point.yFt * view.scale,
  };
}

function strokePlanLoop(ctx: CanvasRenderingContext2D, view: FloorPlanView, points: PlanPoint[]) {
  const first = feetToCanvas(points[0], view);
  ctx.beginPath();
  ctx.moveTo(first.x, first.y);
  for (let i = 1; i < points.length; i++) {
    const next = feetToCanvas(points[i], view);
    ctx.lineTo(next.x, next.y);
  }
  ctx.closePath();
  ctx.stroke();
}

function drawPlanChain(
  ctx: CanvasRenderingContext2D,
  view: FloorPlanView,
  points: PlanPoint[],
  closed: boolean,
  color: string,
  width: number,
) {
  if (points.length === 0) return;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = width;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  const first = feetToCanvas(points[0], view);
  ctx.beginPath();
  ctx.moveTo(first.x, first.y);
  for (let i = 1; i < points.length; i++) {
    const next = feetToCanvas(points[i], view);
    ctx.lineTo(next.x, next.y);
  }
  if (closed) ctx.closePath();
  ctx.stroke();
  for (const point of points) {
    const at = feetToCanvas(point, view);
    ctx.beginPath();
    ctx.arc(at.x, at.y, Math.max(3, width), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function roundLabelRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function drawSegmentLength(
  ctx: CanvasRenderingContext2D,
  view: FloorPlanView,
  from: PlanPoint,
  to: PlanPoint,
  inside: PlanPoint,
) {
  if (planDistance(from, to) < 0.05) return;
  const a = feetToCanvas(from, view);
  const b = feetToCanvas(to, view);
  const span = Math.hypot(b.x - a.x, b.y - a.y);
  if (span < 2) return;
  const label = formatPlanLength(planDistance(from, to));
  const normal = outwardPlanNormal(from, to, inside);
  const fontPx = Math.round(Math.max(11, Math.min(15, 9 + view.scale * 0.45)));
  const offset = fontPx * 0.5 + 12;
  const mx = (a.x + b.x) / 2 + normal.x * offset;
  const my = (a.y + b.y) / 2 + normal.y * offset;
  ctx.save();
  ctx.translate(mx, my);
  ctx.rotate(readableSegmentAngle(from, to));
  ctx.font = `700 ${fontPx}px 'Source Code Pro', monospace`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const textWidth = ctx.measureText(label).width;
  const padX = 5;
  const boxW = textWidth + padX * 2;
  const boxH = fontPx + 6;
  ctx.fillStyle = "rgba(255, 255, 255, 0.94)";
  ctx.strokeStyle = "rgba(15, 23, 32, 0.16)";
  ctx.lineWidth = 1;
  roundLabelRect(ctx, -boxW / 2, -boxH / 2, boxW, boxH, 4);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "#0f1720";
  ctx.fillText(label, 0, 0);
  ctx.restore();
}

function drawChainSegmentLengths(
  ctx: CanvasRenderingContext2D,
  view: FloorPlanView,
  points: PlanPoint[],
  closed: boolean,
  inside: PlanPoint,
) {
  if (points.length < 2) return;
  for (let i = 1; i < points.length; i++) {
    drawSegmentLength(ctx, view, points[i - 1], points[i], inside);
  }
  if (closed && points.length > 2) {
    drawSegmentLength(ctx, view, points[points.length - 1], points[0], inside);
  }
}

export function canvasToFeet(
  x: number,
  y: number,
  view: FloorPlanView,
): { xFt: number; yFt: number } {
  return {
    xFt: (x - view.startX) / view.scale,
    yFt: (y - view.startY) / view.scale,
  };
}

function rotatedAabb(
  cx: number,
  cy: number,
  w: number,
  d: number,
  rotationDeg: number,
) {
  const rad = (rotationDeg * Math.PI) / 180;
  const hw = w / 2;
  const hd = d / 2;
  const corners: Array<[number, number]> = [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
  ];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [lx, ly] of corners) {
    const x = cx + lx * Math.cos(rad) - ly * Math.sin(rad);
    const y = cy + lx * Math.sin(rad) + ly * Math.cos(rad);
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  return { minX, maxX, minY, maxY };
}

export function computeFacilityItemsBounds(
  groups: ConfigGroup[],
  safety: SafetyElement[],
  features: BuildingFeature[] = [],
): FacilityItemBounds[] {
  const items: FacilityItemBounds[] = [];

  groups.forEach((group, gIdx) => {
    if (group.visibleInFloorPlan === false) return;
    const { lengthFt, depthFt } = rowFootprint(group);
    group.rowLayouts.forEach((row, rIdx) => {
      const cX = row.xFt + lengthFt / 2;
      const cY = row.yFt + depthFt / 2;
      const box = rotatedAabb(cX, cY, lengthFt, depthFt, row.rotation || 0);
      items.push({
        item: { type: "rack", groupIndex: gIdx, rowIndex: rIdx },
        kind: "rack",
        cX,
        cY,
        ...box,
      });
    });
  });

  safety.forEach((el, sIdx) => {
    if (el.type === "bollard") {
      const box = rotatedAabb(el.xFt, el.yFt, 1.5, 1.5, 0);
      items.push({
        item: { type: "safety", safetyIndex: sIdx },
        kind: el.type,
        cX: el.xFt,
        cY: el.yFt,
        ...box,
      });
      return;
    }
    const box = guardRailBounds(el);
    if (!box) return;
    items.push({
      item: { type: "safety", safetyIndex: sIdx },
      kind: el.type,
      ...box,
    });
  });

  for (const feature of features) {
    const metrics = featureMetrics(feature);
    const box = rotatedAabb(
      feature.xFt,
      feature.yFt,
      metrics.widthFt,
      metrics.depthFt,
      feature.rotation || 0,
    );
    items.push({
      item: { type: "feature", featureId: feature.id },
      kind: feature.kind,
      cX: feature.xFt,
      cY: feature.yFt,
      ...box,
    });
  }

  return items;
}

export function hitTestFloorPlan(
  mouseFtX: number,
  mouseFtY: number,
  groups: ConfigGroup[],
  safety: SafetyElement[],
  features: BuildingFeature[] = [],
): FloorPlanItem | null {
  for (let i = features.length - 1; i >= 0; i--) {
    const feature = features[i];
    if (featureContains(feature, mouseFtX, mouseFtY)) {
      return { type: "feature", featureId: feature.id };
    }
  }

  for (let s = safety.length - 1; s >= 0; s--) {
    const el = safety[s];
    if (el.type === "bollard") {
      const distSq = (mouseFtX - el.xFt) ** 2 + (mouseFtY - el.yFt) ** 2;
      if (distSq <= 9) return { type: "safety", safetyIndex: s };
      continue;
    }
    if (guardRailHit(el, mouseFtX, mouseFtY)) return { type: "safety", safetyIndex: s };
  }

  for (let g = groups.length - 1; g >= 0; g--) {
    const group = groups[g];
    if (group.visibleInFloorPlan === false) continue;
    const { lengthFt, depthFt } = rowFootprint(group);
    for (let i = group.rowLayouts.length - 1; i >= 0; i--) {
      const row = group.rowLayouts[i];
      const centerFtX = row.xFt + lengthFt / 2;
      const centerFtY = row.yFt + depthFt / 2;
      const rad = (-row.rotation * Math.PI) / 180;
      const dx = mouseFtX - centerFtX;
      const dy = mouseFtY - centerFtY;
      const localX = dx * Math.cos(rad) - dy * Math.sin(rad);
      const localY = dx * Math.sin(rad) + dy * Math.cos(rad);
      if (Math.abs(localX) <= lengthFt / 2 + 1.5 && Math.abs(localY) <= depthFt / 2 + 1.5) {
        return { type: "rack", groupIndex: g, rowIndex: i };
      }
    }
  }
  return null;
}

export function itemsInLasso(
  lasso: Array<{ x: number; y: number }>,
  view: FloorPlanView,
  groups: ConfigGroup[],
  safety: SafetyElement[],
  features: BuildingFeature[] = [],
): FloorPlanItem[] {
  if (lasso.length < 3) return [];
  return computeFacilityItemsBounds(groups, safety, features)
    .filter((it) =>
      pointInPolygon(view.startX + it.cX * view.scale, view.startY + it.cY * view.scale, lasso),
    )
    .map((it) => it.item);
}

export function wallsInLasso(
  lasso: Array<{ x: number; y: number }>,
  view: FloorPlanView,
  walls: InteriorWall[],
): string[] {
  if (lasso.length < 3) return [];
  const hits: string[] = [];
  for (const wall of walls) {
    let inside = false;
    for (let i = 1; i < wall.points.length; i++) {
      const a = wall.points[i - 1];
      const b = wall.points[i];
      const samples = [a, b, { xFt: (a.xFt + b.xFt) / 2, yFt: (a.yFt + b.yFt) / 2 }];
      if (
        samples.some((point) =>
          pointInPolygon(
            view.startX + point.xFt * view.scale,
            view.startY + point.yFt * view.scale,
            lasso,
          ),
        )
      ) {
        inside = true;
        break;
      }
    }
    if (inside) hits.push(wall.id);
  }
  return hits;
}

export function itemsInMarquee(
  marquee: MarqueeRect,
  view: FloorPlanView,
  groups: ConfigGroup[],
  safety: SafetyElement[],
  features: BuildingFeature[] = [],
): FloorPlanItem[] {
  const ft1 = canvasToFeet(marquee.x1, marquee.y1, view);
  const ft2 = canvasToFeet(marquee.x2, marquee.y2, view);
  const minX = Math.min(ft1.xFt, ft2.xFt);
  const maxX = Math.max(ft1.xFt, ft2.xFt);
  const minY = Math.min(ft1.yFt, ft2.yFt);
  const maxY = Math.max(ft1.yFt, ft2.yFt);
  return computeFacilityItemsBounds(groups, safety, features)
    .filter((it) => it.minX < maxX && it.maxX > minX && it.minY < maxY && it.maxY > minY)
    .map((it) => it.item);
}

function drawDimensionLine(
  ctx: CanvasRenderingContext2D,
  view: FloorPlanView,
  x1Ft: number,
  y1Ft: number,
  x2Ft: number,
  y2Ft: number,
  label: string,
  color: string,
  isAisle: boolean,
) {
  const x1Px = view.startX + x1Ft * view.scale;
  const y1Px = view.startY + y1Ft * view.scale;
  const x2Px = view.startX + x2Ft * view.scale;
  const y2Px = view.startY + y2Ft * view.scale;
  const lenPx = Math.hypot(x2Px - x1Px, y2Px - y1Px);
  if (lenPx < 8) return;

  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = isAisle ? 2.4 : 1.8;
  ctx.beginPath();
  ctx.moveTo(x1Px, y1Px);
  ctx.lineTo(x2Px, y2Px);
  ctx.stroke();

  const angle = Math.atan2(y2Px - y1Px, x2Px - x1Px);
  const arrowSize = 6;
  const drawArrow = (px: number, py: number, a: number) => {
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(px - arrowSize * Math.cos(a - Math.PI / 6), py - arrowSize * Math.sin(a - Math.PI / 6));
    ctx.lineTo(px - arrowSize * Math.cos(a + Math.PI / 6), py - arrowSize * Math.sin(a + Math.PI / 6));
    ctx.closePath();
    ctx.fill();
  };
  drawArrow(x1Px, y1Px, angle + Math.PI);
  drawArrow(x2Px, y2Px, angle);

  const midX = (x1Px + x2Px) / 2;
  const midY = (y1Px + y2Px) / 2;
  const isHorizontal = Math.abs(x2Px - x1Px) >= Math.abs(y2Px - y1Px);
  const textX = isHorizontal ? midX : midX + 14;
  const textY = isHorizontal ? midY - 11 : midY;

  ctx.font = "700 10px 'Source Code Pro', monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 3.5;
  ctx.lineJoin = "round";
  ctx.strokeText(label, textX, textY);
  ctx.fillStyle = "#0f1720";
  ctx.fillText(label, textX, textY);
  ctx.restore();
}

function drawMeasurements(
  ctx: CanvasRenderingContext2D,
  view: FloorPlanView,
  facility: Facility,
  bounds: FacilityItemBounds[],
  selected: FloorPlanItem[],
  mode: MeasurementsMode,
) {
  if (mode === "off") return;
  const racks = bounds.filter((b) => b.kind === "rack");
  const sources =
    mode === "all"
      ? racks
      : racks.filter((r) => isItemSelected(r.item, selected));

  for (const rA of sources) {
    let bestEast: FacilityItemBounds | null = null;
    let minGapEast = Infinity;
    let bestSouth: FacilityItemBounds | null = null;
    let minGapSouth = Infinity;

    for (const rB of racks) {
      if (rA === rB) continue;
      const overlapY = Math.max(0, Math.min(rA.maxY, rB.maxY) - Math.max(rA.minY, rB.minY));
      if (overlapY > 0.5 && rA.maxX < rB.minX) {
        const gapX = rB.minX - rA.maxX;
        if (gapX < minGapEast && gapX <= 45) {
          minGapEast = gapX;
          bestEast = rB;
        }
      }
      const overlapX = Math.max(0, Math.min(rA.maxX, rB.maxX) - Math.max(rA.minX, rB.minX));
      if (overlapX > 0.5 && rA.maxY < rB.minY) {
        const gapY = rB.minY - rA.maxY;
        if (gapY < minGapSouth && gapY <= 45) {
          minGapSouth = gapY;
          bestSouth = rB;
        }
      }
    }

    if (bestEast) {
      const midY = (Math.max(rA.minY, bestEast.minY) + Math.min(rA.maxY, bestEast.maxY)) / 2;
      drawDimensionLine(
        ctx,
        view,
        rA.maxX,
        midY,
        bestEast.minX,
        midY,
        `${minGapEast.toFixed(1)}' aisle`,
        "#15803d",
        true,
      );
    }
    if (bestSouth) {
      const midX = (Math.max(rA.minX, bestSouth.minX) + Math.min(rA.maxX, bestSouth.maxX)) / 2;
      drawDimensionLine(
        ctx,
        view,
        midX,
        rA.maxY,
        midX,
        bestSouth.minY,
        `${minGapSouth.toFixed(1)}' aisle`,
        "#15803d",
        true,
      );
    }
  }

  const focus =
    selected.length === 1
      ? bounds.find((b) => isItemSelected(b.item, selected))
      : mode === "all"
        ? racks[0]
        : null;
  if (focus && selected.length === 1) {
    const distWest = Math.max(0, focus.minX);
    const distEast = Math.max(0, facility.widthFt - focus.maxX);
    const distNorth = Math.max(0, focus.minY);
    const distSouth = Math.max(0, facility.lengthFt - focus.maxY);
    drawDimensionLine(ctx, view, 0, focus.cY, focus.minX, focus.cY, `${distWest.toFixed(1)}' W`, "#0284c7", false);
    drawDimensionLine(ctx, view, focus.maxX, focus.cY, facility.widthFt, focus.cY, `${distEast.toFixed(1)}' E`, "#0284c7", false);
    drawDimensionLine(ctx, view, focus.cX, 0, focus.cX, focus.minY, `${distNorth.toFixed(1)}' N`, "#0284c7", false);
    drawDimensionLine(ctx, view, focus.cX, focus.maxY, focus.cX, facility.lengthFt, `${distSouth.toFixed(1)}' S`, "#0284c7", false);
  }
}

function drawSafetyElement(
  ctx: CanvasRenderingContext2D,
  view: FloorPlanView,
  el: SafetyElement,
  selected: boolean,
) {
  const { scale, startX, startY } = view;
  ctx.save();
  if (el.type === "bollard") {
    const x = startX + el.xFt * scale;
    const y = startY + el.yFt * scale;
    const rPx = Math.max(5, 6 * (scale / 3));
    ctx.translate(x, y);
    ctx.fillStyle = selected ? "#38bdf8" : "#eab308";
    ctx.strokeStyle = "#0f1720";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, rPx, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#0f1720";
    ctx.font = "700 8px 'Source Code Pro', monospace";
    ctx.textAlign = "center";
    ctx.fillText("BOLLARD", 0, -rPx - 4);
    if (selected) {
      ctx.strokeStyle = "#15803d";
      ctx.lineWidth = 2;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.arc(0, 0, rPx + 6, 0, Math.PI * 2);
      ctx.stroke();
    }
  } else {
    const path = guardRailPath(el);
    const doubled = el.type === "guard_rail_double";
    const railPxWidth = Math.max(5, scale * (doubled ? 0.35 : 0.7));
    ctx.fillStyle = selected ? "#38bdf8" : "#eab308";
    ctx.strokeStyle = "#0f1720";
    ctx.lineWidth = 1.5;
    for (const seg of path.segments) {
      const a = feetToCanvas({ xFt: seg.x1, yFt: seg.y1 }, view);
      const b = feetToCanvas({ xFt: seg.x2, yFt: seg.y2 }, view);
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      ctx.save();
      ctx.translate(a.x, a.y);
      ctx.rotate(ang);
      if (doubled) {
        ctx.fillRect(0, -railPxWidth - 2, len, railPxWidth);
        ctx.strokeRect(0, -railPxWidth - 2, len, railPxWidth);
        ctx.fillRect(0, 2, len, railPxWidth);
        ctx.strokeRect(0, 2, len, railPxWidth);
      } else {
        ctx.fillRect(0, -railPxWidth / 2, len, railPxWidth);
        ctx.strokeRect(0, -railPxWidth / 2, len, railPxWidth);
      }
      ctx.restore();
    }
    ctx.fillStyle = "#ca8a04";
    for (const post of path.posts) {
      const at = feetToCanvas(post, view);
      const postW = Math.max(6, scale * 0.55);
      ctx.fillRect(at.x - postW / 2, at.y - postW / 2, postW, postW);
      ctx.strokeRect(at.x - postW / 2, at.y - postW / 2, postW, postW);
    }
    if (path.segments.length > 0) {
      const seg = path.segments[0];
      const a = feetToCanvas({ xFt: seg.x1, yFt: seg.y1 }, view);
      const b = feetToCanvas({ xFt: seg.x2, yFt: seg.y2 }, view);
      ctx.fillStyle = "#0f1720";
      ctx.font = "700 8px 'Source Code Pro', monospace";
      ctx.textAlign = "center";
      const tag = doubled ? "DGR" : "SGR";
      ctx.fillText(tag, (a.x + b.x) / 2, (a.y + b.y) / 2 - 10);
    }
  }
  ctx.restore();
}

const FEATURE_FILL: Record<BuildingFeatureKind, string> = {
  dock_door: "#0284c7",
  man_door: "#d6d3d1",
  column: "#64748b",
  elec_panel: "#6b7280",
  fire_riser: "#dc2626",
};

function drawHaloText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  color: string,
) {
  ctx.font = "700 10px 'Source Code Pro', monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineWidth = 3;
  ctx.strokeStyle = "#ffffff";
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

function drawBuildingFeature(
  ctx: CanvasRenderingContext2D,
  view: FloorPlanView,
  feature: BuildingFeature,
  groups: ConfigGroup[],
  selected: boolean,
) {
  const metrics = featureMetrics(feature);
  const zone = featureClearanceCorners(feature);
  const overlap = featureClearanceOverlaps(feature, rackRuns(groups));
  if (zone && zone.length > 0) {
    const first = feetToCanvas(zone[0], view);
    ctx.beginPath();
    ctx.moveTo(first.x, first.y);
    for (let i = 1; i < zone.length; i++) {
      const next = feetToCanvas(zone[i], view);
      ctx.lineTo(next.x, next.y);
    }
    ctx.closePath();
    ctx.save();
    ctx.fillStyle = overlap ? "rgba(217, 119, 6, 0.28)" : "rgba(14, 165, 233, 0.12)";
    ctx.strokeStyle = overlap ? "#b45309" : "#0284c7";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 4]);
    ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);
    let zx = 0;
    let zy = 0;
    for (const point of zone) {
      zx += point.xFt;
      zy += point.yFt;
    }
    const at = feetToCanvas({ xFt: zx / zone.length, yFt: zy / zone.length }, view);
    const callout = overlap ? "Rack in clearance" : clearanceCallout(feature);
    if (callout) drawHaloText(ctx, callout, at.x, at.y, overlap ? "#9a3412" : "#0369a1");
    ctx.restore();
  }

  const at = feetToCanvas({ xFt: feature.xFt, yFt: feature.yFt }, view);
  const w = Math.max(4, metrics.widthFt * view.scale);
  const d = Math.max(4, metrics.depthFt * view.scale);
  ctx.save();
  ctx.translate(at.x, at.y);
  ctx.rotate((feature.rotation * Math.PI) / 180);
  ctx.fillStyle = selected ? "#38bdf8" : FEATURE_FILL[feature.kind];
  ctx.strokeStyle = "#0f1720";
  ctx.lineWidth = 1.5;
  ctx.fillRect(-w / 2, -d / 2, w, d);
  ctx.strokeRect(-w / 2, -d / 2, w, d);
  if (feature.kind === "column") {
    ctx.beginPath();
    ctx.moveTo(-w / 2, -d / 2);
    ctx.lineTo(w / 2, d / 2);
    ctx.moveTo(w / 2, -d / 2);
    ctx.lineTo(-w / 2, d / 2);
    ctx.stroke();
  } else if (feature.kind === "dock_door") {
    ctx.strokeStyle = "#e0f2fe";
    ctx.lineWidth = 1;
    for (let i = 1; i <= 4; i++) {
      const y = -d / 2 + (d * i) / 5;
      ctx.beginPath();
      ctx.moveTo(-w / 2 + 1, y);
      ctx.lineTo(w / 2 - 1, y);
      ctx.stroke();
    }
  } else if (feature.kind === "man_door" && feature.manDoor !== "3-0-single" && feature.manDoor !== "3-6-single") {
    ctx.beginPath();
    ctx.moveTo(0, -d / 2);
    ctx.lineTo(0, d / 2);
    ctx.stroke();
  } else if (feature.kind === "fire_riser") {
    ctx.fillStyle = "#7f1d1d";
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(3, Math.min(w, d) * 0.28), 0, Math.PI * 2);
    ctx.fill();
  }
  if (selected) {
    ctx.strokeStyle = "#15803d";
    ctx.lineWidth = 2;
    ctx.setLineDash([3, 3]);
    ctx.strokeRect(-w / 2 - 5, -d / 2 - 5, w + 10, d + 10);
    ctx.setLineDash([]);
  }
  ctx.restore();
  drawHaloText(
    ctx,
    feature.label || FEATURE_TITLES[feature.kind],
    at.x,
    at.y - d / 2 - 12,
    "#0f1720",
  );
}

export function drawFloorPlan(
  ctx: CanvasRenderingContext2D,
  opts: {
    width: number;
    height: number;
    groups: ConfigGroup[];
    facility: Facility;
    selected: FloorPlanItem[];
    safety: SafetyElement[];
    features?: BuildingFeature[];
    measurementsMode: MeasurementsMode;
    zoom?: number;
    panX?: number;
    panY?: number;
    marquee?: MarqueeRect | null;
    outline?: PlanPoint[] | null;
    interiorWalls?: InteriorWall[];
    selectedWallIds?: string[];
    lasso?: Array<{ x: number; y: number }> | null;
    draft?: {
      kind: "outline" | "wall";
      points: PlanPoint[];
      hover: PlanPoint | null;
    } | null;
  },
): FloorPlanView {
  const {
    width,
    height,
    groups,
    facility,
    selected,
    safety,
    features = [],
    measurementsMode,
    zoom = 1,
    panX = 0,
    panY = 0,
    marquee = null,
    outline = null,
    interiorWalls = [],
    selectedWallIds = [],
    lasso = null,
    draft = null,
  } = opts;
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "#e8eef4";
  ctx.fillRect(0, 0, width, height);

  const view = computeFloorPlanView(width, height, facility, zoom, panX, panY);
  const { scale, startX, startY, facPxW, facPxL } = view;

  ctx.save();
  ctx.beginPath();
  ctx.rect(startX, startY, facPxW, facPxL);
  ctx.clip();

  ctx.strokeStyle = "#d5dde6";
  ctx.lineWidth = 1;
  const gridStep = scale * 10;
  if (gridStep > 6) {
    for (let x = startX; x <= startX + facPxW + 0.5; x += gridStep) {
      ctx.beginPath();
      ctx.moveTo(x, startY);
      ctx.lineTo(x, startY + facPxL);
      ctx.stroke();
    }
    for (let y = startY; y <= startY + facPxL + 0.5; y += gridStep) {
      ctx.beginPath();
      ctx.moveTo(startX, y);
      ctx.lineTo(startX + facPxW, y);
      ctx.stroke();
    }
  }
  ctx.restore();

  const drawingOutline = draft?.kind === "outline";
  const exterior = !drawingOutline && outline && outline.length >= 3 ? outline : null;
  ctx.strokeStyle = "#0284c7";
  ctx.lineWidth = 3;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  if (exterior) {
    strokePlanLoop(ctx, view, exterior);
  } else if (!drawingOutline) {
    ctx.strokeRect(startX, startY, facPxW, facPxL);
  }

  ctx.fillStyle = "#0284c7";
  ctx.font = "600 11px 'Source Code Pro', monospace";
  ctx.textAlign = "center";
  ctx.fillText(
    exterior
      ? `Custom outline · ${facility.widthFt}' W  ×  ${facility.lengthFt}' L`
      : `${facility.widthFt}' W  ×  ${facility.lengthFt}' L`,
    startX + facPxW / 2,
    startY - 46,
  );

  for (let gIdx = 0; gIdx < groups.length; gIdx++) {
    const group = groups[gIdx];
    if (group.visibleInFloorPlan === false) continue;

    const mult = getRowMultiplicity(group);
    const bayPxWidth = (group.beamLength / 12) * scale;
    const framePxDepth = (group.uprightDepth / 12) * scale;
    const fluePxGap = ((group.rowSpacerLength || 12) / 12) * scale;
    const totalRowPxWidth = group.baysPerRow * bayPxWidth;
    const totalRowPxDepth = mult * framePxDepth + (mult - 1) * fluePxGap;
    const sideLetters = ["A", "B", "C", "D"];

    for (let idx = 0; idx < group.rowLayouts.length; idx++) {
      const row = group.rowLayouts[idx];
      const item: FloorPlanItem = { type: "rack", groupIndex: gIdx, rowIndex: idx };
      const isSelected = isItemSelected(item, selected);
      const rowPxX = startX + row.xFt * scale;
      const rowPxY = startY + row.yFt * scale;

      ctx.save();
      const centerX = rowPxX + totalRowPxWidth / 2;
      const centerY = rowPxY + totalRowPxDepth / 2;
      ctx.translate(centerX, centerY);
      ctx.rotate((row.rotation * Math.PI) / 180);
      ctx.translate(-totalRowPxWidth / 2, -totalRowPxDepth / 2);

      for (let s = 0; s < mult; s++) {
        const topY = s * (framePxDepth + fluePxGap);
        const prefix = mult > 1 ? `${row.id}${sideLetters[s]}` : row.id;
        ctx.strokeStyle = group.colorAccent;
        ctx.lineWidth = 1.5;
        for (let b = 0; b < group.baysPerRow; b++) {
          const bx = b * bayPxWidth;
          ctx.fillStyle = isSelected ? "rgba(45, 138, 78, 0.38)" : "rgba(226, 232, 240, 0.72)";
          ctx.fillRect(bx, topY, bayPxWidth, framePxDepth);
          ctx.strokeRect(bx, topY, bayPxWidth, framePxDepth);
          ctx.fillStyle = "#0f1720";
          ctx.font = "700 8px 'Source Code Pro', monospace";
          ctx.textAlign = "center";
          if (bayPxWidth > 28) {
            ctx.fillText(
              `${group.id}-${prefix}-B${b + 1}`,
              bx + bayPxWidth / 2,
              topY + framePxDepth / 2 + 3,
            );
          }
        }
      }

      if (mult > 1) {
        ctx.strokeStyle = "#64748b";
        ctx.lineWidth = 2;
        for (let s = 0; s < mult - 1; s++) {
          const gapTopY = s * (framePxDepth + fluePxGap) + framePxDepth;
          for (let b = 0; b <= group.baysPerRow; b++) {
            const x = b * bayPxWidth;
            ctx.beginPath();
            ctx.moveTo(x, gapTopY);
            ctx.lineTo(x, gapTopY + fluePxGap);
            ctx.stroke();
          }
        }
      }

      if (group.hasEndProtectors) {
        ctx.fillStyle = "#eab308";
        ctx.strokeStyle = "#ca8a04";
        ctx.lineWidth = 1.5;
        ctx.fillRect(-6, -2, 4, totalRowPxDepth + 4);
        ctx.strokeRect(-6, -2, 4, totalRowPxDepth + 4);
        ctx.fillRect(totalRowPxWidth + 2, -2, 4, totalRowPxDepth + 4);
        ctx.strokeRect(totalRowPxWidth + 2, -2, 4, totalRowPxDepth + 4);
      }

      if (isSelected) {
        ctx.strokeStyle = "#2d8a4e";
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 4]);
        ctx.strokeRect(-6, -6, totalRowPxWidth + 12, totalRowPxDepth + 12);
        ctx.setLineDash([]);
      }
      ctx.restore();
    }
  }

  safety.forEach((el, idx) => {
    drawSafetyElement(
      ctx,
      view,
      el,
      isItemSelected({ type: "safety", safetyIndex: idx }, selected),
    );
  });

  for (const feature of features) {
    drawBuildingFeature(
      ctx,
      view,
      feature,
      groups,
      isItemSelected({ type: "feature", featureId: feature.id }, selected),
    );
  }

  const bounds = computeFacilityItemsBounds(groups, safety, features);
  drawMeasurements(ctx, view, facility, bounds, selected, measurementsMode);

  for (const wall of interiorWalls) {
    const wallSelected = selectedWallIds.includes(wall.id);
    drawPlanChain(ctx, view, wall.points, false, wallSelected ? "#b45309" : "#9ca3af", wallSelected ? 3.5 : 2);
  }
  if (draft && (draft.points.length > 0 || draft.hover)) {
    const chain = draft.hover ? [...draft.points, draft.hover] : draft.points;
    const color = draft.kind === "outline" ? "#0284c7" : "#9ca3af";
    drawPlanChain(ctx, view, chain, false, color, draft.kind === "outline" ? 3 : 2);
    if (draft.kind === "outline" && draft.points.length > 0) {
      const first = feetToCanvas(draft.points[0], view);
      ctx.fillStyle = "#0284c7";
      ctx.beginPath();
      ctx.arc(first.x, first.y, 6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const buildingCenter = { xFt: facility.widthFt / 2, yFt: facility.lengthFt / 2 };
  if (exterior) {
    drawChainSegmentLengths(ctx, view, exterior, true, planCentroid(exterior));
  } else if (!drawingOutline) {
    drawChainSegmentLengths(
      ctx,
      view,
      [
        { xFt: 0, yFt: 0 },
        { xFt: facility.widthFt, yFt: 0 },
        { xFt: facility.widthFt, yFt: facility.lengthFt },
        { xFt: 0, yFt: facility.lengthFt },
      ],
      true,
      buildingCenter,
    );
  }
  for (const wall of interiorWalls) {
    drawChainSegmentLengths(ctx, view, wall.points, false, buildingCenter);
  }
  if (draft && draft.points.length >= 2) {
    const inside = draft.points.length >= 3 ? planCentroid(draft.points) : buildingCenter;
    drawChainSegmentLengths(ctx, view, draft.points, false, inside);
  }
  if (draft && draft.points.length > 0 && draft.hover) {
    const last = draft.points[draft.points.length - 1];
    const inside =
      draft.points.length >= 3 ? planCentroid(draft.points) : buildingCenter;
    drawSegmentLength(ctx, view, last, draft.hover, inside);
  }

  if (lasso && lasso.length > 1) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(lasso[0].x, lasso[0].y);
    for (let i = 1; i < lasso.length; i++) ctx.lineTo(lasso[i].x, lasso[i].y);
    ctx.closePath();
    ctx.fillStyle = "rgba(45, 138, 78, 0.16)";
    ctx.strokeStyle = "#2d8a4e";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 3]);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  if (marquee) {
    const mx1 = Math.min(marquee.x1, marquee.x2);
    const mx2 = Math.max(marquee.x1, marquee.x2);
    const my1 = Math.min(marquee.y1, marquee.y2);
    const my2 = Math.max(marquee.y1, marquee.y2);
    ctx.save();
    ctx.fillStyle = "rgba(45, 138, 78, 0.16)";
    ctx.strokeStyle = "#2d8a4e";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 3]);
    ctx.fillRect(mx1, my1, mx2 - mx1, my2 - my1);
    ctx.strokeRect(mx1, my1, mx2 - mx1, my2 - my1);
    ctx.restore();
  }

  return view;
} 
