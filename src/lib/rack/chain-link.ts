import type { ChainLinkFence, ChainLinkGate, PlanPoint } from "./types.ts";

/**
 * Chain-link fence runs drawn on the floor plan, modeled on interior walls.
 * Post rule (industry standard): line posts at most 10 ft on center, with a
 * terminal (end/corner) post at every run end and direction change. Gates
 * interrupt a segment: two gate posts frame the opening, fabric and top
 * rail deduct the gate width, and line posts re-space on each side.
 */
export const FENCE_MIN_HEIGHT_FT = 4;
export const FENCE_MAX_HEIGHT_FT = 12;
export const FENCE_HEIGHT_OPTIONS = [4, 5, 6, 7, 8, 9, 10, 11, 12];
export const FENCE_POST_SPACING_FT = 10;
export const FENCE_TOP_RAIL_LENGTH_FT = 21;
export const FENCE_DEFAULT_HEIGHT_FT = 8;
export const GATE_WIDTH_OPTIONS = [4, 6, 8, 10];
export const GATE_DEFAULT_WIDTH_FT = 6;

export function normalizeFenceHeight(heightFt: number): number {
  if (!Number.isFinite(heightFt)) return FENCE_DEFAULT_HEIGHT_FT;
  return Math.min(FENCE_MAX_HEIGHT_FT, Math.max(FENCE_MIN_HEIGHT_FT, Math.round(heightFt)));
}

/** Nearest standard gate width (4/6/8/10 ft; 10 ft is a double swing). */
export function normalizeGateWidth(widthFt: number): number {
  if (!Number.isFinite(widthFt)) return GATE_DEFAULT_WIDTH_FT;
  let best = GATE_WIDTH_OPTIONS[0];
  for (const option of GATE_WIDTH_OPTIONS) {
    if (Math.abs(option - widthFt) < Math.abs(best - widthFt)) best = option;
  }
  return best;
}

function dist(a: PlanPoint, b: PlanPoint): number {
  return Math.hypot(a.xFt - b.xFt, a.yFt - b.yFt);
}

function lerp(a: PlanPoint, b: PlanPoint, t: number): PlanPoint {
  return { xFt: a.xFt + (b.xFt - a.xFt) * t, yFt: a.yFt + (b.yFt - a.yFt) * t };
}

export interface ResolvedGate {
  gate: ChainLinkGate;
  segment: number;
  /** Standard width chosen for the gate (4/6/8/10). */
  widthFt: number;
  /** Opening width actually cut, capped at the segment length. */
  openingFt: number;
  /** Clamped center offset from the segment start. */
  offsetFt: number;
  /** Opening start/end along the segment, feet from its start. */
  startFt: number;
  endFt: number;
  a: PlanPoint;
  b: PlanPoint;
  center: PlanPoint;
  /** Segment direction, radians in plan coordinates. */
  angleRad: number;
}

/** Clamp a gate center so its opening stays inside the segment. */
export function clampGateOffset(offsetFt: number, widthFt: number, segmentLengthFt: number): number {
  const opening = Math.min(normalizeGateWidth(widthFt), Math.max(segmentLengthFt, 0));
  if (!Number.isFinite(offsetFt)) return segmentLengthFt / 2;
  return Math.min(segmentLengthFt - opening / 2, Math.max(opening / 2, offsetFt));
}

/** Gate geometry with width normalized and offset clamped to its segment. */
export function resolveGate(fence: ChainLinkFence, gate: ChainLinkGate): ResolvedGate | null {
  const segment = Math.floor(gate.segment);
  const a = fence.points[segment];
  const b = fence.points[segment + 1];
  if (!a || !b) return null;
  const segLen = dist(a, b);
  if (segLen <= 0) return null;
  const widthFt = normalizeGateWidth(gate.widthFt);
  const openingFt = Math.min(widthFt, segLen);
  const offsetFt = clampGateOffset(gate.offsetFt, widthFt, segLen);
  const startFt = offsetFt - openingFt / 2;
  const endFt = offsetFt + openingFt / 2;
  return {
    gate,
    segment,
    widthFt,
    openingFt,
    offsetFt,
    startFt,
    endFt,
    a: lerp(a, b, startFt / segLen),
    b: lerp(a, b, endFt / segLen),
    center: lerp(a, b, offsetFt / segLen),
    angleRad: Math.atan2(b.yFt - a.yFt, b.xFt - a.xFt),
  };
}

export function resolvedGates(fence: ChainLinkFence): ResolvedGate[] {
  return (fence.gates ?? [])
    .map((gate) => resolveGate(fence, gate))
    .filter((gate): gate is ResolvedGate => gate !== null);
}

