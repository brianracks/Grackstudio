import { extractMeasurements, type ExtractedMeasurement } from "./measure.ts";
import type { SrcText } from "./types.ts";

/**
 * Interpret dimension strings on a rack layout drawing (PDF text layer or
 * OCR words, both with positions).
 *
 * Typical sheet (Brian's layouts): one or two rack elevations in a corner,
 * each with a frame-height callout (24'-0"), a beam-length callout (8'-0"),
 * a frame-depth callout (42"), and a vertical column of level-spacing
 * dimensions (64", 64", 52", 52", 24") whose cumulative sum approaches the
 * frame height. Plan dimensions elsewhere on the sheet are reported but not
 * forced into the spec.
 *
 * Everything here is a proposal for review-before-apply, never auto-applied.
 */

export interface ElevationProposal {
  frameHeightIn: number | null;
  beamLengthIn: number | null;
  frameDepthIn: number | null;
  /** Level spacing dimensions top-to-bottom as drawn. */
  levelSpacingsIn: number[];
  /** Cumulative beam elevations from the floor, ascending. */
  beamElevationsIn: number[];
  /** Mean x of the level-spacing column, in source text coordinates. */
  x: number;
  /** Mean y of the level-spacing column, in source text coordinates. */
  y: number;
}

export interface DrawingDimensionAnalysis {
  measurements: ExtractedMeasurement[];
  elevations: ElevationProposal[];
  /** Dimension strings not assigned to an elevation (plan dims etc.). */
  unassigned: ExtractedMeasurement[];
}

function unique(values: number[]): number[] {
  return [...new Set(values)];
}

