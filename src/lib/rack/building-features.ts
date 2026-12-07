import type {
  BuildingFeature,
  BuildingFeatureKind,
  ConfigGroup,
  Facility,
  ManDoorSize,
  PlanPoint,
} from "./types.ts";

/**
 * Building features are drawn and measured on the plan and in the 3D studio.
 * They are never bill-of-materials lines and never affect the quote.
 */
export const BUILDING_FEATURES_QUOTED = false;

export const MAN_DOOR_OPTIONS: Array<{ id: ManDoorSize; label: string; widthFt: number }> = [
  { id: "3-0-single", label: `3'-0" single`, widthFt: 3 },
  // A 3'-0" double is a pair of 3 ft leaves. A 6'-0" double is that same 6 ft opening.
  { id: "3-0-double", label: `3'-0" double`, widthFt: 6 },
  { id: "6-0-double", label: `6'-0" double`, widthFt: 6 },
  { id: "3-6-single", label: `3'-6" single`, widthFt: 3.5 },
];

const MAN_DOOR_IDS = new Set<string>(MAN_DOOR_OPTIONS.map((option) => option.id));

export const FEATURE_TITLES: Record<BuildingFeatureKind, string> = {
  dock_door: "Dock door",
  man_door: "Man door",
  column: "Building column",
  elec_panel: "Electrical panel",
  fire_riser: "Fire riser",
};

const LABEL_BASE: Record<BuildingFeatureKind, string> = {
  dock_door: "DOOR",
  man_door: "EXIT",
  column: "COL",
  elec_panel: "PANEL",
  fire_riser: "RISER",
};

/** Doors and panels jump onto a nearby wall. Columns and risers stay where they are dropped. */
export const WALL_SNAP_FT = 4;

export interface FeatureMetrics {
  widthFt: number;
  depthFt: number;
  clearance: { widthFt: number; depthFt: number; mode: "front" | "around" } | null;
}

export interface RackRun {
  xFt: number;
  yFt: number;
  lengthFt: number;
  depthFt: number;
  rotation: number;
}