export interface FencePost {
  point: PlanPoint;
  kind: "line" | "terminal" | "gate";
}

export interface FenceLayout {
  lengthFt: number;
  /** Fabric/top-rail length: run length minus gate openings. */
  fabricLengthFt: number;
  linePosts: number;
  terminalPosts: number;
  gatePosts: number;
  gateCount: number;
  /** Top rail pieces: 21 ft lengths, rounded up per run after gate deduction. */
  topRailPieces: number;
  posts: FencePost[];
}

interface Opening {
  startFt: number;
  endFt: number;
}

/** Merge overlapping gate openings on one segment so deductions count once. */
function mergedOpenings(gates: ResolvedGate[], segment: number): Opening[] {
  const sorted = gates
    .filter((gate) => gate.segment === segment)
    .map((gate) => ({ startFt: gate.startFt, endFt: gate.endFt }))
    .sort((x, y) => x.startFt - y.startFt);
  const merged: Opening[] = [];
  for (const opening of sorted) {
    const last = merged[merged.length - 1];
    if (last && opening.startFt <= last.endFt + 1e-9) {
      last.endFt = Math.max(last.endFt, opening.endFt);
    } else {
      merged.push({ ...opening });
    }
  }
  return merged;
}

/**
 * Posts for one fence run. Every vertex (both ends plus each corner) gets a
 * terminal post, counted once. Each gate gets a gate post at both sides of
 * its opening (shared with a terminal when the opening reaches a vertex).
 * Line posts fill each remaining stretch so no span exceeds
 * FENCE_POST_SPACING_FT; a line post never falls inside a gate opening.
 */
export function fenceLayout(points: PlanPoint[], gates: ChainLinkGate[] = []): FenceLayout {
  const posts: FencePost[] = [];
  let lengthFt = 0;
  let openingFtTotal = 0;
  let linePosts = 0;
  let gatePosts = 0;
  if (points.length < 2) {
    return {
      lengthFt: 0,
      fabricLengthFt: 0,
      linePosts: 0,
      terminalPosts: 0,
      gatePosts: 0,
      gateCount: 0,
      topRailPieces: 0,
      posts,
    };
  }
  const fence: ChainLinkFence = { id: "", points, heightFt: FENCE_DEFAULT_HEIGHT_FT, gates };
  const resolved = resolvedGates(fence);
  const gatePostKeys = new Set<string>();
  for (let i = 0; i < points.length; i++) {
    posts.push({ point: points[i], kind: "terminal" });
    if (i === points.length - 1) break;
    const a = points[i];
    const b = points[i + 1];
    const segLen = dist(a, b);
    lengthFt += segLen;
    if (segLen <= 0) continue;
    const openings = mergedOpenings(resolved, i);
    for (const opening of openings) {
      openingFtTotal += opening.endFt - opening.startFt;
      for (const edgeFt of [opening.startFt, opening.endFt]) {
        if (edgeFt <= 1e-9 || edgeFt >= segLen - 1e-9) continue; // terminal post already there
        const key = `${i}:${Math.round(edgeFt * 1000)}`;
        if (gatePostKeys.has(key)) continue;
        gatePostKeys.add(key);
        posts.push({ point: lerp(a, b, edgeFt / segLen), kind: "gate" });
        gatePosts++;
      }
    }
    // Solid stretches between openings get evenly spaced line posts.
    const stretches: Opening[] = [];
    let cursor = 0;
    for (const opening of openings) {
      if (opening.startFt > cursor) stretches.push({ startFt: cursor, endFt: opening.startFt });
      cursor = Math.max(cursor, opening.endFt);
    }
    if (cursor < segLen) stretches.push({ startFt: cursor, endFt: segLen });
    for (const stretch of stretches) {
      const stretchLen = stretch.endFt - stretch.startFt;
      const spans = Math.max(1, Math.ceil(stretchLen / FENCE_POST_SPACING_FT - 1e-9));
      for (let s = 1; s < spans; s++) {
        const atFt = stretch.startFt + (stretchLen * s) / spans;
        posts.push({ point: lerp(a, b, atFt / segLen), kind: "line" });
        linePosts++;
      }
    }
  }
  const fabricLengthFt = Math.max(0, lengthFt - openingFtTotal);
  return {
    lengthFt,
    fabricLengthFt,
    linePosts,
    terminalPosts: points.length,
    gatePosts,
    gateCount: resolved.length,
    topRailPieces:
      fabricLengthFt > 0 ? Math.ceil(fabricLengthFt / FENCE_TOP_RAIL_LENGTH_FT - 1e-9) : 0,
    posts,
  };
}

