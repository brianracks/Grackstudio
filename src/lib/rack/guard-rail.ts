import type { SafetyElement, SafetyType } from "./types";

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

/** N sections in a straight run share the post between them, so posts are N + 1. */
export function guardRailPieces(
  type: SafetyType,
  sections: number | undefined,
): { posts: number; rails: number } {
  if (type === "bollard") return { posts: 0, rails: 0 };
  const count = normalizeSectionCount(sections);
  const railsPerSection = type === "guard_rail_double" ? 2 : 1;
  return { posts: count + 1, rails: count * railsPerSection };
}

export function guardRailPartNo(lengthFt: number | undefined): string {
  return `GR-${normalizeRailLength(lengthFt)}`;
}

export function guardRailSpec(el: Pick<SafetyElement, "sectionLengthFt" | "numSections" | "type">): {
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