function clamp(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

export function manDoorWidth(size: ManDoorSize | undefined): number {
  return MAN_DOOR_OPTIONS.find((option) => option.id === size)?.widthFt ?? 3;
}

export function featureMetrics(
  feature: Pick<BuildingFeature, "kind" | "size" | "manDoor">,
): FeatureMetrics {
  switch (feature.kind) {
    case "dock_door": {
      const widthFt = clamp(feature.size, 3, 40, 9);
      return {
        widthFt,
        depthFt: 0.5,
        clearance: { widthFt, depthFt: 10, mode: "front" },
      };
    }
    case "man_door": {
      const widthFt = manDoorWidth(feature.manDoor);
      return {
        widthFt,
        depthFt: 0.33,
        clearance: { widthFt, depthFt: widthFt, mode: "front" },
      };
    }
    case "column": {
      const sideFt = clamp(feature.size, 4, 48, 12) / 12;
      return { widthFt: sideFt, depthFt: sideFt, clearance: null };
    }
    case "elec_panel": {
      const widthFt = clamp(feature.size, 1, 12, 2.5);
      return {
        widthFt,
        depthFt: 0.5,
        clearance: { widthFt: Math.max(widthFt, 3), depthFt: 3, mode: "front" },
      };
    }
    case "fire_riser":
      return {
        widthFt: 1.5,
        depthFt: 1.5,
        clearance: { widthFt: 6, depthFt: 6, mode: "around" },
      };
  }
}

export function clearanceCallout(feature: BuildingFeature): string | null {
  const metrics = featureMetrics(feature);
  if (!metrics.clearance) return null;
  if (feature.kind === "dock_door") return "10' approach";
  if (feature.kind === "man_door") {
    const width = metrics.clearance.depthFt;
    return `${Number.isInteger(width) ? width : width.toFixed(1)}' swing`;
  }
  if (feature.kind === "elec_panel") return `36" clear`;
  if (feature.kind === "fire_riser") return `3' clear`;
  return null;
}

export function nextFeatureLabel(
  features: BuildingFeature[],
  kind: BuildingFeatureKind,
): string {
  const base = LABEL_BASE[kind];
  const used = new Set(
    features.filter((feature) => feature.kind === kind).map((feature) => feature.label.trim().toUpperCase()),
  );
  if (kind === "dock_door") {
    let n = 1;
    while (used.has(`DOOR ${n}`)) n += 1;
    return `DOOR ${n}`;
  }
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base} ${n}`)) n += 1;
  return `${base} ${n}`;
}

function normalizeSize(kind: BuildingFeatureKind, size: number): number {
  if (kind === "dock_door") return clamp(size, 3, 40, 9);
  if (kind === "column") return clamp(size, 4, 48, 12);
  if (kind === "elec_panel") return clamp(size, 1, 12, 2.5);
  return 0;
}

function normalizeManDoor(value: unknown): ManDoorSize {
  return typeof value === "string" && MAN_DOOR_IDS.has(value) ? (value as ManDoorSize) : "3-0-single";
}

export function sanitizeBuildingFeatures(input: unknown): BuildingFeature[] {
  if (!Array.isArray(input)) return [];
  const features: BuildingFeature[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const kind = item.kind;
    if (
      kind !== "dock_door" &&
      kind !== "man_door" &&
      kind !== "column" &&
      kind !== "elec_panel" &&
      kind !== "fire_riser"
    ) {
      continue;
    }
    const xFt = Number(item.xFt);
    const yFt = Number(item.yFt);
    if (!Number.isFinite(xFt) || !Number.isFinite(yFt)) continue;
    const rotation = Number(item.rotation);
    const label =
      typeof item.label === "string" && item.label.trim()
        ? item.label.trim().slice(0, 40)
        : LABEL_BASE[kind];
    const id =
      typeof item.id === "string" && item.id.trim()
        ? item.id.trim().slice(0, 80)
        : `BF_${features.length}_${kind}`;
    features.push({
      id,
      kind,
      xFt,
      yFt,
      rotation: Number.isFinite(rotation) ? ((rotation % 360) + 360) % 360 : 0,
      label,
      size: normalizeSize(kind, Number(item.size)),
      ...(kind === "man_door" ? { manDoor: normalizeManDoor(item.manDoor) } : {}),
    });
  }
  return features;
}

export function orientedRect(
  cx: number,
  cy: number,
  widthFt: number,
  depthFt: number,
  rotationDeg: number,
): PlanPoint[] {
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const hw = widthFt / 2;
  const hd = depthFt / 2;
  const locals: Array<[number, number]> = [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
  ];
  return locals.map(([lx, ly]) => ({
    xFt: cx + lx * cos - ly * sin,
    yFt: cy + lx * sin + ly * cos,
  }));
}

function localOffset(rotationDeg: number, lx: number, ly: number): { x: number; y: number } {
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return { x: lx * cos - ly * sin, y: lx * sin + ly * cos };
}

export function featureBodyCorners(feature: BuildingFeature): PlanPoint[] {
  const metrics = featureMetrics(feature);
  return orientedRect(feature.xFt, feature.yFt, metrics.widthFt, metrics.depthFt, feature.rotation);
}

export function featureClearanceCorners(feature: BuildingFeature): PlanPoint[] | null {
  const metrics = featureMetrics(feature);
  if (!metrics.clearance) return null;
  if (metrics.clearance.mode === "around") {
    return orientedRect(
      feature.xFt,
      feature.yFt,
      metrics.clearance.widthFt,
      metrics.clearance.depthFt,
      feature.rotation,
    );
  }
  const along = localOffset(feature.rotation, 0, metrics.depthFt / 2 + metrics.clearance.depthFt / 2);
  return orientedRect(
    feature.xFt + along.x,
    feature.yFt + along.y,
    metrics.clearance.widthFt,
    metrics.clearance.depthFt,
    feature.rotation,
  );
}

export function featureContains(
  feature: BuildingFeature,
  xFt: number,
  yFt: number,
  padFt = 1.25,
): boolean {
  const metrics = featureMetrics(feature);
  const rad = (-feature.rotation * Math.PI) / 180;
  const dx = xFt - feature.xFt;
  const dy = yFt - feature.yFt;
  const localX = dx * Math.cos(rad) - dy * Math.sin(rad);
  const localY = dx * Math.sin(rad) + dy * Math.cos(rad);
  return (
    Math.abs(localX) <= metrics.widthFt / 2 + padFt &&
    Math.abs(localY) <= metrics.depthFt / 2 + padFt
  );
}

function polygonSeparated(a: PlanPoint[], b: PlanPoint[]): boolean {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i];
      const q = poly[(i + 1) % poly.length];
      const axisX = -(q.yFt - p.yFt);
      const axisY = q.xFt - p.xFt;
      const len = Math.hypot(axisX, axisY) || 1;
      const nx = axisX / len;
      const ny = axisY / len;
      let aMin = Infinity;
      let aMax = -Infinity;
      let bMin = Infinity;
      let bMax = -Infinity;
      for (const point of a) {
        const t = point.xFt * nx + point.yFt * ny;
        aMin = Math.min(aMin, t);
        aMax = Math.max(aMax, t);
      }
      for (const point of b) {
        const t = point.xFt * nx + point.yFt * ny;
        bMin = Math.min(bMin, t);
        bMax = Math.max(bMax, t);
      }
      if (aMax < bMin - 1e-6 || bMax < aMin - 1e-6) return true;
    }
  }
  return false;
}

export function rackOrientedRect(run: RackRun): PlanPoint[] {
  return orientedRect(
    run.xFt + run.lengthFt / 2,
    run.yFt + run.depthFt / 2,
    run.lengthFt,
    run.depthFt,
    run.rotation || 0,
  );
}

/** Same footprint math as rowFootprint, kept local so plan tests do not pull the pricing graph. */
export function rackRuns(
  groups: Array<
    Pick<
      ConfigGroup,
      | "visibleInFloorPlan"
      | "baysPerRow"
      | "beamLength"
      | "uprightDepth"
      | "rowSpacerLength"
      | "rowMultiplicity"
      | "isDoubleRow"
    > & {
      rowLayouts: Array<{ xFt: number; yFt: number; rotation: number }>;
    }
  >,
): RackRun[] {
  const runs: RackRun[] = [];
  for (const group of groups) {
    if (group.visibleInFloorPlan === false) continue;
    const mult = group.rowMultiplicity
      ? Math.max(1, Math.min(4, group.rowMultiplicity))
      : group.isDoubleRow
        ? 2
        : 1;
    const lengthFt = (group.baysPerRow * group.beamLength) / 12;
    const depthFt =
      mult * (group.uprightDepth / 12) + (mult - 1) * ((group.rowSpacerLength || 12) / 12);
    for (const row of group.rowLayouts) {
      runs.push({
        xFt: row.xFt,
        yFt: row.yFt,
        lengthFt,
        depthFt,
        rotation: row.rotation || 0,
      });
    }
  }
  return runs;
}

export function featureClearanceOverlaps(feature: BuildingFeature, runs: RackRun[]): boolean {
  const zone = featureClearanceCorners(feature);
  if (!zone) return false;
  return runs.some((run) => !polygonSeparated(zone, rackOrientedRect(run)));
}

function buildingLoop(facility: Pick<Facility, "widthFt" | "lengthFt" | "outline">): PlanPoint[] {
  if (facility.outline && facility.outline.length >= 3) return facility.outline;
  return [
    { xFt: 0, yFt: 0 },
    { xFt: facility.widthFt, yFt: 0 },
    { xFt: facility.widthFt, yFt: facility.lengthFt },
    { xFt: 0, yFt: facility.lengthFt },
  ];
}

function centroid(points: PlanPoint[]): PlanPoint {
  let xFt = 0;
  let yFt = 0;
  for (const point of points) {
    xFt += point.xFt;
    yFt += point.yFt;
  }
  const n = points.length || 1;
  return { xFt: xFt / n, yFt: yFt / n };
}

function closestOnSegment(
  point: PlanPoint,
  a: PlanPoint,
  b: PlanPoint,
): { xFt: number; yFt: number; dist: number } {
  const abx = b.xFt - a.xFt;
  const aby = b.yFt - a.yFt;
  const len2 = abx * abx + aby * aby;
  let t = 0;
  if (len2 > 1e-9) {
    t = ((point.xFt - a.xFt) * abx + (point.yFt - a.yFt) * aby) / len2;
    t = Math.max(0, Math.min(1, t));
  }
  const xFt = a.xFt + t * abx;
  const yFt = a.yFt + t * aby;
  return { xFt, yFt, dist: Math.hypot(point.xFt - xFt, point.yFt - yFt) };
}

function inwardUnit(a: PlanPoint, b: PlanPoint, center: PlanPoint): { x: number; y: number } {
  const dx = b.xFt - a.xFt;
  const dy = b.yFt - a.yFt;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const midX = (a.xFt + b.xFt) / 2;
  const midY = (a.yFt + b.yFt) / 2;
  const dot = nx * (center.xFt - midX) + ny * (center.yFt - midY);
  return dot >= 0 ? { x: nx, y: ny } : { x: -nx, y: -ny };
}

function rotationForInward(normal: { x: number; y: number }): number {
  const deg = (Math.atan2(-normal.x, normal.y) * 180) / Math.PI;
  return (deg + 360) % 360;
}

function wantsWall(kind: BuildingFeatureKind): boolean {
  return kind === "dock_door" || kind === "man_door" || kind === "elec_panel";
}

export function snapFeatureToWall(
  feature: Pick<BuildingFeature, "kind" | "size" | "manDoor" | "xFt" | "yFt" | "rotation">,
  facility: Pick<Facility, "widthFt" | "lengthFt" | "outline">,
  maxDistFt = WALL_SNAP_FT,
): { xFt: number; yFt: number; rotation: number } {
  if (!wantsWall(feature.kind)) {
    return { xFt: feature.xFt, yFt: feature.yFt, rotation: feature.rotation };
  }
  const loop = buildingLoop(facility);
  const center = centroid(loop);
  let best: { xFt: number; yFt: number; dist: number; a: PlanPoint; b: PlanPoint } | null = null;
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i];
    const b = loop[(i + 1) % loop.length];
    const hit = closestOnSegment(feature, a, b);
    if (!best || hit.dist < best.dist) best = { ...hit, a, b };
  }
  if (!best || best.dist > maxDistFt) {
    return { xFt: feature.xFt, yFt: feature.yFt, rotation: feature.rotation };
  }
  const normal = inwardUnit(best.a, best.b, center);
  const rotation = rotationForInward(normal);
  const metrics = featureMetrics(feature);
  return {
    xFt: best.xFt + normal.x * (metrics.depthFt / 2),
    yFt: best.yFt + normal.y * (metrics.depthFt / 2),
    rotation,
  };
}

export function seedFeaturePosition(
  facility: Pick<Facility, "widthFt" | "lengthFt">,
  existingCount: number,
): { xFt: number; yFt: number } {
  const column = existingCount % 3;
  const row = Math.floor(existingCount / 3);
  return {
    xFt: facility.widthFt / 2 - 20 + column * 16,
    yFt: facility.lengthFt / 2 - 6 + row * 16,
  };
}

export function buildFeature(args: {
  kind: BuildingFeatureKind;
  facility: Pick<Facility, "widthFt" | "lengthFt" | "outline">;
  existing: BuildingFeature[];
  label?: string;
  size?: number;
  manDoor?: ManDoorSize;
  id?: string;
}): BuildingFeature {
  const seed = seedFeaturePosition(args.facility, args.existing.length);
  const label = (args.label?.trim() || nextFeatureLabel(args.existing, args.kind)).slice(0, 40);
  const draft: BuildingFeature = {
    id:
      args.id ??
      (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `BF_${Date.now()}_${args.existing.length}`),
    kind: args.kind,
    xFt: seed.xFt,
    yFt: seed.yFt,
    rotation: 0,
    label,
    size: normalizeSize(args.kind, args.size ?? Number.NaN),
    ...(args.kind === "man_door" ? { manDoor: normalizeManDoor(args.manDoor) } : {}),
  };
  return { ...draft, ...snapFeatureToWall(draft, args.facility, WALL_SNAP_FT) };
}
