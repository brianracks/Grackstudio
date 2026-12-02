function isEvenInch(n: number): boolean {
  return Math.abs(n / 2 - Math.round(n / 2)) < 1e-6;
}

/** Even inch closest to `n`. Halfway cases round away from zero (51 → 52). */
function nearestEven(n: number): number {
  return Math.round(n / 2) * 2;
}

/**
 * Keep `target` even and inside [lo, hi] when an even inch exists there.
 * If the window contains no even inch, return the even inch closest to it.
 */
function clampEven(target: number, lo: number, hi: number): number {
  if (!(hi >= lo)) return nearestEven(target);
  const clamped = Math.min(hi, Math.max(lo, target));
  const nearest = nearestEven(clamped);
  if (nearest >= lo && nearest <= hi) return nearest;
  const down = Math.floor(clamped / 2) * 2;
  const up = down + 2;
  const inside = [down, up].filter((n) => n >= lo && n <= hi);
  if (inside.length > 0) {
    return inside.reduce((best, n) => (Math.abs(n - clamped) < Math.abs(best - clamped) ? n : best));
  }
  return Math.abs(clamped - down) <= Math.abs(up - clamped) ? down : up;
}

/**
 * Beam elevations are whole even inches.
 * A 2" step off an odd value snaps to the next even inch in that direction
 * (49 + → 50, 49 − → 48). Larger moves, drags, and typed values snap to the
 * nearest even inch. The result stays even after the 6" clearance / frame-top clamp.
 */
export function evenBeamHeight(current: number, desired: number, lo: number, hi: number): number {
  const dir = desired > current ? 1 : desired < current ? -1 : 0;
  let target: number;
  if (dir !== 0 && !isEvenInch(current) && Math.abs(desired - current) <= 2) {
    target = dir > 0 ? Math.ceil(current / 2) * 2 : Math.floor(current / 2) * 2;
  } else {
    target = nearestEven(desired);
  }
  return clampEven(target, lo, hi);
}