export function analyzeDrawingDimensions(texts: SrcText[]): DrawingDimensionAnalysis {
  const measurements = extractMeasurements(texts);
  const assigned = new Set<ExtractedMeasurement>();

  // Level-spacing columns: inch dimensions sharing roughly the same x.
  // A sheet can stack two elevation chains on the same x (Type A above
  // Type B), so each column is also split wherever the gap between
  // consecutive labels is much larger than the spacing itself.
  // Up to 180": a front elevation's floor-to-first-beam dimension
  // (126" on Brian's sheets) is a level spacing, not a plan dimension.
  const spacingCandidates = measurements.filter(
    (m) => m.inches >= 18 && m.inches <= 180 && !/'/.test(m.raw),
  );
  const columns: ExtractedMeasurement[][] = [];
  for (const candidate of spacingCandidates) {
    const column = columns.find(
      (existing) => Math.abs(existing[0].x - candidate.x) <= 30,
    );
    if (column) column.push(candidate);
    else columns.push([candidate]);
  }
  const chains: ExtractedMeasurement[][] = [];
  for (const column of columns) {
    const sorted = [...column].sort((a, b) => a.y - b.y);
    let chain: ExtractedMeasurement[] = [];
    let gaps: number[] = [];
    for (const measurement of sorted) {
      const prev = chain[chain.length - 1];
      if (prev) {
        const gap = Math.abs(measurement.y - prev.y);
        const medianGap =
          gaps.length > 0
            ? [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)]
            : gap;
        // A new chain starts on a clear vertical break (a second
        // elevation below the first on the same dimension line).
        // Absolute cap too: with no prior gaps the median is the gap
        // itself, which let a plan aisle label (60" at the top of the
        // sheet) chain onto an elevation depth callout far below and
        // invent a bogus third elevation.
        if (gap > 240 || gap > Math.max(36, medianGap * 2.2)) {
          if (chain.length > 0) chains.push(chain);
          chain = [];
          gaps = [];
        } else {
          gaps.push(gap);
        }
      }
      chain.push(measurement);
    }
    if (chain.length > 0) chains.push(chain);
  }
  const frameHeights = unique(
    measurements.filter((m) => m.inches >= 120 && m.inches <= 360).map((m) => m.inches),
  ).sort((a, b) => b - a);
  const spacingColumns = chains
    .filter((chain) => {
      if (chain.length < 2) return false;
      if (chain.length >= 3) return true;
      const total = chain.reduce((sum, m) => sum + m.inches, 0);
      // Two-label front-elevation chain (126" to first beam, 76" to
      // the next): total sits well below the frame top, unlike a
      // bracing panel-point chain that nearly reaches it.
      const frontChain =
        Math.max(...chain.map((m) => m.inches)) >= 90 &&
        frameHeights.some((height) => total < height);
      return (
        frontChain ||
        frameHeights.some((height) => height >= total && height - total <= 48)
      );
    })
    .sort(
      (a, b) =>
        a[0].x - b[0].x ||
        a.reduce((sum, m) => sum + m.y, 0) / a.length - b.reduce((sum, m) => sum + m.y, 0) / b.length,
    );

  // Spacing labels belong to their chains, not to frame/beam/depth callouts.
  for (const chain of spacingColumns) {
    for (const measurement of chain) assigned.add(measurement);
  }

  const elevations: ElevationProposal[] = spacingColumns.map((column, index) => {
    const spacings = column.map((m) => m.inches);
    const total = spacings.reduce((sum, value) => sum + value, 0);
    const centerX = column.reduce((sum, m) => sum + m.x, 0) / column.length;
    const centerY = column.reduce((sum, m) => sum + m.y, 0) / column.length;
    // Callouts for one elevation sit beside and above its spacing chain.
    // Pick the nearest unassigned candidate of each kind to the chain
    // center so stacked elevations get their own frame/beam/depth.
    const nearest = (
      accept: (m: ExtractedMeasurement) => boolean,
      xWeight = 1,
    ): ExtractedMeasurement | null => {
      let best: ExtractedMeasurement | null = null;
      let bestDistance = Infinity;
      for (const measurement of measurements) {
        if (assigned.has(measurement) || !accept(measurement)) continue;
        const distance = Math.hypot(
          (measurement.x - centerX) * xWeight,
          measurement.y - centerY,
        );
        if (distance < bestDistance) {
          bestDistance = distance;
          best = measurement;
        }
      }
      return best;
    };
    // Elevations sit side by side, so horizontal distance decides
    // which frame/beam callout belongs to a chain; plain Euclidean
    // distance let Type A's front chain steal Type B's 20' frame
    // callout because it sat a few points closer vertically.
    const frameCallout = nearest((m) => m.inches >= 120 && m.inches <= 360, 3);
    const frameHeightIn =
      frameCallout?.inches ??
      frameHeights.find((height) => height >= total && height - total <= 48) ??
      frameHeights[index] ??
      frameHeights[0] ??
      null;
    // Callouts are not consumed: the side (bracing) and front (beam
    // level) chains of one elevation share frame/beam/depth callouts,
    // and two elevations can share a frame height.
    const beamCallout =
      nearest((m) => m.inches >= 48 && m.inches <= 168 && /'|ft/.test(m.raw), 3) ??
      nearest((m) => m.inches >= 48 && m.inches <= 168);

    // A value repeated all over the plan (60" aisle labels) is not a
    // frame depth, however close one instance sits to the chain.
    const valueCounts = new Map<number, number>();
    for (const m of measurements) valueCounts.set(m.inches, (valueCounts.get(m.inches) ?? 0) + 1);
    const depthCallout = nearest(
      (m) =>
        m.inches >= 36 &&
        m.inches <= 60 &&
        !/'/.test(m.raw) &&
        (valueCounts.get(m.inches) ?? 0) < 4,
    );
    const beamLengthIn = beamCallout?.inches ?? null;
    const frameDepthIn = depthCallout?.inches ?? null;
    const beamElevationsIn: number[] = [];
    let cumulative = 0;
    for (const spacing of [...spacings].reverse()) {
      cumulative += spacing;
      if (frameHeightIn == null || cumulative < frameHeightIn) {
        beamElevationsIn.push(cumulative);
      }
    }
    return {
      x: centerX,
      y: centerY,
      frameHeightIn,
      beamLengthIn,
      frameDepthIn,
      levelSpacingsIn: spacings,
      beamElevationsIn,
    };
  });

  // One elevation can produce two chains: the side frame's bracing
  // panel points (64/64/52/52/24/24) and the front elevation's beam
  // levels (126 + 76). They share frame/beam callouts; keep the front
  // chain — its spacings are the beam elevations actually drawn —
  // instead of reporting panel points as beam levels.
  // A front chain is exactly two labels (floor-to-first-beam, then
  // beam-to-beam); a 3+ label chain is a side/panel chain even when
  // one spacing reaches 90".
  const isFront = (e: ElevationProposal) =>
    e.levelSpacingsIn.length === 2 &&
    Math.max(...e.levelSpacingsIn, 0) >= 90;
  // Pair each front chain with its side (panel-point) chain when they
  // are mutual nearest neighbours horizontally: frame/beam/depth come
  // from the side chain (its callouts are unambiguous), beam levels
  // from the front chain (the levels actually drawn).
  const paired = new Set<ElevationProposal>();
  const combined: ElevationProposal[] = [];
  for (const front of elevations.filter(isFront)) {
    const panels = elevations.filter((e) => !isFront(e) && !paired.has(e));
    if (panels.length === 0) break;
    const panel = panels.reduce((best, e) =>
      Math.abs(e.x - front.x) < Math.abs(best.x - front.x) ? e : best,
    );
    const fronts = elevations.filter(isFront);
    const panelsNearestFront = fronts.reduce((best, e) =>
      Math.abs(e.x - panel.x) < Math.abs(best.x - panel.x) ? e : best,
    );
    if (panelsNearestFront !== front) continue;
    paired.add(panel);
    paired.add(front);
    const frameHeightIn = panel.frameHeightIn ?? front.frameHeightIn;
    combined.push({
      x: panel.x,
      y: front.y,
      frameHeightIn,
      beamLengthIn: panel.beamLengthIn ?? front.beamLengthIn,
      frameDepthIn: panel.frameDepthIn ?? front.frameDepthIn,
      levelSpacingsIn: front.levelSpacingsIn,
      beamElevationsIn: front.beamElevationsIn.filter(
        (level) => frameHeightIn == null || level < frameHeightIn,
      ),
    });
  }
  const merged: ElevationProposal[] = [...combined];
  for (const elevation of elevations) {
    if (paired.has(elevation)) continue;
    const twin = merged.find(
      (other) =>
        other.frameHeightIn != null &&
        other.frameHeightIn === elevation.frameHeightIn &&
        other.beamLengthIn === elevation.beamLengthIn &&
        // Side and front chains sit at different x; two chains on the
        // same dimension line are two stacked elevations, not twins.
        Math.abs(other.x - elevation.x) > 60,
    );
    if (!twin) {
      merged.push(elevation);
      continue;
    }
    const frontScore = (e: ElevationProposal) => (isFront(e) ? 1 : 0);
    if (frontScore(elevation) > frontScore(twin)) {
      merged[merged.indexOf(twin)] = elevation;
    }
  }

  merged.sort((a, b) => a.x - b.x || a.y - b.y);
  return {
    measurements,
    elevations: merged,
    unassigned: measurements.filter((m) => !assigned.has(m)),
  };
}
