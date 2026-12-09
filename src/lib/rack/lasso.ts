import { featureMetrics } from "./building-features.ts";
import { rowFootprint } from "./geometry.ts";
import { guardRailBounds } from "./guard-rail.ts";
import type {
  BuildingFeature,
  ConfigGroup,
  FloorPlanItem,
  InteriorWall,
  PlanPoint,
  SafetyElement,
} from "./types.ts";

export interface LassoPoint {
  x: number;
  y: number;
}

export type FloorPlanPointerAction =
  | "ignore"
  | "draw"
  | "pinch"
  | "pan"
  | "lasso"
  | "mouse-primary"
  | "touch-primary";

/**
 * Desktop mouse uses left-drag to pan and right-drag to lasso.
 * Touch, pen, and wall-drawing keep the gestures they already had.
 */
export function floorPlanPointerAction(input: {
  pointerType: string;
  button: number;
  shiftKey: boolean;
  drawing: boolean;
  activePointers: number;
}): FloorPlanPointerAction {
  const mouse = input.pointerType === "mouse";
  if (input.button === 2) {
    if (mouse && !input.drawing) return "lasso";
    return "ignore";
  }
  if (input.button !== 0 && input.button !== 1) return "ignore";
  if (input.drawing && input.button === 0 && input.activePointers <= 1) return "draw";
  if (input.activePointers >= 2) return "pinch";
  if (input.button === 1 || (input.shiftKey && input.button === 0)) return "pan";
  if (mouse) return "mouse-primary";
  return "touch-primary";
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
  if (a.type === "wall" && b.type === "wall") {
    return a.wallId === b.wallId;
  }
  return false;
}

export function isItemSelected(item: FloorPlanItem, selected: FloorPlanItem[]): boolean {
  return selected.some((entry) => sameFloorPlanItem(entry, item));
}

export function mergeFloorPlanSelection(
  current: FloorPlanItem[],
  hits: FloorPlanItem[],
  additive: boolean,
): FloorPlanItem[] {
  if (!additive) return hits;
  const merged = [...current];
  for (const hit of hits) {
    if (!merged.some((item) => sameFloorPlanItem(item, hit))) merged.push(hit);
  }
  return merged;
}

/** Even-odd hit test, matching the lasso fill. */
export function pointInPolygon(x: number, y: number, polygon: LassoPoint[]): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i];
    const b = polygon[j];
    const crosses = a.y > y !== b.y > y;
    if (!crosses) continue;
    const xAtY = ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x;
    if (x < xAtY) inside = !inside;
  }
  return inside;
}

function orient(a: LassoPoint, b: LassoPoint, c: LassoPoint): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function onSegment(a: LassoPoint, b: LassoPoint, c: LassoPoint): boolean {
  const slop = 1e-9;
  return (
    Math.min(a.x, b.x) - slop <= c.x &&
    c.x <= Math.max(a.x, b.x) + slop &&
    Math.min(a.y, b.y) - slop <= c.y &&
    c.y <= Math.max(a.y, b.y) + slop
  );
}

function segmentsIntersect(a: LassoPoint, b: LassoPoint, c: LassoPoint, d: LassoPoint): boolean {
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  if (o1 === 0 && onSegment(a, b, c)) return true;
  if (o2 === 0 && onSegment(a, b, d)) return true;
  if (o3 === 0 && onSegment(c, d, a)) return true;
  if (o4 === 0 && onSegment(c, d, b)) return true;
  return o1 > 0 !== o2 > 0 && o3 > 0 !== o4 > 0;
}

interface Bounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  cX: number;
  cY: number;
}

function rotatedAabb(
  cx: number,
  cy: number,
  w: number,
  d: number,
  rotationDeg: number,
): Bounds {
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
  return { minX, maxX, minY, maxY, cX: cx, cY: cy };
}

