import { featureMetrics } from "./building-features.ts";
import { rowFootprint } from "./geometry.ts";
import { guardRailBounds } from "./guard-rail.ts";
import type {
  BuildingFeature,
  ChainLinkFence,
  ConfigGroup,
  FloorPlanItem,
  InteriorWall,
  PlanPoint,
  SafetyElement,
} from "./types.ts";

export type FloorPlanPointerAction =
  | "ignore"
  | "draw"
  | "pinch"
  | "pan"
  | "box"
  | "mouse-primary"
  | "touch-primary";

/**
 * Desktop mouse uses left-drag to pan and right-drag to box-select.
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
    if (mouse && !input.drawing) return "box";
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
    return a.wallId === b.wallId && a.segment === b.segment;
  }
  if (a.type === "fence" && b.type === "fence") {
    return a.fenceId === b.fenceId && a.segment === b.segment;
  }
  if (a.type === "gate" && b.type === "gate") {
    return a.fenceId === b.fenceId && a.gateId === b.gateId;
  }
  if (a.type === "outline" && b.type === "outline") {
    return a.segment === b.segment;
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

export interface SelectionRect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

interface Bounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

function rotatedAabb(cx: number, cy: number, w: number, d: number, rotationDeg: number): Bounds {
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

function boundsOverlap(box: Bounds, rect: SelectionRect): boolean {
  return box.minX < rect.maxX && box.maxX > rect.minX && box.minY < rect.maxY && box.maxY > rect.minY;
}

function pointInRect(x: number, y: number, rect: SelectionRect): boolean {
  return x >= rect.minX && x <= rect.maxX && y >= rect.minY && y <= rect.maxY;
}

function orient(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

function onSegment(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
): boolean {
  const slop = 1e-9;
  return (
    Math.min(ax, bx) - slop <= cx &&
    cx <= Math.max(ax, bx) + slop &&
    Math.min(ay, by) - slop <= cy &&
    cy <= Math.max(ay, by) + slop
  );
}

function segmentsIntersect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): boolean {
  const o1 = orient(ax, ay, bx, by, cx, cy);
  const o2 = orient(ax, ay, bx, by, dx, dy);
  const o3 = orient(cx, cy, dx, dy, ax, ay);
  const o4 = orient(cx, cy, dx, dy, bx, by);
  if (o1 === 0 && onSegment(ax, ay, bx, by, cx, cy)) return true;
  if (o2 === 0 && onSegment(ax, ay, bx, by, dx, dy)) return true;
  if (o3 === 0 && onSegment(cx, cy, dx, dy, ax, ay)) return true;
  if (o4 === 0 && onSegment(cx, cy, dx, dy, bx, by)) return true;
  return o1 > 0 !== o2 > 0 && o3 > 0 !== o4 > 0;
}

function segmentHitsRect(a: PlanPoint, b: PlanPoint, rect: SelectionRect): boolean {
  if (pointInRect(a.xFt, a.yFt, rect) || pointInRect(b.xFt, b.yFt, rect)) return true;
  const edges: Array<[PlanPoint, PlanPoint]> = [
    [
      { xFt: rect.minX, yFt: rect.minY },
      { xFt: rect.maxX, yFt: rect.minY },
    ],
    [
      { xFt: rect.maxX, yFt: rect.minY },
      { xFt: rect.maxX, yFt: rect.maxY },
    ],
    [
      { xFt: rect.maxX, yFt: rect.maxY },
      { xFt: rect.minX, yFt: rect.maxY },
    ],
    [
      { xFt: rect.minX, yFt: rect.maxY },
      { xFt: rect.minX, yFt: rect.minY },
    ],
  ];
  return edges.some(([c, d]) =>
    segmentsIntersect(a.xFt, a.yFt, b.xFt, b.yFt, c.xFt, c.yFt, d.xFt, d.yFt),
  );
}

function itemBounds(
  groups: ConfigGroup[],
  safety: SafetyElement[],
  features: BuildingFeature[],
): Array<{ item: FloorPlanItem; box: Bounds }> {
  const items: Array<{ item: FloorPlanItem; box: Bounds }> = [];
  groups.forEach((group, groupIndex) => {
    if (group.visibleInFloorPlan === false) return;
    group.rowLayouts.forEach((row, rowIndex) => {
      const { lengthFt, depthFt } = rowFootprint(group, rowIndex);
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
      box: rotatedAabb(feature.xFt, feature.yFt, metrics.widthFt, metrics.depthFt, feature.rotation || 0),
    });
  }
  return items;
}

/** Racks, rails, bollards, features, and walls whose footprint meets the rectangle. */
export function itemsInBox(
  rect: SelectionRect,
  groups: ConfigGroup[],
  safety: SafetyElement[],
  features: BuildingFeature[] = [],
  walls: InteriorWall[] = [],
  fences: ChainLinkFence[] = [],
): FloorPlanItem[] {
  if (!(rect.maxX > rect.minX) || !(rect.maxY > rect.minY)) return [];
  const hits = itemBounds(groups, safety, features)
    .filter((entry) => boundsOverlap(entry.box, rect))
    .map((entry) => entry.item);
  for (const wall of walls) {
    for (let index = 1; index < wall.points.length; index++) {
      if (segmentHitsRect(wall.points[index - 1], wall.points[index], rect)) {
        hits.push({ type: "wall", wallId: wall.id, segment: index - 1 });
      }
    }
  }
  for (const fence of fences) {
    for (let index = 1; index < fence.points.length; index++) {
      if (segmentHitsRect(fence.points[index - 1], fence.points[index], rect)) {
        hits.push({ type: "fence", fenceId: fence.id, segment: index - 1 });
      }
    }
  }
  return hits;
}

