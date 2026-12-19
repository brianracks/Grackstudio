import {
  FEATURE_TITLES,
  clearanceCallout,
  featureClearanceCorners,
  featureClearanceOverlaps,
  featureContains,
  featureMetrics,
  rackRuns,
} from "./building-features";
import { fenceLayout, resolvedGates } from "./chain-link";
import { rowFootprint } from "./geometry";
import { guardRailBounds, guardRailHit, guardRailPath } from "./guard-rail";
import { isItemSelected } from "./plan-select";
import {
  exteriorLoop,
  exteriorSegments,
  formatPlanLength,
  planCentroid,
  placeDimensionLabel,
  segmentLabelPose,
  type DimensionLabelBox,
} from "./plan-draw";
import { canvasToFeet, computeFloorPlanView, type FloorPlanView } from "./plan-view.ts";
import { rackEndBars, rackRunPlan } from "./rack-plan";
import type {
  BuildingFeature,
  BuildingFeatureKind,
  ChainLinkFence,
  ConfigGroup,
  Facility,
  FloorPlanItem,
  InteriorWall,
  MeasurementsMode,
  PlanPoint,
  SafetyElement,
} from "./types";

export type { FloorPlanView } from "./plan-view.ts";
export { canvasToFeet, computeFloorPlanView } from "./plan-view.ts";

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

function feetToCanvas(point: PlanPoint, view: FloorPlanView): { x: number; y: number } {
  return {
    x: view.startX + point.xFt * view.scale,
    y: view.startY + point.yFt * view.scale,
  };
}

