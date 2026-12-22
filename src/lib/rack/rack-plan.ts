import { getRowMultiplicity, rowFootprint } from "./geometry.ts";
import { rowBayLengths } from "./bay-config.ts";
import { alongAxisAngle } from "./plan-draw.ts";
import type { ConfigGroup, PlanPoint, RowLayout } from "./types.ts";

const SIDE = ["A", "B", "C", "D"];

export interface RackBayPlan {
  corners: [PlanPoint, PlanPoint, PlanPoint, PlanPoint];
  center: PlanPoint;
  label: string;
  /** Readable angle of the bay length, in radians, y down. */
  labelAngleRad: number;
  widthFt: number;
  depthFt: number;
}

export interface RackRunPlan {
  lengthFt: number;
  depthFt: number;
  bays: RackBayPlan[];
  /** Upright ties across the flue between back-to-back frames. */
  flueTies: Array<[PlanPoint, PlanPoint]>;
}

/**
 * Local feet, origin at the row's unrotated top-left, mapped the same way the
 * floor-plan canvas rotates a run around its center.
 */
export function rowLocalToWorld(
  row: Pick<RowLayout, "xFt" | "yFt" | "rotation">,
  lengthFt: number,
  depthFt: number,
  localXFt: number,
  localYFt: number,
): PlanPoint {
  const rad = ((row.rotation || 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = localXFt - lengthFt / 2;
  const dy = localYFt - depthFt / 2;
  const cx = row.xFt + lengthFt / 2;
  const cy = row.yFt + depthFt / 2;
  return {
    xFt: cx + dx * cos - dy * sin,
    yFt: cy + dx * sin + dy * cos,
  };
}

/**
 * Spin two or more rows around one shared center, the centroid of their
 * centers, and turn each row by the same angle. One row still spins on its
 * own center (returns null). Distances between rows stay put, so aisle
 * widths survive a north-south / east-west turn.
 */
export function rotateRowsTogether(
  groups: ConfigGroup[],
  racks: Array<{ groupIndex: number; rowIndex: number }>,
  angleDeg: number,
): ConfigGroup[] | null {
  const seen = new Set<string>();
  const hits: Array<{
    groupIndex: number;
    rowIndex: number;
    lengthFt: number;
    depthFt: number;
    cx: number;
    cy: number;
  }> = [];
  for (const rack of racks) {
    const key = `${rack.groupIndex}:${rack.rowIndex}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const group = groups[rack.groupIndex];
    const row = group?.rowLayouts[rack.rowIndex];
    if (!group || !row) continue;
    const { lengthFt, depthFt } = rowFootprint(group, rack.rowIndex);
    hits.push({
      groupIndex: rack.groupIndex,
      rowIndex: rack.rowIndex,
      lengthFt,
      depthFt,
      cx: row.xFt + lengthFt / 2,
      cy: row.yFt + depthFt / 2,
    });
  }
  if (hits.length < 2 || !Number.isFinite(angleDeg) || angleDeg % 360 === 0) return null;
  const pivotX = hits.reduce((sum, hit) => sum + hit.cx, 0) / hits.length;
  const pivotY = hits.reduce((sum, hit) => sum + hit.cy, 0) / hits.length;
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const moved = new Map(
    hits.map((hit) => {
      const dx = hit.cx - pivotX;
      const dy = hit.cy - pivotY;
      return [
        `${hit.groupIndex}:${hit.rowIndex}`,
        {
          xFt: pivotX + dx * cos - dy * sin - hit.lengthFt / 2,
          yFt: pivotY + dx * sin + dy * cos - hit.depthFt / 2,
        },
      ] as const;
    }),
  );
  let any = false;
  const next = groups.map((group, groupIndex) => {
    let changed = false;
    const rowLayouts = group.rowLayouts.map((row, rowIndex) => {
      const shift = moved.get(`${groupIndex}:${rowIndex}`);
      if (!shift) return row;
      changed = true;
      any = true;
      return {
        ...row,
        xFt: shift.xFt,
        yFt: shift.yFt,
        rotation: (((row.rotation || 0) + angleDeg) % 360 + 360) % 360,
      };
    });
    return changed ? { ...group, rowLayouts } : group;
  });
  return any ? next : null;
}

function quad(
  row: RowLayout,
  lengthFt: number,
  depthFt: number,
  x: number,
  y: number,
  w: number,
  h: number,
): [PlanPoint, PlanPoint, PlanPoint, PlanPoint] {
  return [
    rowLocalToWorld(row, lengthFt, depthFt, x, y),
    rowLocalToWorld(row, lengthFt, depthFt, x + w, y),
    rowLocalToWorld(row, lengthFt, depthFt, x + w, y + h),
    rowLocalToWorld(row, lengthFt, depthFt, x, y + h),
  ];
}

/** One connected run: every bay footprint, label, and flue tie for this row. */
export function rackRunPlan(group: ConfigGroup, row: RowLayout): RackRunPlan {
  const mult = getRowMultiplicity(group);
  const rowIndex = Math.max(0, group.rowLayouts.indexOf(row));
  const { lengthFt, depthFt } = rowFootprint(group, rowIndex);
  const bayWidthsFt = rowBayLengths(group, rowIndex).map((len) => len / 12);
  const bays = bayWidthsFt.length;
  const bayStartsFt = [0];
  for (const w of bayWidthsFt) bayStartsFt.push(bayStartsFt[bayStartsFt.length - 1] + w);
  const frameDepthFt = Math.max(group.uprightDepth, 0) / 12;
  const flueFt = (group.rowSpacerLength || 12) / 12;
  const labelAngleRad = alongAxisAngle(row.rotation || 0);
  const bayPlans: RackBayPlan[] = [];
  for (let s = 0; s < mult; s++) {
    const prefix = mult > 1 ? `${row.id}${SIDE[s] ?? ""}` : row.id;
    const y0 = s * (frameDepthFt + flueFt);
    for (let b = 0; b < bays; b++) {
      const x0 = bayStartsFt[b];
      const bayWidthFt = bayWidthsFt[b];
      bayPlans.push({
        corners: quad(row, lengthFt, depthFt, x0, y0, bayWidthFt, frameDepthFt),
        center: rowLocalToWorld(row, lengthFt, depthFt, x0 + bayWidthFt / 2, y0 + frameDepthFt / 2),
        label: `${group.id}-${prefix}-B${b + 1}`,
        labelAngleRad,
        widthFt: bayWidthFt,
        depthFt: frameDepthFt,
      });
    }
  }
  const flueTies: Array<[PlanPoint, PlanPoint]> = [];
  for (let s = 0; s < mult - 1; s++) {
    const gapTop = s * (frameDepthFt + flueFt) + frameDepthFt;
    for (let b = 0; b <= bays; b++) {
      const x = bayStartsFt[b];
      flueTies.push([
        rowLocalToWorld(row, lengthFt, depthFt, x, gapTop),
        rowLocalToWorld(row, lengthFt, depthFt, x, gapTop + flueFt),
      ]);
    }
  }
  return { lengthFt, depthFt, bays: bayPlans, flueTies };
}

/**
 * End-of-aisle guards. The canvas draws them a fixed few pixels wide, so the
 * PDF passes the same page-units-per-foot and gets the same bars.
 */
export function rackEndBars(
  group: ConfigGroup,
  row: RowLayout,
  pxPerFt: number,
): Array<[PlanPoint, PlanPoint, PlanPoint, PlanPoint]> {
  if (!group.hasEndProtectors || !(pxPerFt > 0)) return [];
  const { lengthFt, depthFt } = rowFootprint(group, Math.max(0, group.rowLayouts.indexOf(row)));
  const px = (n: number) => n / pxPerFt;
  const bars: Array<[number, number, number, number]> = [
    [px(-6), px(-2), px(4), depthFt + px(4)],
    [lengthFt + px(2), px(-2), px(4), depthFt + px(4)],
  ];
  return bars.map(([x, y, w, h]) => quad(row, lengthFt, depthFt, x, y, w, h));
}
