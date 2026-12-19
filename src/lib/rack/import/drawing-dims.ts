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
  const spacingCandidates = measurements.filter(
    (m) => m.inches >= 18 && m.inches <= 96 && !/'/.test(m.raw),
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
        if (gap > Math.max(36, medianGap * 2.2)) {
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
      return frameHeights.some((height) => height >= total && height - total <= 48);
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
    ): ExtractedMeasurement | null => {
      let best: ExtractedMeasurement | null = null;
      let bestDistance = Infinity;
      for (const measurement of measurements) {
        if (assigned.has(measurement) || !accept(measurement)) continue;
        const distance = Math.hypot(measurement.x - centerX, measurement.y - centerY);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = measurement;
        }
      }
      return best;
    };
    const frameCallout = nearest((m) => m.inches >= 120 && m.inches <= 360);
    const frameHeightIn =
      frameCallout?.inches ??
      frameHeights.find((height) => height >= total && height - total <= 48) ??
      frameHeights[index] ??
      frameHeights[0] ??
      null;
    if (frameCallout) assigned.add(frameCallout);
    const beamCallout =
      nearest((m) => m.inches >= 48 && m.inches <= 168 && /'|ft/.test(m.raw)) ??
      nearest((m) => m.inches >= 48 && m.inches <= 168);
    if (beamCallout) assigned.add(beamCallout);
    const depthCallout = nearest(
      (m) => m.inches >= 36 && m.inches <= 60 && !/'/.test(m.raw),
    );
    if (depthCallout) assigned.add(depthCallout);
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

  return {
    measurements,
    elevations,
    unassigned: measurements.filter((m) => !assigned.has(m)),
  };
}