function boundsHitPolygon(box: Bounds, polygon: LassoPoint[]): boolean {
  const corners: LassoPoint[] = [
    { x: box.minX, y: box.minY },
    { x: box.maxX, y: box.minY },
    { x: box.maxX, y: box.maxY },
    { x: box.minX, y: box.maxY },
  ];
  if (pointInPolygon(box.cX, box.cY, polygon)) return true;
  if (corners.some((corner) => pointInPolygon(corner.x, corner.y, polygon))) return true;
  if (
    polygon.some(
      (point) =>
        point.x >= box.minX && point.x <= box.maxX && point.y >= box.minY && point.y <= box.maxY,
    )
  ) {
    return true;
  }
  const edges: Array<[LassoPoint, LassoPoint]> = [
    [corners[0], corners[1]],
    [corners[1], corners[2]],
    [corners[2], corners[3]],
    [corners[3], corners[0]],
  ];
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    for (const [c, d] of edges) {
      if (segmentsIntersect(a, b, c, d)) return true;
    }
  }
  return false;
}

function chainHitsPolygon(points: PlanPoint[], polygon: LassoPoint[]): boolean {
  const chain = points.map((point) => ({ x: point.xFt, y: point.yFt }));
  if (chain.some((point) => pointInPolygon(point.x, point.y, polygon))) return true;
  for (let i = 1; i < chain.length; i++) {
    const a = chain[i - 1];
    const b = chain[i];
    if (pointInPolygon((a.x + b.x) / 2, (a.y + b.y) / 2, polygon)) return true;
    for (let j = 0; j < polygon.length; j++) {
      const c = polygon[j];
      const d = polygon[(j + 1) % polygon.length];
      if (segmentsIntersect(a, b, c, d)) return true;
    }
  }
  return false;
}

function itemBounds(
  groups: ConfigGroup[],
  safety: SafetyElement[],
  features: BuildingFeature[],
): Array<{ item: FloorPlanItem; box: Bounds }> {
  const items: Array<{ item: FloorPlanItem; box: Bounds }> = [];
  groups.forEach((group, groupIndex) => {
    if (group.visibleInFloorPlan === false) return;
    const { lengthFt, depthFt } = rowFootprint(group);
    group.rowLayouts.forEach((row, rowIndex) => {
      const cX = row.xFt + lengthFt / 2;
      const cY = row.yFt + depthFt / 2;
      items.push({
        item: { type: "rack", groupIndex, rowIndex },
        box: rotatedAabb(cX, cY, lengthFt, depthFt, row.rotation || 0),
      });
    });
  });
  safety.forEach((el, safetyIndex) => {
    const item: FloorPlanItem = { type: "safety", safetyIndex };
    if (el.type === "bollard") {
      items.push({ item, box: rotatedAabb(el.xFt, el.yFt, 1.5, 1.5, 0) });
      return;
    }
    const box = guardRailBounds(el);
    if (!box) return;
    items.push({ item, box });
  });
  for (const feature of features) {
    const metrics = featureMetrics(feature);
    items.push({
      item: { type: "feature", featureId: feature.id },
      box: rotatedAabb(
        feature.xFt,
        feature.yFt,
        metrics.widthFt,
        metrics.depthFt,
        feature.rotation || 0,
      ),
    });
  }
  return items;
}

/** Objects whose footprint meets the lasso: racks, rails, bollards, features, and walls. */
export function itemsInLasso(
  polygonFt: PlanPoint[],
  groups: ConfigGroup[],
  safety: SafetyElement[],
  features: BuildingFeature[] = [],
  walls: InteriorWall[] = [],
): FloorPlanItem[] {
  if (polygonFt.length < 3) return [];
  const polygon = polygonFt.map((point) => ({ x: point.xFt, y: point.yFt }));
  const hits = itemBounds(groups, safety, features)
    .filter((entry) => boundsHitPolygon(entry.box, polygon))
    .map((entry) => entry.item);
  for (const wall of walls) {
    if (wall.points.length < 2) continue;
    if (chainHitsPolygon(wall.points, polygon)) {
      hits.push({ type: "wall", wallId: wall.id });
    }
  }
  return hits;
}
