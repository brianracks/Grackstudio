import type { PlanFootprint } from "./import/plan-footprint.ts";
import type { PlanRowsDetection } from "./import/plan-rows.ts";
import type { SrcText } from "./import/types.ts";
import type { PlanPoint } from "./types.ts";

/**
 * Turn raster row/footprint detection into floor-plan feet.
 *
 * Scale comes from the drawing itself, in order of trust:
 *   1. a plan scale note ("SCALE: 1/8\" = 1'") on a PDF, where the
 *      raster's pixels-per-point is known;
 *   2. an overall building dimension label (99'-6", 138'-9") that matches
 *      the flood-filled footprint within a few percent;
 *   3. the detected bay pitch against the beam length read from the
 *      elevation (8'-0" bay = 96").
 * Every rack row keeps the drawing's position and orientation, so the
 * floor plan matches the uploaded sheet instead of a default stack.
 */

export interface DigitizedRowPlacement {
  label: string;
  double: boolean;
  bays: number;
  /** Row center in floor-plan feet from the footprint's top-left corner. */
  xFt: number;
  yFt: number;
  /** 0 for horizontal rows, 90 for vertical rows (as drawn). */
  rotation: number;
}

export interface DigitizedPlanLayout {
  facility: {
    widthFt: number;
    lengthFt: number;
    outline?: PlanPoint[];
    /** Aisle width read from repeated plan labels (60" = 5 ft), when found. */
    aisleWidthFt?: number;
  };
  placements: DigitizedRowPlacement[];
  ftPerPx: number;
  scaleSource: "paper-scale" | "dimensions" | "bay-pitch" | "row-spacing";
  /** Non-fatal problems the review screen must show, never swallow. */
  warnings: string[];
}

interface ScaleNote {
  paperInchesPerFoot: number;
  x: number;
  y: number;
  text: string;
}

/** Group positioned words into rough OCR/PDF text lines. */
function textLines(texts: SrcText[]): Array<{ text: string; x: number; y: number }> {
  const sorted = [...texts].sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: Array<{ text: string; x: number; y: number; tokens: SrcText[] }> = [];
  for (const text of sorted) {
    const line = lines.find((entry) => Math.abs(entry.y - text.y) <= 12);
    if (line) {
      line.tokens.push(text);
      line.y = (line.y * (line.tokens.length - 1) + text.y) / line.tokens.length;
    } else {
      lines.push({ text: "", x: text.x, y: text.y, tokens: [text] });
    }
  }
  return lines.map((line) => {
    const tokens = [...line.tokens].sort((a, b) => a.x - b.x);
    return {
      text: tokens.map((token) => token.text).join(" "),
      x: tokens.reduce((sum, token) => sum + token.x, 0) / tokens.length,
      y: line.y,
    };
  });
}

