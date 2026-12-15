import { sanitizeChainLinkFences } from "./chain-link.ts";
import type { Facility, FloorPlanItem, InteriorWall, PlanPoint } from "./types";

/** The floor-plan grid is drawn every 10 ft. New wall points land on whole inches. */
export const PLAN_GRID_FT = 10;
export const PLAN_FINE_FT = 1 / 12;
const GRID_SNAP_FT = 1 / 12;

export function snapPlanAxis(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const grid = Math.round(value / PLAN_GRID_FT) * PLAN_GRID_FT;
  if (Math.abs(value - grid) <= GRID_SNAP_FT) return grid;
  return Math.round(value / PLAN_FINE_FT) * PLAN_FINE_FT;
}

export function snapPlanPoint(point: PlanPoint): PlanPoint {
  return { xFt: snapPlanAxis(point.xFt), yFt: snapPlanAxis(point.yFt) };
}

/** Keep the new point on a horizontal or vertical line from the previous one. */
export function orthoPlanPoint(from: PlanPoint, to: PlanPoint): PlanPoint {
  const dx = Math.abs(to.xFt - from.xFt);
  const dy = Math.abs(to.yFt - from.yFt);
  if (dx >= dy) return { xFt: to.xFt, yFt: from.yFt };
  return { xFt: from.xFt, yFt: to.yFt };
}

export function nextPlanPoint(from: PlanPoint | null, raw: PlanPoint, ortho: boolean): PlanPoint {
  const snapped = snapPlanPoint(raw);
  if (!from || !ortho) return snapped;
  return snapPlanPoint(orthoPlanPoint(from, snapped));
}

export function planDistance(a: PlanPoint, b: PlanPoint): number {
  return Math.hypot(a.xFt - b.xFt, a.yFt - b.yFt);
}

/** Length of each wall segment, in feet. A closed outline includes the last edge. */
export function planSegmentLengths(points: PlanPoint[], closed: boolean): number[] {
  const lengths: number[] = [];
  for (let i = 1; i < points.length; i++) lengths.push(planDistance(points[i - 1], points[i]));
  if (closed && points.length > 2) lengths.push(planDistance(points[points.length - 1], points[0]));
  return lengths;
}

export function isNearPlanPoint(a: PlanPoint, b: PlanPoint, toleranceFt: number): boolean {
  return planDistance(a, b) <= toleranceFt;
}

/** Feet and inches, for example 24' 6" or 24' 6 1/2". Stored lengths stay in decimal feet. */
export function formatPlanLength(feet: number): string {
  const sign = feet < 0 ? "-" : "";
  const halves = Math.round(Math.abs(feet) * 24);
  const wholeIn = Math.floor(halves / 2);
  const half = halves % 2 === 1;
  const ft = Math.floor(wholeIn / 12);
  const inches = wholeIn % 12;
  const inchPart = half ? (inches === 0 ? "1/2" : `${inches} 1/2`) : String(inches);
  return `${sign}${ft}' ${inchPart}"`;
}

/**
 * A typed wall length. Accepts 24'6", 24' 6", 24'-6", 24 6, 294", 24.5, and 24'.
 * A plain number is feet. Returns decimal feet.
 */
