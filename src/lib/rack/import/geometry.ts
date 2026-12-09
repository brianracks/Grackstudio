import type { SrcPoint } from "./types.ts";

export interface Segment {
  a: SrcPoint;
  b: SrcPoint;
}

const FRAME_DEPTHS = [24, 30, 36, 42, 48, 54, 60];
const BEAM_LENGTHS = [96, 144, 120, 108, 72, 48, 168];
const FLUE_IN = 12;

export function dist(a: SrcPoint, b: SrcPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function polygonArea(points: SrcPoint[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const next = points[(i + 1) % points.length];
    sum += points[i].x * next.y - next.x * points[i].y;
  }
  return Math.abs(sum) / 2;
}

export function dedupePoints(points: SrcPoint[], tol: number): SrcPoint[] {
  const next: SrcPoint[] = [];
  for (const point of points) {
    const prev = next[next.length - 1];
    if (!prev || dist(prev, point) > tol) next.push(point);
  }
  if (next.length > 2 && dist(next[0], next[next.length - 1]) <= tol) next.pop();
  return next;
}

/** Drop vertices that sit on the straight line between their neighbors. */
export function dropCollinearVertices(points: SrcPoint[], tol: number): SrcPoint[] {
  if (points.length < 3) return points;
  const next: SrcPoint[] = [];
  for (let i = 0; i < points.length; i++) {
    const prev = points[(i + points.length - 1) % points.length];
    const point = points[i];
    const following = points[(i + 1) % points.length];
    if (distanceToLine(point, prev, following) > tol) next.push(point);
  }
  return next.length >= 2 ? next : points;
}

function distanceToLine(point: SrcPoint, a: SrcPoint, b: SrcPoint): number {
  const len = dist(a, b);
  if (len < 1e-9) return dist(point, a);
  const cross = Math.abs((point.x - a.x) * (b.y - a.y) - (point.y - a.y) * (b.x - a.x));
  return cross / len;
}

function between(point: SrcPoint, a: SrcPoint, b: SrcPoint, tol: number): boolean {
  return dist(a, point) + dist(point, b) <= dist(a, b) + tol;
}

export function mergeCollinear(segments: Segment[], tol: number): Segment[] {
  let current = segments.map((segment) => ({ a: { ...segment.a }, b: { ...segment.b } }));
  let changed = true;
  while (changed) {
    changed = false;
    outer: for (let i = 0; i < current.length; i++) {
      for (let j = i + 1; j < current.length; j++) {
        const merged = tryMerge(current[i], current[j], tol);
        if (!merged) continue;
        current = current.filter((_, index) => index !== i && index !== j);
        current.push(merged);
        changed = true;
        break outer;
      }
    }
  }
  return current.filter((segment) => dist(segment.a, segment.b) > tol);
}

function tryMerge(left: Segment, right: Segment, tol: number): Segment | null {
  const pairs: Array<[SrcPoint, SrcPoint, SrcPoint, SrcPoint]> = [
    [left.b, right.a, left.a, right.b],
    [left.b, right.b, left.a, right.a],
    [left.a, right.a, left.b, right.b],
    [left.a, right.b, left.b, right.a],
  ];
  for (const [end, start, outerLeft, outerRight] of pairs) {
    if (dist(end, start) > tol) continue;
    const joint = { x: (end.x + start.x) / 2, y: (end.y + start.y) / 2 };
    if (distanceToLine(joint, outerLeft, outerRight) > tol) continue;
    if (!between(joint, outerLeft, outerRight, tol)) continue;
    return { a: outerLeft, b: outerRight };
  }
  return null;
}

function direction(segment: Segment): { x: number; y: number; len: number } {
  const dx = segment.b.x - segment.a.x;
  const dy = segment.b.y - segment.a.y;
  const len = Math.hypot(dx, dy) || 1;
  return { x: dx / len, y: dy / len, len };
}

/** Parallel wall faces a few inches apart become one centerline. */
export function pairDoubleWalls(
  segments: Segment[],
  minGap: number,
  maxGap: number,
): { centerlines: Segment[]; leftovers: Segment[] } {
  const used = new Set<number>();
  const centerlines: Segment[] = [];
  for (let i = 0; i < segments.length; i++) {
    if (used.has(i)) continue;
    let best = -1;
    let bestGap = Infinity;
    for (let j = i + 1; j < segments.length; j++) {
      if (used.has(j)) continue;
      const gap = parallelOverlap(segments[i], segments[j], minGap, maxGap);
      if (gap == null || gap >= bestGap) continue;
      bestGap = gap;
      best = j;
    }
    if (best < 0) continue;
    used.add(i);
    used.add(best);
    const line = centerline(segments[i], segments[best]);
    if (line) centerlines.push(line);
  }
  return {
    centerlines,
    leftovers: segments.filter((_, index) => !used.has(index)),
  };
}

function parallelOverlap(
  left: Segment,
  right: Segment,
  minGap: number,
  maxGap: number,
): number | null {
  const dir = direction(left);
  const other = direction(right);
  const cross = Math.abs(dir.x * other.y - dir.y * other.x);
  const dot = Math.abs(dir.x * other.x + dir.y * other.y);
  if (cross > 0.08 || dot < 0.95) return null;
  const gap = Math.abs((right.a.x - left.a.x) * dir.y - (right.a.y - left.a.y) * dir.x);
  if (gap < minGap || gap > maxGap) return null;
  const project = (point: SrcPoint) => point.x * dir.x + point.y * dir.y;
  const a0 = project(left.a);
  const a1 = project(left.b);
  const b0 = project(right.a);
  const b1 = project(right.b);
  const aMin = Math.min(a0, a1);
  const aMax = Math.max(a0, a1);
  const bMin = Math.min(b0, b1);
  const bMax = Math.max(b0, b1);
  const overlap = Math.min(aMax, bMax) - Math.max(aMin, bMin);
  const shorter = Math.min(aMax - aMin, bMax - bMin);
  if (shorter <= 0 || overlap / shorter < 0.6) return null;
  return gap;
}

function centerline(left: Segment, right: Segment): Segment | null {
  const dir = direction(left);
  const project = (point: SrcPoint) => point.x * dir.x + point.y * dir.y;
  const a0 = project(left.a);
  const a1 = project(left.b);
  const b0 = project(right.a);
  const b1 = project(right.b);
  const start = Math.max(Math.min(a0, a1), Math.min(b0, b1));
  const end = Math.min(Math.max(a0, a1), Math.max(b0, b1));
  if (end - start < 1) return null;
  const at = (segment: Segment, t: number): SrcPoint => {
    const p0 = project(segment.a);
    const p1 = project(segment.b);
    const span = p1 - p0 || 1;
    const u = (t - p0) / span;
    return {
      x: segment.a.x + (segment.b.x - segment.a.x) * u,
      y: segment.a.y + (segment.b.y - segment.a.y) * u,
    };
  };
  const a = at(left, start);
  const b = at(left, end);
  const c = at(right, start);
  const d = at(right, end);
  return {
    a: { x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 },
    b: { x: (b.x + d.x) / 2, y: (b.y + d.y) / 2 },
  };
}

export function chainSegments(
  segments: Segment[],
  tol: number,
): Array<{ points: SrcPoint[]; closed: boolean }> {
  const unused = new Set(segments.map((_, index) => index));
  const chains: Array<{ points: SrcPoint[]; closed: boolean }> = [];
  while (unused.size > 0) {
    const first = unused.values().next().value;
    if (first == null) break;
    unused.delete(first);
    const points = [{ ...segments[first].a }, { ...segments[first].b }];
    let extended = true;
    while (extended) {
      extended = false;
      for (const index of unused) {
        const segment = segments[index];
        const head = points[0];
        const tail = points[points.length - 1];
        if (dist(segment.a, tail) <= tol) {
          points.push({ ...segment.b });
        } else if (dist(segment.b, tail) <= tol) {
          points.push({ ...segment.a });
        } else if (dist(segment.a, head) <= tol) {
          points.unshift({ ...segment.b });
        } else if (dist(segment.b, head) <= tol) {
          points.unshift({ ...segment.a });
        } else {
          continue;
        }
        unused.delete(index);
        extended = true;
        break;
      }
    }
    const closed = points.length >= 4 && dist(points[0], points[points.length - 1]) <= tol;
    if (closed) points.pop();
    chains.push({ points, closed });
  }
  return chains;
}

export function isRectangle(points: SrcPoint[], tol: number): boolean {
  if (points.length !== 4) return false;
  for (let i = 0; i < 4; i++) {
    const a = points[i];
    const b = points[(i + 1) % 4];
    const c = points[(i + 2) % 4];
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const bcx = c.x - b.x;
    const bcy = c.y - b.y;
    const ab = Math.hypot(abx, aby);
    const bc = Math.hypot(bcx, bcy);
    if (ab < tol || bc < tol) return false;
    const cos = Math.abs(abx * bcx + aby * bcy) / (ab * bc);
    if (cos > 0.12) return false;
  }
  return true;
}

export interface RectFit {
  cx: number;
  cy: number;
  length: number;
  depth: number;
  /** Radians, along the bay run, in the same space as the points. */
  rotation: number;
  beamLengthIn: number;
  frameDepthIn: number;
  bays: number;
  multiplicity: 1 | 2 | 3 | 4;
}

function depthStack(side: number): { depth: number; multiplicity: 1 | 2 | 3 | 4 } | null {
  let best: { depth: number; multiplicity: 1 | 2 | 3 | 4 } | null = null;
  let bestErr = 3;
  for (const depth of FRAME_DEPTHS) {
    for (const multiplicity of [1, 2, 3, 4] as const) {
      const expected = multiplicity * depth + (multiplicity - 1) * FLUE_IN;
      const err = Math.abs(side - expected);
      if (err < bestErr) {
        bestErr = err;
        best = { depth, multiplicity };
      }
    }
  }
  return best;
}

function beamFit(side: number, beam?: number): { beam: number; bays: number } | null {
  if (beam && beam > 0) {
    const bays = Math.max(1, Math.round(side / beam));
    if (Math.abs(side - bays * beam) <= Math.max(4, beam * 0.05)) return { beam, bays };
    return null;
  }
  let best: { beam: number; bays: number } | null = null;
  let bestErr = 0.045;
  for (const candidate of BEAM_LENGTHS) {
    const bays = Math.max(1, Math.round(side / candidate));
    if (bays > 40) continue;
    const err = Math.abs(side - bays * candidate) / candidate;
    if (err < bestErr) {
      bestErr = err;
      best = { beam: candidate, bays };
    }
  }
  return best;
}

/**
 * Read a rectangle as a rack row. `beamHint` / `depthHint` come from notes.
 * Returns null when neither side looks like a frame depth.
 */
export function fitRackRectangle(
  points: SrcPoint[],
  hints?: {
    beamLengthIn?: number;
    frameDepthIn?: number;
    bays?: number;
    multiplicity?: 1 | 2 | 3 | 4;
  },
): RectFit | null {
  if (!isRectangle(points, 1)) return null;
  const edges = [0, 1].map((index) => {
    const a = points[index];
    const b = points[index + 1];
    return { length: dist(a, b), angle: Math.atan2(b.y - a.y, b.x - a.x) };
  });
  let best: RectFit | null = null;
  let bestScore = Infinity;
  for (let longEdge = 0; longEdge < 2; longEdge++) {
    const length = edges[longEdge].length;
    const depthSide = edges[1 - longEdge].length;
    if (length < 24 || depthSide < 18) continue;
    const stacked = depthStack(hints?.frameDepthIn ? depthSide : depthSide);
    const depth = hints?.frameDepthIn
      ? {
          depth: hints.frameDepthIn,
          multiplicity: (hints.multiplicity ?? stacked?.multiplicity ?? 1) as 1 | 2 | 3 | 4,
        }
      : stacked;
    if (!depth) continue;
    if (
      !hints?.frameDepthIn &&
      Math.abs(
        depthSide - (depth.multiplicity * depth.depth + (depth.multiplicity - 1) * FLUE_IN),
      ) > 3
    ) {
      continue;
    }
    const beam = beamFit(length, hints?.beamLengthIn);
    const bays = hints?.bays && hints.beamLengthIn ? hints.bays : beam?.bays;
    const beamLength = hints?.beamLengthIn ?? beam?.beam;
    if (!bays || !beamLength) continue;
    if (Math.abs(length - bays * beamLength) > Math.max(6, beamLength * 0.08)) continue;
    const score =
      Math.abs(length - bays * beamLength) +
      Math.abs(depthSide - (depth.multiplicity * depth.depth + (depth.multiplicity - 1) * FLUE_IN));
    if (score >= bestScore) continue;
    bestScore = score;
    const cx = points.reduce((sum, point) => sum + point.x, 0) / points.length;
    const cy = points.reduce((sum, point) => sum + point.y, 0) / points.length;
    best = {
      cx,
      cy,
      length,
      depth: depthSide,
      rotation: edges[longEdge].angle,
      beamLengthIn: beamLength,
      frameDepthIn: depth.depth,
      bays,
      multiplicity: hints?.multiplicity ?? depth.multiplicity,
    };
  }
  return best;
}

export interface RackRowDraft {
  cx: number;
  cy: number;
  length: number;
  depth: number;
  rotation: number;
  beamLengthIn: number;
  frameDepthIn: number;
  frameHeightIn?: number;
  elevationsIn?: number[];
  levelCount?: number;
  bays: number;
  multiplicity: 1 | 2 | 3 | 4;
  label?: string;
}

/** Join bay rectangles that share a beam line into one row. */
export function clusterRackRows(rows: RackRowDraft[]): RackRowDraft[] {
  const unused = rows.map((row) => ({ ...row }));
  const clustered: RackRowDraft[] = [];
  const taken = new Set<number>();
  for (let i = 0; i < unused.length; i++) {
    if (taken.has(i)) continue;
    taken.add(i);
    const group = [unused[i]];
    let grew = true;
    while (grew) {
      grew = false;
      for (let j = 0; j < unused.length; j++) {
        if (taken.has(j)) continue;
        if (!sameRackSpec(group[0], unused[j])) continue;
        if (!adjacentAlongRun(group, unused[j])) continue;
        taken.add(j);
        group.push(unused[j]);
        grew = true;
      }
    }
    clustered.push(group.length === 1 ? group[0] : mergeRow(group));
  }
  return clustered;
}

function sameRackSpec(a: RackRowDraft, b: RackRowDraft): boolean {
  return (
    Math.abs(a.beamLengthIn - b.beamLengthIn) <= 1 &&
    Math.abs(a.frameDepthIn - b.frameDepthIn) <= 1 &&
    a.multiplicity === b.multiplicity &&
    Math.abs(normalizeAngle(a.rotation - b.rotation)) < 0.15 &&
    (a.frameHeightIn ?? 0) === (b.frameHeightIn ?? 0)
  );
}

function normalizeAngle(rad: number): number {
  let angle = rad;
  while (angle > Math.PI) angle -= Math.PI * 2;
  while (angle < -Math.PI) angle += Math.PI * 2;
  if (Math.abs(angle) > Math.PI / 2) angle += angle > 0 ? -Math.PI : Math.PI;
  return angle;
}

function adjacentAlongRun(group: RackRowDraft[], next: RackRowDraft): boolean {
  const angle = group[0].rotation;
  const dir = { x: Math.cos(angle), y: Math.sin(angle) };
  const perp = { x: -dir.y, y: dir.x };
  const project = (row: RackRowDraft) => row.cx * dir.x + row.cy * dir.y;
  const offset = (row: RackRowDraft) => row.cx * perp.x + row.cy * perp.y;
  const base = offset(group[0]);
  if (Math.abs(offset(next) - base) > Math.max(next.depth, group[0].depth) * 0.35) return false;
  const ends = group.flatMap((row) => {
    const mid = project(row);
    return [mid - row.length / 2, mid + row.length / 2];
  });
  const min = Math.min(...ends);
  const max = Math.max(...ends);
  const start = project(next) - next.length / 2;
  const end = project(next) + next.length / 2;
  const gap = start > max ? start - max : end < min ? min - end : 0;
  const overlap = Math.min(end, max) - Math.max(start, min);
  return gap < 8 && overlap < next.length * 0.35;
}

function mergeRow(group: RackRowDraft[]): RackRowDraft {
  const angle = group[0].rotation;
  const dir = { x: Math.cos(angle), y: Math.sin(angle) };
  const projected = group.map((row) => ({
    row,
    mid: row.cx * dir.x + row.cy * dir.y,
  }));
  projected.sort((a, b) => a.mid - b.mid);
  const first = projected[0];
  const last = projected[projected.length - 1];
  const start = first.mid - first.row.length / 2;
  const end = last.mid + last.row.length / 2;
  const mid = (start + end) / 2;
  const anchor = group[0];
  const along = mid - (anchor.cx * dir.x + anchor.cy * dir.y);
  return {
    ...anchor,
    cx: anchor.cx + dir.x * along,
    cy: anchor.cy + dir.y * along,
    length: end - start,
    bays: group.reduce((sum, row) => sum + row.bays, 0),
  };
}