export interface FenceFabricSpan {
  a: PlanPoint;
  b: PlanPoint;
  lengthFt: number;
  /** Segment direction, radians in plan coordinates. */
  angleRad: number;
}

/**
 * Solid fabric stretches of a fence run: every segment minus its merged
 * gate openings. The 3D view renders one fabric panel + top rail per span,
 * so the gate opening stays open.
 */
export function fenceFabricSpans(fence: ChainLinkFence): FenceFabricSpan[] {
  const spans: FenceFabricSpan[] = [];
  const gates = resolvedGates(fence);
  for (let i = 0; i + 1 < fence.points.length; i++) {
    const a = fence.points[i];
    const b = fence.points[i + 1];
    const segLen = dist(a, b);
    if (segLen <= 0) continue;
    const angleRad = Math.atan2(b.yFt - a.yFt, b.xFt - a.xFt);
    let cursor = 0;
    const stretches: Opening[] = [];
    for (const opening of mergedOpenings(gates, i)) {
      if (opening.startFt > cursor) stretches.push({ startFt: cursor, endFt: opening.startFt });
      cursor = Math.max(cursor, opening.endFt);
    }
    if (cursor < segLen) stretches.push({ startFt: cursor, endFt: segLen });
    for (const stretch of stretches) {
      spans.push({
        a: lerp(a, b, stretch.startFt / segLen),
        b: lerp(a, b, stretch.endFt / segLen),
        lengthFt: stretch.endFt - stretch.startFt,
        angleRad,
      });
    }
  }
  return spans;
}

export interface FenceBomTotals {
  heightFt: number;
  /** Fabric quantity: linear feet at this height, gates deducted, rounded up. */
  fabricLf: number;
  linePosts: number;
  terminalPosts: number;
  gatePosts: number;
  gateCount: number;
  topRailPieces: number;
}

/** Aggregate fence quantities by height for the BOM. */
export function fenceBomTotals(fences: ChainLinkFence[]): FenceBomTotals[] {
  const byHeight = new Map<number, FenceBomTotals & { rawLf: number }>();
  for (const fence of fences) {
    const layout = fenceLayout(fence.points, fence.gates ?? []);
    if (layout.lengthFt <= 0) continue;
    const heightFt = normalizeFenceHeight(fence.heightFt);
    const entry =
      byHeight.get(heightFt) ??
      {
        heightFt,
        fabricLf: 0,
        rawLf: 0,
        linePosts: 0,
        terminalPosts: 0,
        gatePosts: 0,
        gateCount: 0,
        topRailPieces: 0,
      };
    entry.rawLf += layout.fabricLengthFt;
    entry.linePosts += layout.linePosts;
    entry.terminalPosts += layout.terminalPosts;
    entry.gatePosts += layout.gatePosts;
    entry.gateCount += layout.gateCount;
    entry.topRailPieces += layout.topRailPieces;
    byHeight.set(heightFt, entry);
  }
  return [...byHeight.values()]
    .sort((a, b) => a.heightFt - b.heightFt)
    .map(({ rawLf, ...rest }) => ({ ...rest, fabricLf: Math.ceil(rawLf - 1e-9) }));
}

export interface GateBomTotals {
  widthFt: number;
  heightFt: number;
  count: number;
}

/** Aggregate gates by width × fence height for the BOM. */
export function gateBomTotals(fences: ChainLinkFence[]): GateBomTotals[] {
  const bySize = new Map<string, GateBomTotals>();
  for (const fence of fences) {
    const heightFt = normalizeFenceHeight(fence.heightFt);
    for (const gate of resolvedGates(fence)) {
      const key = `${gate.widthFt}x${heightFt}`;
      const entry = bySize.get(key) ?? { widthFt: gate.widthFt, heightFt, count: 0 };
      entry.count++;
      bySize.set(key, entry);
    }
  }
  return [...bySize.values()].sort(
    (a, b) => a.heightFt - b.heightFt || a.widthFt - b.widthFt,
  );
}

function readPoint(raw: unknown): PlanPoint | null {
  if (!raw || typeof raw !== "object") return null;
  const point = raw as Partial<PlanPoint>;
  if (typeof point.xFt !== "number" || typeof point.yFt !== "number") return null;
  if (!Number.isFinite(point.xFt) || !Number.isFinite(point.yFt)) return null;
  return { xFt: point.xFt, yFt: point.yFt };
}