/**
 * Every floor-plan row belonging to a group, as a selection. Picking a group
 * (header menu, config specs) selects its racks on the plan so the group being
 * edited is the group highlighted. A group hidden from the plan selects
 * nothing: invisible rows must not sit in the selection where Delete or
 * Rotate could act on them unseen.
 */
export function groupRackSelection(groups: ConfigGroup[], groupId: string): FloorPlanItem[] {
  const groupIndex = groups.findIndex((g) => g.id === groupId);
  if (groupIndex < 0) return [];
  const group = groups[groupIndex];
  if (group.visibleInFloorPlan === false) return [];
  return group.rowLayouts.map((_, rowIndex) => ({
    type: "rack" as const,
    groupIndex,
    rowIndex,
  }));
}

export interface SingleRackRowSelection {
  /** Group the clicked row belongs to; becomes the active group so the
   * group selector and configuration specs show that row's group. */
  activeGroupId: string;
  /** Exactly the one clicked row. */
  selectedItems: FloorPlanItem[];
  /** Row the elevation view should show for the active group. */
  elevationRowIndex: number;
}

/**
 * Selection state for clicking one rack row (3D studio): that row alone is
 * highlighted, and its group becomes active so the configuration specs
 * follow the click. Unlike picking a group, this does not select the
 * group's other rows. Null for an unknown row or a floor-plan-hidden
 * group, matching groupRackSelection.
 */
export function singleRackRowSelection(
  groups: ConfigGroup[],
  groupIndex: number,
  rowIndex: number,
): SingleRackRowSelection | null {
  const group = groups[groupIndex];
  if (!group || !group.rowLayouts[rowIndex]) return null;
  if (group.visibleInFloorPlan === false) return null;
  return {
    activeGroupId: group.id,
    selectedItems: [{ type: "rack", groupIndex, rowIndex }],
    elevationRowIndex: rowIndex,
  };
}

/**
 * The group whose every row — and nothing else — is selected, or null. Lets
 * the plan label a group selection by group ("G1 · all 7 rows") instead of a
 * bare row count, so scoped actions like Delete read clearly.
 */
export function wholeGroupSelection(
  groups: ConfigGroup[],
  selected: FloorPlanItem[],
): ConfigGroup | null {
  if (selected.length === 0) return null;
  const first = selected[0];
  if (first.type !== "rack") return null;
  const group = groups[first.groupIndex];
  if (!group || group.rowLayouts.length !== selected.length) return null;
  const rows = new Set<number>();
  for (const item of selected) {
    if (item.type !== "rack" || item.groupIndex !== first.groupIndex) return null;
    rows.add(item.rowIndex);
  }
  return rows.size === group.rowLayouts.length ? group : null;
}