export function parsePlanLength(raw: string): number | null {
  const text = raw
    .trim()
    .toLowerCase()
    .replace(/[″”]/g, '"')
    .replace(/[′’]/g, "'")
    .replace(/\s+/g, " ");
  if (!text) return null;

  const inchesOnly = /^(\d+(?:\.\d+)?)\s*(?:"|in(?:ch(?:es)?)?)$/.exec(text);
  if (inchesOnly) return Number(inchesOnly[1]) / 12;

  const plain = /^(\d+(?:\.\d+)?)$/.exec(text);
  if (plain) return Number(plain[1]);

  const body = text.replace(/"$/, "").trim();
  const headed = /^(\d+(?:\.\d+)?)\s*(?:'|ft|feet)\s*-?\s*(.*)$/.exec(body);
  if (headed) return feetAndInches(headed[1], headed[2]);

  const spaced = /^(\d+(?:\.\d+)?)\s+(.+)$/.exec(body);
  if (spaced) return feetAndInches(spaced[1], spaced[2]);
  return null;
}

function feetAndInches(feet: string, rest: string): number | null {
  const inches = rest.replace(/\s*in(?:ch(?:es)?)?$/, "").trim();
  if (!inches) return feetFromParts(feet, "0");
  const mixed = /^(\d+(?:\.\d+)?)(?:\s+(\d+)\s*\/\s*(\d+))?$/.exec(inches);
  if (mixed) return feetFromParts(feet, mixed[1], mixed[2], mixed[3]);
  const fraction = /^(\d+)\s*\/\s*(\d+)$/.exec(inches);
  if (fraction) return feetFromParts(feet, "0", fraction[1], fraction[2]);
  return null;
}

function feetFromParts(feet: string, inches?: string, num?: string, den?: string): number | null {
  const ft = Number(feet);
  const inch = inches ? Number(inches) : 0;
  const fraction = num && den && Number(den) !== 0 ? Number(num) / Number(den) : 0;
  if (![ft, inch, fraction].every(Number.isFinite)) return null;
  return ft + (inch + fraction) / 12;
}

export function planCentroid(points: PlanPoint[]): PlanPoint {
  if (points.length === 0) return { xFt: 0, yFt: 0 };
  let xFt = 0;
  let yFt = 0;
  for (const point of points) {
    xFt += point.xFt;
    yFt += point.yFt;
  }
  return { xFt: xFt / points.length, yFt: yFt / points.length };
}

/**
 * Angle of a wall label in plan space (y down), kept in (-π/2, π/2]
 * so the text reads left to right and is never upside down.
 */
export function readableSegmentAngle(from: PlanPoint, to: PlanPoint): number {
  let angle = Math.atan2(to.yFt - from.yFt, to.xFt - from.xFt);
  if (angle > Math.PI / 2 || angle <= -Math.PI / 2) angle += Math.PI;
  if (angle > Math.PI) angle -= Math.PI * 2;
  return angle;
}

/** Unit normal in plan space that points away from `inside`. */
export function outwardPlanNormal(
  from: PlanPoint,
  to: PlanPoint,
  inside: PlanPoint,
): { x: number; y: number } {
  const dx = to.xFt - from.xFt;
  const dy = to.yFt - from.yFt;
  const len = Math.hypot(dx, dy) || 1;
  let nx = -dy / len;
  let ny = dx / len;
  const midX = (from.xFt + to.xFt) / 2;
  const midY = (from.yFt + to.yFt) / 2;
  const towardInside = nx * (inside.xFt - midX) + ny * (inside.yFt - midY);
  if (towardInside > 0) {
    nx = -nx;
    ny = -ny;
  }
  return { x: nx, y: ny };
}

export function planBounds(points: PlanPoint[]): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  widthFt: number;
  lengthFt: number;
} {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point.xFt);
    minY = Math.min(minY, point.yFt);
    maxX = Math.max(maxX, point.xFt);
    maxY = Math.max(maxY, point.yFt);
  }
  if (!Number.isFinite(minX)) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, widthFt: 0, lengthFt: 0 };
  }
  return { minX, minY, maxX, maxY, widthFt: maxX - minX, lengthFt: maxY - minY };
}

export function rebasePlanPoints(points: PlanPoint[]): {
  points: PlanPoint[];
  minX: number;
  minY: number;
  widthFt: number;
  lengthFt: number;
} {
  const box = planBounds(points);
  return {
    minX: box.minX,
    minY: box.minY,
    widthFt: box.widthFt,
    lengthFt: box.lengthFt,
    points: points.map((point) => ({
      xFt: point.xFt - box.minX,
      yFt: point.yFt - box.minY,
    })),
  };
}

function readPoint(raw: unknown): PlanPoint | null {
  if (!raw || typeof raw !== "object") return null;
  const point = raw as Partial<PlanPoint>;
  if (typeof point.xFt !== "number" || typeof point.yFt !== "number") return null;
  if (!Number.isFinite(point.xFt) || !Number.isFinite(point.yFt)) return null;
  return { xFt: point.xFt, yFt: point.yFt };
}

export function sanitizeOutline(raw: unknown): PlanPoint[] | null {
  if (!Array.isArray(raw) || raw.length < 3) return null;
  const points = raw.map(readPoint).filter((point): point is PlanPoint => point !== null);
  return points.length >= 3 ? points : null;
}

export function sanitizeInteriorWalls(raw: unknown): InteriorWall[] {
  if (!Array.isArray(raw)) return [];
  const walls: InteriorWall[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const wall = item as Partial<InteriorWall>;
    if (typeof wall.id !== "string" || wall.id.trim() === "") continue;
    if (!Array.isArray(wall.points)) continue;
    const points = wall.points.map(readPoint).filter((point): point is PlanPoint => point !== null);
    if (points.length < 2) continue;
    walls.push({ id: wall.id, points });
  }
  return walls;
}