export function findPlanScaleNotes(texts: SrcText[]): ScaleNote[] {
  const notes: ScaleNote[] = [];
  const normalize = (value: string) =>
    value.replace(/[”″]/g, '"').replace(/[’′]/g, "'");
  // "SCALE: 1/8\" = 1'" — OCR often drops the equals and quotes.
  const pattern =
    /scale\s*[:.]?\s*(?:(\d+)\s*\/\s*(\d+)|(\d+(?:\.\d+)?))\s*["”]?\s*(?:=\s*)?1\s*['’]/i;
  for (const line of textLines(texts)) {
    const text = normalize(line.text);
    const match = pattern.exec(text);
    if (!match) continue;
    const value = match[1] && match[2] ? Number(match[1]) / Number(match[2]) : Number(match[3]);
    if (!Number.isFinite(value) || value <= 0) continue;
    notes.push({ paperInchesPerFoot: value, x: line.x, y: line.y, text: text.trim() });
  }
  if (notes.length === 0) {
    // No "SCALE:" word read — fall back to a bare fraction token.
    const fraction = /(?:^|\s)(\d+)\s*\/\s*(\d+)\s*["”]?\s*(?:=\s*)?1\s*['’]/;
    for (const text of texts) {
      const value = normalize(text.text);
      const match = fraction.exec(value);
      if (!match) continue;
      const paper = Number(match[1]) / Number(match[2]);
      if (!Number.isFinite(paper) || paper <= 0) continue;
      notes.push({ paperInchesPerFoot: paper, x: text.x, y: text.y, text: value.trim() });
    }
  }
  return notes;
}

function nearestMeasurement(measurements: number[], target: number, tolerance: number): number | null {
  let best: number | null = null;
  let bestDiff = Infinity;
  for (const value of measurements) {
    const diff = Math.abs(value - target);
    if (diff <= target * tolerance && diff < bestDiff) {
      best = value;
      bestDiff = diff;
    }
  }
  return best;
}

/**
 * Aisle width from repeated inch labels on the plan ("60 \"" between
 * every pair of rows). The modal inch value in a plausible aisle range
 * with at least three labels wins.
 */
export function findAisleWidthFt(texts: SrcText[]): number | null {
  const counts = new Map<number, number>();
  for (const text of texts) {
    const match = /^(\d+(?:\.\d+)?)\s*["”″]$/.exec(text.text.trim());
    if (!match) continue;
    const inches = Number(match[1]);
    if (inches < 36 || inches > 180) continue;
    counts.set(inches, (counts.get(inches) ?? 0) + 1);
  }
  let best: number | null = null;
  let bestCount = 2;
  for (const [inches, count] of counts) {
    if (count > bestCount) {
      best = inches;
      bestCount = count;
    }
  }
  return best == null ? null : best / 12;
}

export function buildDigitizedPlanLayout(input: {
  detection: PlanRowsDetection;
  footprint: PlanFootprint;
  texts: SrcText[];
  /** Pixels per PDF point when the upload was a PDF; null for photos. */
  rasterScale?: number | null;
  /** Beam length from the elevation spec, or the group default, in inches. */
  beamLengthIn?: number | null;
  /** Dimension values in feet parsed from the sheet (plan/label dimensions). */
  dimensionFeet?: number[];
}): DigitizedPlanLayout | null {
  const { detection, footprint } = input;
  const widthPx = footprint.right - footprint.left + 1;
  const heightPx = footprint.bottom - footprint.top + 2;
  if (!(widthPx > 0) || !(heightPx > 0)) return null;

  const center = {
    x: (footprint.left + footprint.right) / 2,
    y: (footprint.top + footprint.bottom) / 2,
  };
  let ftPerPx: number | null = null;
  let scaleSource: DigitizedPlanLayout["scaleSource"] = "bay-pitch";

  if (input.rasterScale && input.rasterScale > 0) {
    const notes = findPlanScaleNotes(input.texts);
    const nearest = [...notes].sort(
      (a, b) => Math.hypot(a.x - center.x, a.y - center.y) - Math.hypot(b.x - center.x, b.y - center.y),
    )[0];
    if (nearest) {
      const pxPerPaperInch = 72 * input.rasterScale;
      const candidate = 1 / (nearest.paperInchesPerFoot * pxPerPaperInch);
      if (candidate > 0.005 && candidate < 1) {
        ftPerPx = candidate;
        scaleSource = "paper-scale";
      }
    }
  }

  const aisleWidthFt = findAisleWidthFt(input.texts);
  if (ftPerPx == null && aisleWidthFt != null && detection.placements.length >= 3) {
    // Row-spacing scale: adjacent row centres across the plan are one
    // row depth + one labelled aisle apart. CAD sheets are not always
    // drawn isotropically — on Brian's rev3 the bay pitch along a row
    // is stretched ~12% against the building, while row spacing
    // across the plan matches the dimension labels.
    const frameDepthFt = 3.5;
    const depthOf = (double: boolean) => (double ? 2 * frameDepthFt + 1 : frameDepthFt);
    const across = detection.placements
      .map((placement) => ({
        center:
          detection.orientation === "vertical"
            ? placement.x + placement.width / 2
            : placement.y + placement.height / 2,
        double: placement.double,
      }))
      .sort((a, b) => a.center - b.center);
    const candidates: number[] = [];
    for (let i = 1; i < across.length; i++) {
      const diffPx = across[i].center - across[i - 1].center;
      if (diffPx < 10) continue;
      const expectedFt =
        (depthOf(across[i].double) + depthOf(across[i - 1].double)) / 2 + aisleWidthFt;
      candidates.push(expectedFt / diffPx);
    }
    if (candidates.length >= 2) {
      candidates.sort((a, b) => a - b);
      const median = candidates[Math.floor(candidates.length / 2)];
      const beam = input.beamLengthIn && input.beamLengthIn > 0 ? input.beamLengthIn : 96;
      const pitchScale = detection.pitchPx > 0 ? beam / 12 / detection.pitchPx : null;
      if (pitchScale == null || (median > pitchScale * 0.6 && median < pitchScale * 1.6)) {
        ftPerPx = median;
        scaleSource = "row-spacing";
      }
    }
  }
  if (ftPerPx == null) {
    const beam = input.beamLengthIn && input.beamLengthIn > 0 ? input.beamLengthIn : 96;
    if (detection.pitchPx > 0) {
      ftPerPx = beam / 12 / detection.pitchPx;
    }
  }
  if (ftPerPx == null) return null;

  if (
    scaleSource === "bay-pitch" &&
    input.dimensionFeet &&
    input.dimensionFeet.length > 0
  ) {
    const widthGuess = widthPx * ftPerPx;
    const heightGuess = heightPx * ftPerPx;
    const widthLabel = nearestMeasurement(input.dimensionFeet, widthGuess, 0.1);
    const heightLabel = nearestMeasurement(input.dimensionFeet, heightGuess, 0.1);
    if (widthLabel != null && heightLabel != null && widthLabel !== heightLabel) {
      const calibrated = (widthLabel + heightLabel) / (widthPx + heightPx);
      if (calibrated > ftPerPx * 0.8 && calibrated < ftPerPx * 1.25) {
        ftPerPx = calibrated;
        scaleSource = "dimensions";
      }
    } else if (widthLabel != null && Math.abs(widthLabel / widthGuess - 1) <= 0.08) {
      ftPerPx = widthLabel / widthPx;
      scaleSource = "dimensions";
    } else if (heightLabel != null && Math.abs(heightLabel / heightGuess - 1) <= 0.08) {
      ftPerPx = heightLabel / heightPx;
      scaleSource = "dimensions";
    }
  }

  const round = (value: number) => Math.round(value * 100) / 100;
  let widthFt = round(widthPx * ftPerPx);
  let lengthFt = round(heightPx * ftPerPx);
  // Building dimensions land within a fraction of an inch of the
  // drawing's round figures; snap to the nearest 3 inches so the card
  // reads 99'-6" / 138'-9" instead of 99'-4.6".
  const snapQuarter = (value: number) => Math.round(value * 4) / 4;
  widthFt = snapQuarter(widthFt);
  lengthFt = snapQuarter(lengthFt);
  // When an overall dimension label (99'-6", 138'-9") agrees with the
  // measured footprint, use the labelled value for the building box so
  // the board shows the drawing's own dimensions.
  if (input.dimensionFeet && input.dimensionFeet.length > 0) {
    const candidates = [
      ...input.dimensionFeet,
      ...input.dimensionFeet.map((value) => value * 2),
    ];
    const widthLabel = nearestMeasurement(candidates, widthFt, 0.03);
    // 5% on length: CAD sheets drawn anisotropically stretch the
    // along-row axis a few percent against the labelled depth
    // (rev3 measures 99.25 ft against a 96'-0" label).
    const heightLabel = nearestMeasurement(candidates, lengthFt, 0.05);
    if (widthLabel != null) widthFt = round(widthLabel);
    if (heightLabel != null) lengthFt = round(heightLabel);
  }
  // Normalize the outline into the (possibly label-snapped) facility
  // box so no outline point falls outside the building it defines.
  const outlineScaleX = widthPx * ftPerPx > 0 ? widthFt / (widthPx * ftPerPx) : 1;
  const outlineScaleY = heightPx * ftPerPx > 0 ? lengthFt / (heightPx * ftPerPx) : 1;
  const outline = footprint.outline
    ? footprint.outline.map((point) => ({
        xFt: round((point.x - footprint.left) * ftPerPx * outlineScaleX),
        yFt: round((point.y - footprint.top) * ftPerPx * outlineScaleY),
      }))
    : undefined;

  const beamLengthFt = (input.beamLengthIn && input.beamLengthIn > 0 ? input.beamLengthIn : 96) / 12;
  const frameDepthFt = 3.5; // 42" frames — standard on these layouts
  const placements: DigitizedRowPlacement[] = detection.placements.map((placement) => {
    const lengthFt = placement.bays * beamLengthFt;
    // Anchor the row's start edge (top for vertical rows, left for
    // horizontal) at its drawn position and centre it across its
    // depth. Centre-anchoring along the row would push rows off the
    // wall they are drawn against whenever the sheet's along-row
    // scale is stretched (rev3 rows sit ~1 ft off the north wall;
    // centre-anchoring moved them ~3 ft south).
    const centerX =
      detection.orientation === "vertical"
        ? (placement.x + placement.width / 2 - footprint.left) * ftPerPx
        : (placement.x - footprint.left) * ftPerPx + lengthFt / 2;
    const centerY =
      detection.orientation === "vertical"
        ? (placement.y - footprint.top) * ftPerPx + lengthFt / 2
        : (placement.y + placement.height / 2 - footprint.top) * ftPerPx;
    // A double row's depth is its two frames plus the flue; single rows
    // use the frame depth. RowLayout stores the top-left of the
    // unrotated length × depth box, whose centre is the pivot point.
    const acrossFt =
      (detection.orientation === "vertical" ? placement.width : placement.height) * ftPerPx;
    const depthFt = placement.double
      ? Math.max(2 * frameDepthFt + 1, acrossFt)
      : frameDepthFt;
    return {
      label: placement.label,
      double: placement.double,
      bays: placement.bays,
      xFt: round(centerX - lengthFt / 2),
      yFt: round(centerY - depthFt / 2),
      rotation: detection.orientation === "vertical" ? 90 : 0,
    };
  });

  const warnings: string[] = [];
  const outside = placements.filter((placement) => {
    const rowLengthFt = placement.bays * beamLengthFt;
    const centerX = placement.xFt + rowLengthFt / 2;
    const centerY = placement.yFt + (placement.double ? 4 : 1.75);
    return centerX < -2 || centerX > widthFt + 2 || centerY < -2 || centerY > lengthFt + 2;
  }).length;
  if (outside > 0) {
    warnings.push(
      `${outside} detected row(s) fall outside the building footprint — check the plan before applying.`,
    );
  }
  return {
    facility: {
      widthFt,
      lengthFt,
      ...(outline ? { outline } : {}),
      ...(aisleWidthFt != null ? { aisleWidthFt } : {}),
    },
    placements,
    ftPerPx,
    scaleSource,
    warnings,
  };
}
