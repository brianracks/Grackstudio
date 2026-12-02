import type { RailTurn, SafetyElement, SafetyType } from "./types";

export interface RailPoint {
  xFt: number;
  yFt: number;
}

export interface RailSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  headingDeg: number;
}

export interface RailPath {
  posts: RailPoint[];
  segments: RailSegment[];
}

/** Plan centerline sits 0.75 ft below the stored anchor, matching the straight-rail drawing. */
const CENTER_OFFSET_FT = 0.75;

/** Stock guard-rail sections. The old default run is one 10 ft section. */
export const GUARD_RAIL_LENGTHS = [2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

export const GUARD_RAIL_LENGTH_OPTIONS = GUARD_RAIL_LENGTHS.map((value) => ({
  value,
  label: `${value} ft`,
}));

export function normalizeRailLength(value: number | undefined): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 10;
  let best = 10;
  let bestDist = Infinity;
  for (const length of GUARD_RAIL_LENGTHS) {
    const dist = Math.abs(length - n);
    if (dist < bestDist) {
      best = length;
      bestDist = dist;
    }
  }
  return best;
}

export function normalizeSectionCount(value: number | undefined): number {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(20, n);
}

/**
 * N sections share every joint, including a 90° corner, so posts are N + 1.
 * A corner does not add a second post.
 */
export function guardRailPieces(
  type: SafetyType,
  sections: number | undefined,
): { posts: number; rails: number } {
  if (type === "bollard") return { posts: 0, rails: 0 };
  const count = normalizeSectionCount(sections);
  const railsPerSection = type === "guard_rail_double" ? 2 : 1;
  return { posts: count + 1, rails: count * railsPerSection };
}

export function normalizeTurns(raw: unknown, sections: number | undefined): RailTurn[] {
  const count = normalizeSectionCount(sections);
  if (!Array.isArray(raw)) return [];
  const byIndex = new Map<number, 90 | -90>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const turn = item as Partial<RailTurn>;
    const after = Math.round(Number(turn.afterSection));
    if (!Number.isFinite(after) || after < 1 || after > count) continue;
    if (turn.deltaDeg !== 90 && turn.deltaDeg !== -90) continue;
    byIndex.set(after, turn.deltaDeg);
  }
  return [...byIndex.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([afterSection, deltaDeg]) => ({ afterSection, deltaDeg }));
}

function headingRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

/** Heading of the next section, before a turn parked on the current last section. */
export function headingBeforeTurn(
  el: Pick<SafetyElement, "rotation" | "numSections" | "turns">,
  afterSection: number,
): number {
  const turns = normalizeTurns(el.turns, el.numSections);
  let heading = el.rotation || 0;
  for (const turn of turns) {
    if (turn.afterSection >= afterSection) break;
    heading += turn.deltaDeg;
  }
  return heading;
}

export function railHeadingForNext(el: Pick<SafetyElement, "rotation" | "numSections" | "turns">): number {
  const sections = normalizeSectionCount(el.numSections);
  const turns = normalizeTurns(el.turns, sections);
  let heading = el.rotation || 0;
  for (let i = 1; i < sections; i++) {
    const turn = turns.find((item) => item.afterSection === i);
    if (turn) heading += turn.deltaDeg;
  }
  return heading;
}

export function turnChoices(headingDeg: number): {
  primary: { deltaDeg: 90 | -90; label: string };
  secondary: { deltaDeg: 90 | -90; label: string };
} {
  const rad = headingRad(headingDeg);
  const horizontal = Math.abs(Math.cos(rad)) >= Math.abs(Math.sin(rad));
  if (horizontal) {
    const up: 90 | -90 = Math.cos(rad) >= 0 ? -90 : 90;
    const down: 90 | -90 = up === -90 ? 90 : -90;
    return {
      primary: { deltaDeg: up, label: "90° Up" },
      secondary: { deltaDeg: down, label: "90° Down" },
    };
  }
  const left: 90 | -90 = Math.sin(rad) > 0 ? 90 : -90;
  const right: 90 | -90 = left === 90 ? -90 : 90;
  return {
    primary: { deltaDeg: left, label: "90° Left" },
    secondary: { deltaDeg: right, label: "90° Right" },
  };
}