/** The closed exterior loop: a custom outline, or the width × length rectangle. */
export function exteriorLoop(
  facility: Pick<Facility, "widthFt" | "lengthFt" | "outline">,
): PlanPoint[] {
  if (facility.outline && facility.outline.length >= 3) return facility.outline;
  return [
    { xFt: 0, yFt: 0 },
    { xFt: facility.widthFt, yFt: 0 },
    { xFt: facility.widthFt, yFt: facility.lengthFt },
    { xFt: 0, yFt: facility.lengthFt },
  ];
}

/** Drop indexes that do not name an edge of the current exterior loop. */
export function sanitizeOmittedOutline(raw: unknown, segmentCount: number): number[] {
  if (!Array.isArray(raw) || segmentCount <= 0) return [];
  const kept = new Set<number>();
  for (const value of raw) {
    if (typeof value !== "number" || !Number.isInteger(value)) continue;
    if (value < 0 || value >= segmentCount) continue;
    kept.add(value);
  }
  return [...kept].sort((a, b) => a - b);
}

export function sanitizeFacility(facility: Facility): Facility {
  const outline = sanitizeOutline(facility.outline);
  const next: Facility = {
    ...facility,
    outline,
    interiorWalls: sanitizeInteriorWalls(facility.interiorWalls),
    chainLinkFences: sanitizeChainLinkFences(facility.chainLinkFences),
  };
  return {
    ...next,
    omittedOutline: sanitizeOmittedOutline(facility.omittedOutline, exteriorLoop(next).length),
  };
}

export interface ExteriorSegment {
  index: number;
  a: PlanPoint;
  b: PlanPoint;
}

/** Exterior edges that are still standing, in loop order. */
export function exteriorSegments(
  facility: Pick<Facility, "widthFt" | "lengthFt" | "outline" | "omittedOutline">,
): ExteriorSegment[] {
  const loop = exteriorLoop(facility);
  const omitted = new Set(sanitizeOmittedOutline(facility.omittedOutline, loop.length));
  const segments: ExteriorSegment[] = [];
  for (let index = 0; index < loop.length; index++) {
    if (omitted.has(index)) continue;
    segments.push({
      index,
      a: loop[index],
      b: loop[(index + 1) % loop.length],
    });
  }
  return segments;
}

export function distanceToPlanSegment(point: PlanPoint, a: PlanPoint, b: PlanPoint): number {
  const dx = b.xFt - a.xFt;
  const dy = b.yFt - a.yFt;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return planDistance(point, a);
  const t = Math.max(0, Math.min(1, ((point.xFt - a.xFt) * dx + (point.yFt - a.yFt) * dy) / len2));
  return planDistance(point, { xFt: a.xFt + t * dx, yFt: a.yFt + t * dy });
}

export function hitInteriorWall(
  point: PlanPoint,
  walls: InteriorWall[],
  toleranceFt: number,
): string | null {
  let best: string | null = null;
  let bestDist = toleranceFt;
  for (const wall of walls) {
    for (let i = 1; i < wall.points.length; i++) {
      const dist = distanceToPlanSegment(point, wall.points[i - 1], wall.points[i]);
      if (dist <= bestDist) {
        bestDist = dist;
        best = wall.id;
      }
    }
  }
  return best;
}

/**
 * How far, in feet, a tap can miss a wall and still select it.
 * Touch uses a finger-sized pixel radius, capped so a zoomed-out plan
 * does not select a wall across the building.
 */
export function wallHitToleranceFt(pxPerFt: number, coarse: boolean): number {
  const pixels = coarse ? 36 : 12;
  const raw = pixels / Math.max(pxPerFt, 0.001);
  return Math.min(coarse ? 8 : 3, Math.max(coarse ? 1.75 : 0.6, raw));
}

export interface WallSegmentHit {
  kind: "interior" | "outline";
  wallId: string | null;
  segment: number;
  distanceFt: number;
}

/** Nearest standing wall segment. Interior walls win a tie with the outline. */
export function hitWallSegment(
  point: PlanPoint,
  facility: Pick<Facility, "widthFt" | "lengthFt" | "outline" | "interiorWalls" | "omittedOutline">,
  toleranceFt: number,
): WallSegmentHit | null {
  let best: WallSegmentHit | null = null;
  const consider = (candidate: WallSegmentHit) => {
    if (!(candidate.distanceFt <= toleranceFt)) return;
    if (!best || candidate.distanceFt < best.distanceFt - 1e-6) {
      best = candidate;
      return;
    }
    const tie = Math.abs(candidate.distanceFt - best.distanceFt) <= 0.05;
    if (tie && candidate.kind === "interior" && best.kind === "outline") best = candidate;
  };
  for (const segment of exteriorSegments(facility)) {
    if (planDistance(segment.a, segment.b) < 1e-6) continue;
    consider({
      kind: "outline",
      wallId: null,
      segment: segment.index,
      distanceFt: distanceToPlanSegment(point, segment.a, segment.b),
    });
  }
  for (const wall of facility.interiorWalls ?? []) {
    for (let index = 1; index < wall.points.length; index++) {
      const a = wall.points[index - 1];
      const b = wall.points[index];
      if (planDistance(a, b) < 1e-6) continue;
      consider({
        kind: "interior",
        wallId: wall.id,
        segment: index - 1,
        distanceFt: distanceToPlanSegment(point, a, b),
      });
    }
  }
  return best;
}

