import type { Facility, InteriorWall, PlanPoint } from "./types";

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

export function sanitizeFacility(facility: Facility): Facility {
  return {
    ...facility,
    outline: sanitizeOutline(facility.outline),
    interiorWalls: sanitizeInteriorWalls(facility.interiorWalls),
  };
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