function strokePlanSegment(
  ctx: CanvasRenderingContext2D,
  view: FloorPlanView,
  a: PlanPoint,
  b: PlanPoint,
  color: string,
  width: number,
  highlighted: boolean,
) {
  const from = feetToCanvas(a, view);
  const to = feetToCanvas(b, view);
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (highlighted) {
    ctx.strokeStyle = "rgba(180, 83, 9, 0.32)";
    ctx.lineWidth = width + 14;
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(to.x, to.y);
  ctx.stroke();
  ctx.restore();
}

function selectedOutlineSegments(selected: FloorPlanItem[]): Set<number> {
  const hits = new Set<number>();
  for (const item of selected) {
    if (item.type === "outline") hits.add(item.segment);
  }
  return hits;
}

function selectedFenceSegments(selected: FloorPlanItem[], fenceId: string): Set<number> {
  const hits = new Set<number>();
  for (const item of selected) {
    if (item.type === "fence" && item.fenceId === fenceId) hits.add(item.segment);
  }
  return hits;
}

function selectedWallSegments(selected: FloorPlanItem[], wallId: string): Set<number> {
  const hits = new Set<number>();
  for (const item of selected) {
    if (item.type === "wall" && item.wallId === wallId) hits.add(item.segment);
  }
  return hits;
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
  const pose = segmentLabelPose(from, to, inside, view.scale);
  if (!pose) return;
  const a = feetToCanvas(from, view);
  const b = feetToCanvas(to, view);
  if (Math.hypot(b.x - a.x, b.y - a.y) < 2) return;
  const mx = (a.x + b.x) / 2 + pose.normal.x * pose.offsetPx;
  const my = (a.y + b.y) / 2 + pose.normal.y * pose.offsetPx;
  ctx.save();
  ctx.translate(mx, my);
  ctx.rotate(pose.angleRad);
  ctx.font = `700 ${pose.fontPx}px 'Source Code Pro', monospace`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const textWidth = ctx.measureText(pose.text).width;
  const padX = 5;
  const boxW = textWidth + padX * 2;
  const boxH = pose.fontPx + 6;
  ctx.fillStyle = "rgba(255, 255, 255, 0.94)";
  ctx.strokeStyle = "rgba(15, 23, 32, 0.16)";
  ctx.lineWidth = 1;
  roundLabelRect(ctx, -boxW / 2, -boxH / 2, boxW, boxH, 4);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "#0f1720";
  ctx.fillText(pose.text, 0, 0);
  ctx.restore();
}

function traceFeet(ctx: CanvasRenderingContext2D, view: FloorPlanView, points: PlanPoint[]) {
  const first = feetToCanvas(points[0], view);
  ctx.beginPath();
  ctx.moveTo(first.x, first.y);
  for (let i = 1; i < points.length; i++) {
    const next = feetToCanvas(points[i], view);
    ctx.lineTo(next.x, next.y);
  }
  ctx.closePath();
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

function rotatedAabb(cx: number, cy: number, w: number, d: number, rotationDeg: number) {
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
    group.rowLayouts.forEach((row, rIdx) => {
      const { lengthFt, depthFt } = rowFootprint(group, rIdx);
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
    for (let i = group.rowLayouts.length - 1; i >= 0; i--) {
      const { lengthFt, depthFt } = rowFootprint(group, i);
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

interface DimensionSpec {
  x1Ft: number;
  y1Ft: number;
  x2Ft: number;
  y2Ft: number;
  label: string;
  color: string;
  isAisle: boolean;
}

function drawDimensionSpecs(
  ctx: CanvasRenderingContext2D,
  view: FloorPlanView,
  specs: DimensionSpec[],
) {
  // Wall distances (N/S/E/W) are what you steer by while dragging, so their
  // labels claim space first; aisle labels slide along their line or drop
  // out rather than stacking on top of each other.
  const ordered = [...specs].sort((a, b) => Number(a.isAisle) - Number(b.isAisle));
  const placed: DimensionLabelBox[] = [];
  for (const spec of ordered) {
    const x1Px = view.startX + spec.x1Ft * view.scale;
    const y1Px = view.startY + spec.y1Ft * view.scale;
    const x2Px = view.startX + spec.x2Ft * view.scale;
    const y2Px = view.startY + spec.y2Ft * view.scale;
    const lenPx = Math.hypot(x2Px - x1Px, y2Px - y1Px);
    if (lenPx < 8) continue;

    ctx.save();
    ctx.strokeStyle = spec.color;
    ctx.fillStyle = spec.color;
    ctx.lineWidth = spec.isAisle ? 2.4 : 1.8;
    ctx.beginPath();
    ctx.moveTo(x1Px, y1Px);
    ctx.lineTo(x2Px, y2Px);
    ctx.stroke();

    const angle = Math.atan2(y2Px - y1Px, x2Px - x1Px);
    const arrowSize = 6;
    const drawArrow = (px: number, py: number, a: number) => {
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(
        px - arrowSize * Math.cos(a - Math.PI / 6),
        py - arrowSize * Math.sin(a - Math.PI / 6),
      );
      ctx.lineTo(
        px - arrowSize * Math.cos(a + Math.PI / 6),
        py - arrowSize * Math.sin(a + Math.PI / 6),
      );
      ctx.closePath();
      ctx.fill();
    };
    drawArrow(x1Px, y1Px, angle + Math.PI);
    drawArrow(x2Px, y2Px, angle);

    // Label candidates: midpoint first, then slide along the line, then
    // flip to the other side. First spot that clears placed labels wins.
    const isHorizontal = Math.abs(x2Px - x1Px) >= Math.abs(y2Px - y1Px);
    const normal = isHorizontal ? { x: 0, y: -1 } : { x: 1, y: 0 };
    const candidates: Array<{ x: number; y: number }> = [];
    for (const side of [1, -1]) {
      for (const t of [0.5, 0.35, 0.65, 0.2, 0.8]) {
        candidates.push({
          x: x1Px + (x2Px - x1Px) * t + normal.x * 12 * side,
          y: y1Px + (y2Px - y1Px) * t + normal.y * 12 * side,
        });
      }
    }
    ctx.font = "700 10px 'Source Code Pro', monospace";
    const boxW = ctx.measureText(spec.label).width + 10;
    const boxH = 16;
    const spot = placeDimensionLabel(candidates, boxW, boxH, placed);
    if (spot) {
      ctx.fillStyle = "rgba(255, 255, 255, 0.94)";
      ctx.strokeStyle = spec.color;
      ctx.lineWidth = 1;
      roundLabelRect(ctx, spot.x - boxW / 2, spot.y - boxH / 2, boxW, boxH, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#0f1720";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(spec.label, spot.x, spot.y);
    }
    ctx.restore();
  }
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
  const sources = mode === "all" ? racks : racks.filter((r) => isItemSelected(r.item, selected));

  const specs: DimensionSpec[] = [];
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
      specs.push({ x1Ft: rA.maxX, y1Ft: midY, x2Ft: bestEast.minX, y2Ft: midY, label: `${formatPlanLength(minGapEast)} aisle`, color: "#15803d", isAisle: true });
    }
    if (bestSouth) {
      const midX = (Math.max(rA.minX, bestSouth.minX) + Math.min(rA.maxX, bestSouth.maxX)) / 2;
      specs.push({ x1Ft: midX, y1Ft: rA.maxY, x2Ft: midX, y2Ft: bestSouth.minY, label: `${formatPlanLength(minGapSouth)} aisle`, color: "#15803d", isAisle: true });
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
    specs.push({ x1Ft: 0, y1Ft: focus.cY, x2Ft: focus.minX, y2Ft: focus.cY, label: `${formatPlanLength(distWest)} W`, color: "#0284c7", isAisle: false });
    specs.push({ x1Ft: focus.maxX, y1Ft: focus.cY, x2Ft: facility.widthFt, y2Ft: focus.cY, label: `${formatPlanLength(distEast)} E`, color: "#0284c7", isAisle: false });
    specs.push({ x1Ft: focus.cX, y1Ft: 0, x2Ft: focus.cX, y2Ft: focus.minY, label: `${formatPlanLength(distNorth)} N`, color: "#0284c7", isAisle: false });
    specs.push({ x1Ft: focus.cX, y1Ft: focus.maxY, x2Ft: focus.cX, y2Ft: facility.lengthFt, label: `${formatPlanLength(distSouth)} S`, color: "#0284c7", isAisle: false });
  }
  drawDimensionSpecs(ctx, view, specs);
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
  } else if (
    feature.kind === "man_door" &&
    feature.manDoor !== "3-0-single" &&
    feature.manDoor !== "3-6-single"
  ) {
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
    chainLinkFences?: ChainLinkFence[];
    selectedWallId?: string | null;
    draft?: {
      kind: "outline" | "wall" | "fence";
      points: PlanPoint[];
      hover: PlanPoint | null;
    } | null;
    backdrop?: {
      image: CanvasImageSource;
      xFt: number;
      yFt: number;
      widthFt: number;
      lengthFt: number;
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
    chainLinkFences = [],
    selectedWallId = null,
    draft = null,
    backdrop = null,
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

  if (backdrop && backdrop.widthFt > 0 && backdrop.lengthFt > 0) {
    ctx.save();
    ctx.globalAlpha = 0.92;
    ctx.drawImage(
      backdrop.image,
      startX + backdrop.xFt * scale,
      startY + backdrop.yFt * scale,
      backdrop.widthFt * scale,
      backdrop.lengthFt * scale,
    );
    ctx.restore();
  }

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
  const outlineHits = selectedOutlineSegments(selected);
  if (!drawingOutline) {
    for (const segment of exteriorSegments(facility)) {
      const on = outlineHits.has(segment.index);
      strokePlanSegment(
        ctx,
        view,
        segment.a,
        segment.b,
        on ? "#b45309" : "#0284c7",
        on ? 6 : 3,
        on,
      );
    }
  }

  ctx.fillStyle = "#0284c7";
  ctx.font = "600 11px 'Source Code Pro', monospace";
  ctx.textAlign = "center";
  ctx.fillText(
    exterior
      ? `Custom outline · ${formatPlanLength(facility.widthFt)} W  ×  ${formatPlanLength(facility.lengthFt)} L`
      : `${formatPlanLength(facility.widthFt)} W  ×  ${formatPlanLength(facility.lengthFt)} L`,
    startX + facPxW / 2,
    startY - 46,
  );

  for (let gIdx = 0; gIdx < groups.length; gIdx++) {
    const group = groups[gIdx];
    if (group.visibleInFloorPlan === false) continue;

    for (let idx = 0; idx < group.rowLayouts.length; idx++) {
      const row = group.rowLayouts[idx];
      const item: FloorPlanItem = { type: "rack", groupIndex: gIdx, rowIndex: idx };
      const isSelected = isItemSelected(item, selected);
      const run = rackRunPlan(group, row);

      ctx.save();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = group.colorAccent;
      ctx.fillStyle = isSelected ? "rgba(45, 138, 78, 0.38)" : "rgba(226, 232, 240, 0.72)";
      for (const bay of run.bays) {
        traceFeet(ctx, view, bay.corners);
        ctx.fill();
        ctx.stroke();
      }
      if (run.flueTies.length > 0) {
        ctx.strokeStyle = "#64748b";
        ctx.lineWidth = 2;
        for (const [from, to] of run.flueTies) {
          const a = feetToCanvas(from, view);
          const b = feetToCanvas(to, view);
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
      if (group.hasEndProtectors) {
        ctx.fillStyle = "#eab308";
        ctx.strokeStyle = "#ca8a04";
        ctx.lineWidth = 1.5;
        for (const bar of rackEndBars(group, row, scale)) {
          traceFeet(ctx, view, bar);
          ctx.fill();
          ctx.stroke();
        }
      }
      ctx.fillStyle = "#0f1720";
      ctx.font = "700 8px 'Source Code Pro', monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (const bay of run.bays) {
        if (bay.widthFt * scale <= 28) continue;
        const at = feetToCanvas(bay.center, view);
        ctx.save();
        ctx.translate(at.x, at.y);
        ctx.rotate(bay.labelAngleRad);
        ctx.fillText(bay.label, 0, 0);
        ctx.restore();
      }
      if (isSelected) {
        const rowPxX = startX + row.xFt * scale;
        const rowPxY = startY + row.yFt * scale;
        const totalRowPxWidth = run.lengthFt * scale;
        const totalRowPxDepth = run.depthFt * scale;
        ctx.translate(rowPxX + totalRowPxWidth / 2, rowPxY + totalRowPxDepth / 2);
        ctx.rotate((row.rotation * Math.PI) / 180);
        ctx.strokeStyle = "#2d8a4e";
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 4]);
        ctx.strokeRect(
          -totalRowPxWidth / 2 - 6,
          -totalRowPxDepth / 2 - 6,
          totalRowPxWidth + 12,
          totalRowPxDepth + 12,
        );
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
    const hits = selectedWallSegments(selected, wall.id);
    const legacy = wall.id === selectedWallId;
    for (let index = 1; index < wall.points.length; index++) {
      const on = legacy || hits.has(index - 1);
      strokePlanSegment(
        ctx,
        view,
        wall.points[index - 1],
        wall.points[index],
        on ? "#b45309" : "#9ca3af",
        on ? 6 : 2.5,
        on,
      );
    }
    for (let index = 0; index < wall.points.length; index++) {
      const on = legacy || hits.has(index) || hits.has(index - 1);
      const at = feetToCanvas(wall.points[index], view);
      ctx.fillStyle = on ? "#b45309" : "#9ca3af";
      ctx.beginPath();
      ctx.arc(at.x, at.y, on ? 5 : 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  for (const fence of chainLinkFences) {
    const hits = selectedFenceSegments(selected, fence.id);
    const layout = fenceLayout(fence.points, fence.gates ?? []);
    const gates = resolvedGates(fence);
    const selectedGateIds = new Set(
      selected
        .filter(
          (item): item is Extract<FloorPlanItem, { type: "gate" }> =>
            item.type === "gate" && item.fenceId === fence.id,
        )
        .map((item) => item.gateId),
    );
    for (let index = 1; index < fence.points.length; index++) {
      const on = hits.has(index - 1);
      const segA = fence.points[index - 1];
      const segB = fence.points[index];
      const segLenFt = Math.hypot(segB.xFt - segA.xFt, segB.yFt - segA.yFt);
      if (segLenFt <= 0) continue;
      // Solid stretches of this segment, with gate openings cut out.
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
      if (cursor < segLenFt) stretches.push({ startFt: cursor, endFt: segLenFt });
      const atFt = (ft: number) =>
        feetToCanvas(
          {
            xFt: segA.xFt + ((segB.xFt - segA.xFt) * ft) / segLenFt,
            yFt: segA.yFt + ((segB.yFt - segA.yFt) * ft) / segLenFt,
          },
          view,
        );
      ctx.save();
      ctx.lineCap = "round";
      for (const stretch of stretches) {
        const a = atFt(stretch.startFt);
        const b = atFt(stretch.endFt);
        if (on) {
          ctx.strokeStyle = "rgba(180, 83, 9, 0.32)";
          ctx.lineWidth = 16;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
        // Chain-link reads as a dashed teal line with x-ticks.
        ctx.strokeStyle = on ? "#b45309" : "#0f766e";
        ctx.lineWidth = on ? 3 : 2.5;
        ctx.setLineDash([7, 4]);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.lineWidth = 1.2;
        const segLen = Math.hypot(b.x - a.x, b.y - a.y);
        const ticks = Math.floor(segLen / 14);
        for (let t = 1; t < ticks; t++) {
          const x = a.x + ((b.x - a.x) * t) / ticks;
          const y = a.y + ((b.y - a.y) * t) / ticks;
          ctx.beginPath();
          ctx.moveTo(x - 3, y - 3);
          ctx.lineTo(x + 3, y + 3);
          ctx.moveTo(x + 3, y - 3);
          ctx.lineTo(x - 3, y + 3);
          ctx.stroke();
        }
      }
      ctx.restore();
    }
    // Gates: leaf swung open ~60 degrees with its swing arc, label above.
    for (const gate of gates) {
      const on = selectedGateIds.has(gate.gate.id);
      const color = on ? "#b45309" : "#0f766e";
      const swing = (60 * Math.PI) / 180;
      const leaves =
        gate.widthFt >= 10
          ? [
              { hinge: gate.a, leafFt: gate.openingFt / 2, dir: 1 },
              { hinge: gate.b, leafFt: gate.openingFt / 2, dir: -1 },
            ]
          : [{ hinge: gate.a, leafFt: gate.openingFt, dir: 1 }];
      ctx.save();
      if (on) {
        const a = feetToCanvas(gate.a, view);
        const b = feetToCanvas(gate.b, view);
        ctx.strokeStyle = "rgba(180, 83, 9, 0.32)";
        ctx.lineWidth = 16;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      for (const leaf of leaves) {
        const hinge = feetToCanvas(leaf.hinge, view);
        const leafPx = leaf.leafFt * view.scale;
        const closedAngle = leaf.dir > 0 ? gate.angleRad : gate.angleRad + Math.PI;
        const openAngle = closedAngle - leaf.dir * swing;
        const tip = {
          x: hinge.x + Math.cos(openAngle) * leafPx,
          y: hinge.y + Math.sin(openAngle) * leafPx,
        };
        ctx.strokeStyle = color;
        ctx.lineWidth = on ? 3 : 2.5;
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(hinge.x, hinge.y);
        ctx.lineTo(tip.x, tip.y);
        ctx.stroke();
        // Swing arc from closed to open.
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.arc(hinge.x, hinge.y, leafPx, closedAngle, openAngle, leaf.dir > 0);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      const center = feetToCanvas(gate.center, view);
      const label = `GATE ${gate.widthFt}'`;
      ctx.font = "700 10px 'Source Code Pro', monospace";
      const w = ctx.measureText(label).width + 8;
      ctx.fillStyle = "rgba(240, 253, 250, 0.92)";
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(center.x - w / 2, center.y - 26, w, 14, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#134e4a";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, center.x, center.y - 18.5);
      ctx.restore();
    }
    for (const post of layout.posts) {
      const at = feetToCanvas(post.point, view);
      const terminal = post.kind === "terminal";
      const gatePost = post.kind === "gate";
      ctx.fillStyle = terminal || gatePost ? "#134e4a" : "#14b8a6";
      ctx.strokeStyle = "#f0fdfa";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(at.x, at.y, terminal || gatePost ? 4.5 : 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    // Height label on the longest segment.
    let bestIdx = 0;
    let bestLen = -1;
    for (let index = 1; index < fence.points.length; index++) {
      const len = Math.hypot(
        fence.points[index].xFt - fence.points[index - 1].xFt,
        fence.points[index].yFt - fence.points[index - 1].yFt,
      );
      if (len > bestLen) {
        bestLen = len;
        bestIdx = index - 1;
      }
    }
    if (bestLen > 0) {
      const a = feetToCanvas(fence.points[bestIdx], view);
      const b = feetToCanvas(fence.points[bestIdx + 1], view);
      const label = `CL ${fence.heightFt}'`;
      ctx.save();
      ctx.font = "700 10px 'Source Code Pro', monospace";
      const w = ctx.measureText(label).width + 8;
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      ctx.fillStyle = "rgba(240, 253, 250, 0.92)";
      ctx.strokeStyle = "#0f766e";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(mx - w / 2, my - 16, w, 14, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#134e4a";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, mx, my - 8.5);
      ctx.restore();
    }
  }
  if (draft && (draft.points.length > 0 || draft.hover)) {
    const chain = draft.hover ? [...draft.points, draft.hover] : draft.points;
    const color = draft.kind === "outline" ? "#0284c7" : draft.kind === "fence" ? "#0f766e" : "#9ca3af";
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
  if (!drawingOutline) {
    const loop = exteriorLoop(facility);
    const inside = loop.length >= 3 ? planCentroid(loop) : buildingCenter;
    for (const segment of exteriorSegments(facility)) {
      drawSegmentLength(ctx, view, segment.a, segment.b, inside);
    }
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
    const inside = draft.points.length >= 3 ? planCentroid(draft.points) : buildingCenter;
    drawSegmentLength(ctx, view, last, draft.hover, inside);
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