export function createWallId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `wall-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function samePoints(a: PlanPoint[], b: PlanPoint[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((point, index) => point.xFt === b[index].xFt && point.yFt === b[index].yFt);
}

/** Keep each run of segments that was not removed. A middle cut splits the wall. */
function chainsAfterRemoval(points: PlanPoint[], removed: Set<number>): PlanPoint[][] {
  const chains: PlanPoint[][] = [];
  let current: PlanPoint[] = [];
  for (let index = 0; index < points.length - 1; index++) {
    if (removed.has(index)) {
      if (current.length >= 2) chains.push(current);
      current = [];
      continue;
    }
    if (current.length === 0) current.push(points[index]);
    current.push(points[index + 1]);
  }
  if (current.length >= 2) chains.push(current);
  return chains;
}

/**
 * Remove the selected wall segments and nothing else.
 * An interior run splits where a middle segment is removed.
 * An exterior edge is marked omitted; the building size stays.
 * Returns the same facility when nothing applicable was selected.
 */
export function deleteWallSegments(
  facility: Facility,
  selected: FloorPlanItem[],
  newId: () => string = createWallId,
): Facility {
  const byWall = new Map<string, Set<number>>();
  const byFence = new Map<string, Set<number>>();
  const removeGates = new Map<string, Set<string>>();
  const outline = new Set<number>();
  for (const item of selected) {
    if (item.type === "wall" && Number.isInteger(item.segment) && item.segment >= 0) {
      const set = byWall.get(item.wallId) ?? new Set<number>();
      set.add(item.segment);
      byWall.set(item.wallId, set);
    } else if (item.type === "fence" && Number.isInteger(item.segment) && item.segment >= 0) {
      const set = byFence.get(item.fenceId) ?? new Set<number>();
      set.add(item.segment);
      byFence.set(item.fenceId, set);
    } else if (item.type === "gate") {
      const set = removeGates.get(item.fenceId) ?? new Set<string>();
      set.add(item.gateId);
      removeGates.set(item.fenceId, set);
    } else if (item.type === "outline" && Number.isInteger(item.segment) && item.segment >= 0) {
      outline.add(item.segment);
    }
  }
  if (byWall.size === 0 && byFence.size === 0 && removeGates.size === 0 && outline.size === 0)
    return facility;

  let interiorChanged = false;
  let nextWalls = facility.interiorWalls ?? [];
  if (byWall.size > 0) {
    const rebuilt: InteriorWall[] = [];
    for (const wall of nextWalls) {
      const remove = byWall.get(wall.id);
      if (!remove || remove.size === 0) {
        rebuilt.push(wall);
        continue;
      }
      const chains = chainsAfterRemoval(wall.points, remove);
      if (
        chains.length === 1 &&
        chains[0].length === wall.points.length &&
        samePoints(chains[0], wall.points)
      ) {
        rebuilt.push(wall);
        continue;
      }
      interiorChanged = true;
      chains.forEach((points, index) => {
        rebuilt.push({ id: index === 0 ? wall.id : newId(), points });
      });
    }
    nextWalls = rebuilt;
  }

  let fencesChanged = false;
  let nextFences = facility.chainLinkFences ?? [];
  if (byFence.size > 0 || removeGates.size > 0) {
    const rebuilt: typeof nextFences = [];
    for (const fence of nextFences) {
      const dropGates = removeGates.get(fence.id);
      const keptGates = (fence.gates ?? []).filter((gate) => !dropGates?.has(gate.id));
      const remove = byFence.get(fence.id);
      if (!remove || remove.size === 0) {
        if (dropGates && dropGates.size > 0) {
          fencesChanged = true;
          rebuilt.push({ ...fence, gates: keptGates });
        } else {
          rebuilt.push(fence);
        }
        continue;
      }
      // Chains of surviving segments, remembering each original segment index
      // so gates stay with their sub-run (re-indexed) or drop with a cut.
      const chains: Array<{ points: PlanPoint[]; segments: number[] }> = [];
      let current: { points: PlanPoint[]; segments: number[] } | null = null;
      for (let index = 0; index < fence.points.length - 1; index++) {
        if (remove.has(index)) {
          if (current && current.points.length >= 2) chains.push(current);
          current = null;
          continue;
        }
        if (!current) current = { points: [fence.points[index]], segments: [] };
        current.points.push(fence.points[index + 1]);
        current.segments.push(index);
      }
      if (current && current.points.length >= 2) chains.push(current);
      if (
        chains.length === 1 &&
        chains[0].points.length === fence.points.length &&
        samePoints(chains[0].points, fence.points) &&
        keptGates.length === (fence.gates ?? []).length
      ) {
        rebuilt.push(fence);
        continue;
      }
      fencesChanged = true;
      chains.forEach((chain, index) => {
        const gates = keptGates
          .filter((gate) => chain.segments.includes(gate.segment))
          .map((gate) => ({ ...gate, segment: chain.segments.indexOf(gate.segment) }));
        rebuilt.push({
          ...fence,
          id: index === 0 ? fence.id : newId(),
          points: chain.points,
          gates,
        });
      });
    }
    nextFences = rebuilt;
  }

  const loopCount = exteriorLoop(facility).length;
  const existing = new Set(sanitizeOmittedOutline(facility.omittedOutline, loopCount));
  let outlineChanged = false;
  for (const index of outline) {
    if (index >= loopCount || existing.has(index)) continue;
    existing.add(index);
    outlineChanged = true;
  }
  if (!interiorChanged && !outlineChanged && !fencesChanged) return facility;
  return {
    ...facility,
    ...(interiorChanged ? { interiorWalls: nextWalls } : {}),
    ...(fencesChanged ? { chainLinkFences: nextFences } : {}),
    ...(outlineChanged ? { omittedOutline: [...existing].sort((a, b) => a - b) } : {}),
  };
}

export function closeToleranceFt(scale: number): number {
  return Math.max(1.5, 14 / Math.max(scale, 0.001));
}

/** Dimension type size on the floor plan. `pxPerFt` is canvas pixels or PDF points per foot. */
export function planDimensionFontPx(pxPerFt: number): number {
  return Math.round(Math.max(11, Math.min(15, 9 + pxPerFt * 0.45)));
}

/** How far, in page pixels, a wall-length label sits outside the wall. */
export function planDimensionOffsetPx(fontPx: number): number {
  return fontPx * 0.5 + 12;
}

/**
 * Angle of a rack run's length axis, using the same upright rule as wall labels
 * so text follows the bay and stays readable.
 */
export function alongAxisAngle(rotationDeg: number): number {
  const rad = ((rotationDeg || 0) * Math.PI) / 180;
  return readableSegmentAngle({ xFt: 0, yFt: 0 }, { xFt: Math.cos(rad), yFt: Math.sin(rad) });
}

export interface SegmentLabelPose {
  text: string;
  angleRad: number;
  normal: { x: number; y: number };
  offsetPx: number;
  fontPx: number;
}

/** Shared placement for a wall-length label on the canvas and in the PDF. */
export function segmentLabelPose(
  from: PlanPoint,
  to: PlanPoint,
  inside: PlanPoint,
  pxPerFt: number,
): SegmentLabelPose | null {
  const lengthFt = planDistance(from, to);
  if (lengthFt < 0.05) return null;
  const fontPx = planDimensionFontPx(pxPerFt);
  return {
    text: formatPlanLength(lengthFt),
    angleRad: readableSegmentAngle(from, to),
    normal: outwardPlanNormal(from, to, inside),
    offsetPx: planDimensionOffsetPx(fontPx),
    fontPx,
  };
}

export interface DimensionLabelBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Pick the first candidate center whose label box clears every already
 * placed label (with a small gap). Returns null when all candidates
 * collide, so the caller can draw the dimension line without its label
 * instead of stacking unreadable text during a drag.
 */
export function placeDimensionLabel(
  candidates: Array<{ x: number; y: number }>,
  width: number,
  height: number,
  placed: DimensionLabelBox[],
  gapPx = 2,
): { x: number; y: number } | null {
  for (const candidate of candidates) {
    const box: DimensionLabelBox = {
      left: candidate.x - width / 2,
      top: candidate.y - height / 2,
      width,
      height,
    };
    const collides = placed.some(
      (other) =>
        box.left - gapPx < other.left + other.width &&
        box.left + box.width + gapPx > other.left &&
        box.top - gapPx < other.top + other.height &&
        box.top + box.height + gapPx > other.top,
    );
    if (!collides) {
      placed.push(box);
      return candidate;
    }
  }
  return null;
}