function sanitizeGates(raw: unknown, points: PlanPoint[]): ChainLinkGate[] {
  if (!Array.isArray(raw)) return [];
  const gates: ChainLinkGate[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const gate = item as Partial<ChainLinkGate>;
    if (typeof gate.id !== "string" || gate.id.trim() === "" || seen.has(gate.id)) continue;
    if (typeof gate.segment !== "number" || !Number.isInteger(gate.segment)) continue;
    const a = points[gate.segment];
    const b = points[gate.segment + 1];
    if (!a || !b) continue;
    const widthFt = normalizeGateWidth(
      typeof gate.widthFt === "number" ? gate.widthFt : GATE_DEFAULT_WIDTH_FT,
    );
    seen.add(gate.id);
    gates.push({
      id: gate.id,
      segment: gate.segment,
      widthFt,
      offsetFt: clampGateOffset(
        typeof gate.offsetFt === "number" ? gate.offsetFt : Number.NaN,
        widthFt,
        dist(a, b),
      ),
    });
  }
  return gates;
}

export function sanitizeChainLinkFences(raw: unknown): ChainLinkFence[] {
  if (!Array.isArray(raw)) return [];
  const fences: ChainLinkFence[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const fence = item as Partial<ChainLinkFence>;
    if (typeof fence.id !== "string" || fence.id.trim() === "") continue;
    if (!Array.isArray(fence.points)) continue;
    const points = fence.points.map(readPoint).filter((p): p is PlanPoint => p !== null);
    if (points.length < 2) continue;
    const gates = sanitizeGates(fence.gates, points);
    fences.push({
      id: fence.id,
      points,
      heightFt: normalizeFenceHeight(
        typeof fence.heightFt === "number" ? fence.heightFt : FENCE_DEFAULT_HEIGHT_FT,
      ),
      ...(gates.length > 0 ? { gates } : {}),
    });
  }
  return fences;
}

export interface FenceSegmentHit {
  fenceId: string;
  segment: number;
  distanceFt: number;
}

/** Nearest fence segment within tolerance, for tap selection. */
export function hitChainLinkSegment(
  point: PlanPoint,
  fences: ChainLinkFence[],
  toleranceFt: number,
): FenceSegmentHit | null {
  let best: FenceSegmentHit | null = null;
  for (const fence of fences) {
    for (let i = 1; i < fence.points.length; i++) {
      const a = fence.points[i - 1];
      const b = fence.points[i];
      const dx = b.xFt - a.xFt;
      const dy = b.yFt - a.yFt;
      const len2 = dx * dx + dy * dy;
      if (len2 === 0) continue;
      const t = Math.max(
        0,
        Math.min(1, ((point.xFt - a.xFt) * dx + (point.yFt - a.yFt) * dy) / len2),
      );
      const distanceFt = dist(point, { xFt: a.xFt + t * dx, yFt: a.yFt + t * dy });
      if (distanceFt <= toleranceFt && (!best || distanceFt < best.distanceFt)) {
        best = { fenceId: fence.id, segment: i - 1, distanceFt };
      }
    }
  }
  return best;
}

export interface GateHit {
  fenceId: string;
  gateId: string;
  distanceFt: number;
}

/** Nearest gate opening/leaf within tolerance; gates win over fence segments. */
export function hitChainLinkGate(
  point: PlanPoint,
  fences: ChainLinkFence[],
  toleranceFt: number,
): GateHit | null {
  let best: GateHit | null = null;
  for (const fence of fences) {
    for (const gate of resolvedGates(fence)) {
      // Distance to the opening line, plus a grab radius around its center
      // so the swung leaf is tappable too.
      const dx = gate.b.xFt - gate.a.xFt;
      const dy = gate.b.yFt - gate.a.yFt;
      const len2 = dx * dx + dy * dy;
      const t =
        len2 === 0
          ? 0
          : Math.max(
              0,
              Math.min(1, ((point.xFt - gate.a.xFt) * dx + (point.yFt - gate.a.yFt) * dy) / len2),
            );
      const lineDist = dist(point, { xFt: gate.a.xFt + t * dx, yFt: gate.a.yFt + t * dy });
      const centerDist = dist(point, gate.center);
      const distanceFt = Math.min(lineDist, Math.max(0, centerDist - gate.openingFt / 2));
      if (distanceFt <= toleranceFt && (!best || distanceFt < best.distanceFt)) {
        best = { fenceId: fence.id, gateId: gate.gate.id, distanceFt };
      }
    }
  }
  return best;
}
