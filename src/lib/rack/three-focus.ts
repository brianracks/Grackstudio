import { rowFootprint } from "./geometry.ts";
import type { ConfigGroup, FloorPlanItem } from "./types.ts";

/**
 * 3D selection focus: which rack rows the current selection highlights, the
 * world-space bounds of those rows (inches, matching the 3D scene where
 * plan xFt -> x and plan yFt -> z), and a camera framing for those bounds.
 * Picking a rack group selects its rows (see groupRackSelection), so cycling
 * groups in the 3D view highlights and frames each group in turn; a single
 * row picked on the floor plan frames just that row.
 */

export function rackRowKey(groupIndex: number, rowIndex: number): string {
  return `${groupIndex}:${rowIndex}`;
}

/** Keys ("groupIndex:rowIndex") of the rack rows in the selection. */
export function selectedRackRowKeys(selected: FloorPlanItem[]): Set<string> {
  const keys = new Set<string>();
  for (const item of selected) {
    if (item.type === "rack") keys.add(rackRowKey(item.groupIndex, item.rowIndex));
  }
  return keys;
}

export interface SelectionBounds {
  /** Center in scene inches: x east, y up, z south. */
  center: [number, number, number];
  /** Bounding-sphere radius in inches. */
  radiusIn: number;
  /** Tallest selected upright, inches. */
  heightIn: number;
  rowCount: number;
}

/**
 * Bounds of the selected rack rows, or null when the selection holds no
 * visible rack rows. Row footprints are rotated in the plan plane and
 * unioned as an axis-aligned box — plenty for camera framing.
 */
export function selectionBoundsIn(
  groups: ConfigGroup[],
  selected: FloorPlanItem[],
): SelectionBounds | null {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let heightIn = 0;
  let rowCount = 0;
  for (const item of selected) {
    if (item.type !== "rack") continue;
    const group = groups[item.groupIndex];
    const row = group?.rowLayouts[item.rowIndex];
    if (!group || !row || group.visibleInFloorPlan === false) continue;
    const { lengthFt, depthFt } = rowFootprint(group, item.rowIndex);
    const cx = row.xFt + lengthFt / 2;
    const cy = row.yFt + depthFt / 2;
    const rad = ((row.rotation || 0) * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    for (const [lx, ly] of [
      [-lengthFt / 2, -depthFt / 2],
      [lengthFt / 2, -depthFt / 2],
      [lengthFt / 2, depthFt / 2],
      [-lengthFt / 2, depthFt / 2],
    ] as const) {
      const x = cx + lx * cos - ly * sin;
      const y = cy + lx * sin + ly * cos;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    heightIn = Math.max(heightIn, group.uprightHeight || 0);
    rowCount += 1;
  }
  if (rowCount === 0) return null;
  const widthIn = Math.max(24, (maxX - minX) * 12);
  const depthIn = Math.max(24, (maxY - minY) * 12);
  const tallIn = Math.max(48, heightIn);
  return {
    center: [((minX + maxX) / 2) * 12, Math.min(tallIn / 2, 132), ((minY + maxY) / 2) * 12],
    radiusIn: 0.5 * Math.hypot(widthIn, depthIn, tallIn),
    heightIn: tallIn,
    rowCount,
  };
}

/**
 * Camera framing for selection bounds: south of the rows and elevated like
 * the whole-building studio camera, stepped back until the bounding sphere
 * fits the narrower of the vertical/horizontal fields of view.
 */
export function focusCameraForBounds(
  bounds: SelectionBounds,
  aspect: number,
  fovDeg = 40,
): { position: [number, number, number]; target: [number, number, number] } {
  const safeAspect = Math.max(0.35, Number.isFinite(aspect) && aspect > 0 ? aspect : 1.6);
  const vFov = (fovDeg * Math.PI) / 180;
  const hFov = 2 * Math.atan(Math.tan(vFov / 2) * safeAspect);
  const fitFov = Math.min(vFov, hFov);
  const distance = Math.max(240, (bounds.radiusIn / Math.sin(fitFov / 2)) * 1.04);
  const elevation = (32 * Math.PI) / 180;
  const horizontal = distance * Math.cos(elevation);
  const [cx, cy, cz] = bounds.center;
  return {
    position: [cx, cy + distance * Math.sin(elevation), cz + horizontal],
    target: [cx, cy, cz],
  };
}