export function turnLabel(headingBefore: number, deltaDeg: 90 | -90): string {
  const choices = turnChoices(headingBefore);
  return choices.primary.deltaDeg === deltaDeg ? choices.primary.label : choices.secondary.label;
}

export function guardRailPath(
  el: Pick<SafetyElement, "xFt" | "yFt" | "rotation" | "sectionLengthFt" | "numSections" | "turns">,
): RailPath {
  const length = normalizeRailLength(el.sectionLengthFt);
  const sections = normalizeSectionCount(el.numSections);
  const turns = normalizeTurns(el.turns, sections);
  let heading = el.rotation || 0;
  let x = el.xFt;
  let y = el.yFt + CENTER_OFFSET_FT;
  const posts: RailPoint[] = [{ xFt: x, yFt: y }];
  const segments: RailSegment[] = [];
  for (let i = 1; i <= sections; i++) {
    const rad = headingRad(heading);
    const x2 = x + Math.cos(rad) * length;
    const y2 = y + Math.sin(rad) * length;
    segments.push({ x1: x, y1: y, x2, y2, headingDeg: heading });
    posts.push({ xFt: x2, yFt: y2 });
    x = x2;
    y = y2;
    const turn = turns.find((item) => item.afterSection === i);
    if (turn && i < sections) heading += turn.deltaDeg;
  }
  return { posts, segments };
}

export function guardRailBounds(
  el: Pick<SafetyElement, "xFt" | "yFt" | "rotation" | "sectionLengthFt" | "numSections" | "turns" | "type">,
): { minX: number; maxX: number; minY: number; maxY: number; cX: number; cY: number } | null {
  if (el.type === "bollard") return null;
  const { posts } = guardRailPath(el);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const post of posts) {
    minX = Math.min(minX, post.xFt);
    maxX = Math.max(maxX, post.xFt);
    minY = Math.min(minY, post.yFt);
    maxY = Math.max(maxY, post.yFt);
  }
  return {
    minX: minX - 1,
    maxX: maxX + 1,
    minY: minY - 1,
    maxY: maxY + 1,
    cX: (minX + maxX) / 2,
    cY: (minY + maxY) / 2,
  };
}

function distanceToSegment(px: number, py: number, seg: RailSegment): number {
  const dx = seg.x2 - seg.x1;
  const dy = seg.y2 - seg.y1;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(px - seg.x1, py - seg.y1);
  const t = Math.max(0, Math.min(1, ((px - seg.x1) * dx + (py - seg.y1) * dy) / len2));
  return Math.hypot(px - (seg.x1 + t * dx), py - (seg.y1 + t * dy));
}

export function guardRailHit(
  el: Pick<SafetyElement, "xFt" | "yFt" | "rotation" | "sectionLengthFt" | "numSections" | "turns" | "type">,
  xFt: number,
  yFt: number,
): boolean {
  if (el.type === "bollard") return false;
  return guardRailPath(el).segments.some((seg) => distanceToSegment(xFt, yFt, seg) <= 2.5);
}

export function guardRailPartNo(lengthFt: number | undefined): string {
  return `GR-${normalizeRailLength(lengthFt)}`;
}

export function guardRailSpec(
  el: Pick<SafetyElement, "sectionLengthFt" | "numSections" | "type" | "turns">,
): {
  lengthFt: number;
  sections: number;
  posts: number;
  rails: number;
  partNo: string;
} {
  const lengthFt = normalizeRailLength(el.sectionLengthFt);
  const sections = normalizeSectionCount(el.numSections);
  const pieces = guardRailPieces(el.type, sections);
  return {
    lengthFt,
    sections,
    posts: pieces.posts,
    rails: pieces.rails,
    partNo: guardRailPartNo(lengthFt),
  };
}
