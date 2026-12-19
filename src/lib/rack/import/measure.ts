import type { InterpretedPlan, InterpretedWall, SrcPath, SrcPoint, SrcText } from "./types.ts";
import { parseDimensionInches } from "./units.ts";

interface Segment {
  a: SrcPoint;
  b: SrcPoint;
  length: number;
  mx: number;
  my: number;
}

function segmentsOf(paths: SrcPath[]): Segment[] {
  const segments: Segment[] = [];
  for (const path of paths) {
    const count = path.closed ? path.points.length : path.points.length - 1;
    for (let i = 0; i < count; i++) {
      const a = path.points[i];
      const b = path.points[(i + 1) % path.points.length];
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      if (length < 24) continue;
      segments.push({ a, b, length, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 });
    }
  }
  return segments;
}

export interface ExtractedMeasurement {
  inches: number;
  feet: number;
  /** Nearby label words, e.g. "End Gap" or "Aisle". */
  label: string | null;
  raw: string;
  x: number;
  y: number;
}

const LABEL_WORDS = /^(end|gap|aisle|clear|flue|row|bay|dock|door|column|wall|overall|width|depth|length)$/i;

/**
 * Every dimension readable in OCR words, with nearby label words attached.
 * OCR splits "14.1' End Gap" into separate words, so labels are gathered
 * from words on roughly the same line within reach of the number.
 */
export function extractMeasurements(texts: SrcText[]): ExtractedMeasurement[] {
  const measurements: ExtractedMeasurement[] = [];
  for (const text of texts) {
    const inches = parseDimensionInches(text.text);
    if (inches == null || inches < 6) continue;
    const labelWords = texts
      .filter(
        (other) =>
          other !== text &&
          Math.abs(other.y - text.y) <= 18 &&
          Math.abs(other.x - text.x) <= 220 &&
          LABEL_WORDS.test(other.text.replace(/[^a-z]/gi, "")),
      )
      .sort((a, b) => a.x - b.x)
      .map((other) => other.text.replace(/[^a-z ]/gi, "").trim());
    const inlineLabel = text.text
      .replace(/[\d.'"\-/]+/g, " ")
      .split(/\s+/)
      .filter((word) => LABEL_WORDS.test(word));
    const label = [...inlineLabel, ...labelWords].join(" ").trim() || null;
    measurements.push({
      inches,
      feet: inches / 12,
      label,
      raw: text.text,
      x: text.x,
      y: text.y,
    });
  }
  return measurements;
}

/**
 * Feet per source unit, from dimension text sitting near a line.
 * Bare numbers and rack notes (beam, frame, level) are ignored.
 * Ratios far from the median (misread digits, wrong line) are rejected
 * and the scale is the median of the survivors.
 */
export function scaleFromNearbyDimensions(paths: SrcPath[], texts: SrcText[]): number | null {
  const segments = segmentsOf(paths);
  const ratios: number[] = [];
  for (const text of texts) {
    if (/beam|frame|level|elev/i.test(text.text)) continue;
    const inches = parseDimensionInches(text.text);
    if (inches == null || inches < 24) continue;
    let best: { length: number; score: number } | null = null;
    for (const segment of segments) {
      const along = Math.hypot(text.x - segment.mx, text.y - segment.my);
      if (along > segment.length * 0.75) continue;
      if (!best || along < best.score) best = { length: segment.length, score: along };
    }
    if (!best || best.score > 36) continue;
    ratios.push(inches / 12 / best.length);
  }
  if (ratios.length === 0) return null;
  ratios.sort((a, b) => a - b);
  const median = ratios[Math.floor(ratios.length / 2)];
  if (!(median > 0)) return null;
  const survivors = ratios.filter((ratio) => ratio >= median / 1.6 && ratio <= median * 1.6);
  if (survivors.length === 0) return median;
  return survivors[Math.floor(survivors.length / 2)];
}

function pointToSegment(point: SrcPoint, a: SrcPoint, b: SrcPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(point.x - a.x, point.y - a.y);
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / len2));
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
}

function dimensionFeetNear(a: SrcPoint, b: SrcPoint, texts: SrcText[]): number | null {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  if (length < 1) return null;
  const reach = Math.max(length * 0.35, 8);
  let best: { feet: number; distance: number } | null = null;
  for (const text of texts) {
    if (/beam|frame|level|elev/i.test(text.text)) continue;
    const inches = parseDimensionInches(text.text);
    if (inches == null || inches < 12) continue;
    const distance = pointToSegment({ x: text.x, y: text.y }, a, b);
    if (distance > reach) continue;
    if (!best || distance < best.distance) best = { feet: inches / 12, distance };
  }
  return best ? best.feet : null;
}

/** Set each wall edge to a nearby dimension when that callout is close to the drawn length. */
export function lockMeasuredWalls(plan: InterpretedPlan, texts: SrcText[]): InterpretedPlan {
  if (!(plan.feetPerUnit > 0) || texts.length === 0) return plan;
  let adjusted = 0;
  const walls: InterpretedWall[] = plan.walls.map((wall) => {
    const points = wall.points.map((point) => ({ ...point }));
    const lengths = wall.lengthsFt.slice();
    const count = wall.closed ? points.length : Math.max(0, points.length - 1);
    for (let i = 0; i < count; i++) {
      const a = points[i];
      const b = points[(i + 1) % points.length];
      const targetFt = dimensionFeetNear(a, b, texts);
      if (targetFt == null) continue;
      const drawn = Math.hypot(b.x - a.x, b.y - a.y) * plan.feetPerUnit;
      if (!(drawn > 0.05) || Math.abs(drawn - targetFt) / drawn > 0.2) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) continue;
      const next = targetFt / plan.feetPerUnit;
      const dest = points[(i + 1) % points.length];
      if (Math.abs(drawn - targetFt) >= 0.05) {
        dest.x = a.x + (dx / len) * next;
        dest.y = a.y + (dy / len) * next;
        adjusted += 1;
      }
      if (i < lengths.length) lengths[i] = targetFt;
    }
    return { ...wall, points, lengthsFt: lengths };
  });
  if (adjusted === 0) {
    const labeled = walls.some((wall, index) =>
      wall.lengthsFt.some((length, edge) => length !== plan.walls[index]?.lengthsFt[edge]),
    );
    if (!labeled) return plan;
  }
  return {
    ...plan,
    walls,
    warnings: plan.warnings.some((warning) => warning.startsWith("Wall lengths were set"))
      ? plan.warnings
      : [...plan.warnings, "Wall lengths were set from the dimension text on the plan."],
  };
}
