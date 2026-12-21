import { computeBom } from "./bom.ts";
import type { DigitizedPlanLayout } from "./digitizer-plan.ts";
import { colorForIndex, nextGroupId } from "./geometry.ts";
import type { PlanRowsDetection, PlanRowEntry } from "./import/plan-rows.ts";
import type {
  BomLine,
  ChainLinkFence,
  ConfigGroup,
  DigitizedSpecs,
  ManualBomLine,
  Manufacturer,
  SafetyElement,
} from "./types.ts";
import { MANUFACTURERS } from "./types.ts";

/**
 * Review model for digitized rows/bays and its mapping onto config
 * groups. One group cannot represent mixed single+double rows with
 * differing bays per row (a group has one numRows × baysPerRow ×
 * multiplicity), so each review row entry becomes its own group —
 * "Type A double", "Type A single 7-bay", ... — sharing the type's
 * frame/beam/level spec. The quantity preview runs the real BOM
 * computation on exactly the groups apply will insert, so the preview
 * totals and the BOM tab totals after applying are the same numbers.
 */

export interface DigitizerTypeReview {
  label: string;
  manufacturer?: string;
  frameHeightIn?: number;
  beamLengthIn?: number;
  frameDepthIn?: number;
  /** Beam elevations in inches, ascending. */
  beamLevelsIn: number[];
  rows: PlanRowEntry[];
}

/** Per-type spec read from an elevation callout ("TYPE A ... USED MECALUX"). */
export interface DigitizedTypeSpec {
  label: string;
  manufacturer?: string;
  frameHeightIn?: number;
  beamLengthIn?: number;
  frameDepthIn?: number;
  beamLevelsIn: number[];
}

function normalizeLabel(label: string): string {
  const bare = label.replace(/^type\s+/i, "").trim().toUpperCase();
  // OCR glyph confusion: a cell "B" read as "3" must still match the
  // Type B elevation spec and placements.
  return bare === "3" ? "B" : bare;
}

/**
 * Merge detected rows with per-type elevation specs (matched by type
 * letter, then by order for anything unmatched) and the single-spec
 * fallback. The result is the editable review state.
 */
export function reviewFromDetection(
  detection: PlanRowsDetection,
  typeSpecs: DigitizedTypeSpec[],
  fallback?: DigitizedSpecs | null,
): DigitizerTypeReview[] {
  const unmatchedSpecs = [...typeSpecs];
  return detection.types.map((type, index) => {
    const matchIndex = unmatchedSpecs.findIndex(
      (spec) => normalizeLabel(spec.label) === normalizeLabel(type.label),
    );
    const spec =
      matchIndex >= 0
        ? unmatchedSpecs.splice(matchIndex, 1)[0]
        : unmatchedSpecs.length > 0 && detection.types.length === typeSpecs.length
          ? unmatchedSpecs.splice(0, 1)[0]
          : undefined;
    const useFallback = !spec && (index === 0 || typeSpecs.length === 0);
    return {
      label: type.label,
      manufacturer: spec?.manufacturer ?? (useFallback ? fallback?.manufacturer : undefined),
      frameHeightIn: spec?.frameHeightIn ?? (useFallback ? fallback?.uprightHeight : undefined),
      beamLengthIn: spec?.beamLengthIn ?? (useFallback ? fallback?.beamLength : undefined),
      frameDepthIn: spec?.frameDepthIn ?? (useFallback ? fallback?.uprightDepth : undefined),
      beamLevelsIn:
        spec && spec.beamLevelsIn.length > 0
          ? [...spec.beamLevelsIn]
          : useFallback && fallback?.beamLevels
            ? fallback.beamLevels.map((level) => level.height)
            : [],
      rows: type.rows.map((row) => ({ ...row })),
    };
  });
}

/** A blank editable type for manual row entry when detection found nothing. */
export function manualTypeReview(
  label: string,
  spec?: DigitizedTypeSpec | null,
  fallback?: DigitizedSpecs | null,
): DigitizerTypeReview {
  return {
    label,
    manufacturer: spec?.manufacturer ?? fallback?.manufacturer,
    frameHeightIn: spec?.frameHeightIn ?? fallback?.uprightHeight,
    beamLengthIn: spec?.beamLengthIn ?? fallback?.beamLength,
    frameDepthIn: spec?.frameDepthIn ?? fallback?.uprightDepth,
    beamLevelsIn:
      spec && spec.beamLevelsIn.length > 0
        ? [...spec.beamLevelsIn]
        : (fallback?.beamLevels?.map((level) => level.height) ?? []),
    rows: [{ double: true, bays: 5, count: 1 }],
  };
}

export function bayFacesOf(rows: PlanRowEntry[]): number {
  return rows.reduce((sum, row) => sum + row.count * row.bays * (row.double ? 2 : 1), 0);
}

function clampInt(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function manufacturerOf(name: string | undefined, template: ConfigGroup): Manufacturer {
  if (name && MANUFACTURERS.some((m) => m.value === name)) return name as Manufacturer;
  if (name) return "Custom";
  return template.manufacturer;
}

/**
 * Build the config groups a review state will insert. Pricing, decking,
 * protectors, spacer, capacity, and colors come from the template group
 * (the active group) unless the sheet named a spec; row layouts stack
 * below `startYFt` with aisle spacing so applied rows do not overlap.
 */
export function buildDigitizedGroups(
  types: DigitizerTypeReview[],
  template: ConfigGroup,
  options: {
    existingGroups: ConfigGroup[];
    aisleFt: number;
    startYFt: number;
    /** Drawing positions/orientations from the uploaded sheet, when detected. */
    plan?: DigitizedPlanLayout | null;
  },
): ConfigGroup[] {
  const groups: ConfigGroup[] = [];
  const taken = [...options.existingGroups];
  let cursorY = options.startYFt;
  // Placement matching survives review edits in tiers: exact
  // label+double+bays first, then same label+double with closest bays,
  // then same double, then any remaining placement. An edited count
  // must not orphan its row back to the generic stack.
  const placementPool = [...(options.plan?.placements ?? [])];
  const takePlacement = (label: string, double: boolean, bays: number) => {
    const tiers: Array<(p: (typeof placementPool)[number]) => boolean> = [
      (p) => normalizeLabel(p.label) === normalizeLabel(label) && p.double === double && p.bays === bays,
      (p) => normalizeLabel(p.label) === normalizeLabel(label) && p.double === double,
      (p) => p.double === double,
      () => true,
    ];
    for (const tier of tiers) {
      let bestIndex = -1;
      let bestDiff = Infinity;
      placementPool.forEach((placement, index) => {
        if (!tier(placement)) return;
        const diff = Math.abs(placement.bays - bays);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestIndex = index;
        }
      });
      if (bestIndex >= 0) return placementPool.splice(bestIndex, 1)[0];
    }
    return null;
  };
  types.forEach((type, typeIndex) => {
    const label = type.label.trim() || `Type ${typeIndex + 1}`;
    const frameHeight = clampInt(type.frameHeightIn ?? template.uprightHeight, 48, 360, template.uprightHeight);
    const frameDepth = clampInt(type.frameDepthIn ?? template.uprightDepth, 24, 72, template.uprightDepth);
    const beamLength = clampInt(type.beamLengthIn ?? template.beamLength, 36, 192, template.beamLength);
    const levels = [...new Set(type.beamLevelsIn.filter((h) => h > 0 && h < frameHeight))]
      .sort((a, b) => a - b)
      .slice(0, 12);
    const beamLevels = (levels.length > 0 ? levels : template.beamLevels.map((l) => l.height)).map(
      (height, i) => ({
        height,
        faceHeight: template.beamLevels[i]?.faceHeight ?? template.beamLevels[0]?.faceHeight ?? '5"',
        pinType: template.beamLevels[i]?.pinType ?? template.beamLevels[0]?.pinType ?? "4P",
        description: `Level ${i + 1}`,
      }),
    );
    const nameCounts = new Map<string, number>();
    for (const row of type.rows) {
      const base = `${label} ${row.double ? "double" : "single"}`;
      nameCounts.set(base, (nameCounts.get(base) ?? 0) + 1);
    }
    for (const row of type.rows) {
      const bays = clampInt(row.bays, 1, 60, 1);
      const count = clampInt(row.count, 1, 200, 1);
      const base = `${label} ${row.double ? "double" : "single"}`;
      const name = (nameCounts.get(base) ?? 0) > 1 ? `${base} ${bays}-bay` : base;
      const id = nextGroupId(taken);
      const depthFt =
        (row.double ? 2 : 1) * (frameDepth / 12) +
        (row.double ? (template.rowSpacerLength || 12) / 12 : 0);
      const rowLayouts = Array.from({ length: count }, (_, r) => {
        const placed = takePlacement(label, row.double, bays);
        if (placed) {
          return {
            id: `R${r + 1}`,
            xFt: placed.xFt,
            yFt: placed.yFt,
            rotation: placed.rotation,
          };
        }
        return {
          id: `R${r + 1}`,
          xFt: 15,
          yFt: cursorY + r * (depthFt + options.aisleFt),
          rotation: 0,
        };
      });
      cursorY += count * (depthFt + options.aisleFt);
      const group: ConfigGroup = {
        ...structuredClone(template),
        id,
        name,
        manufacturer: manufacturerOf(type.manufacturer, template),
        visibleInFloorPlan: true,
        colorAccent: colorForIndex(options.existingGroups.length + typeIndex),
        numRows: count,
        baysPerRow: bays,
        isDoubleRow: row.double,
        rowMultiplicity: row.double ? 2 : 1,
        uprightHeight: frameHeight,
        uprightDepth: frameDepth,
        beamLength,
        beamLevels: structuredClone(beamLevels),
        rowLayouts,
        bayOverrides: {},
      };
      groups.push(group);
      taken.push(group);
    }
  });
  return groups;
}

export interface DigitizedQuantities {
  lines: BomLine[];
  /** Estimated total for the digitized groups alone. */
  digitizedTotal: number;
  /** Component totals across the digitized groups. */
  totals: {
    uprightFrames: number;
    beams: number;
    decking: number;
    rowSpacers: number;
    anchors: number;
    columnProtectors: number;
    endProtectors: number;
  };
}

/**
 * Component quantities for the would-be groups, from the same BOM
 * computation the BOM tab uses — no duplicated math.
 */
export function digitizedQuantities(groups: ConfigGroup[]): DigitizedQuantities {
  const { lines, grandTotal } = computeBom(groups);
  const sum = (key: BomLine["partKey"]) =>
    lines.filter((line) => line.partKey === key).reduce((total, line) => total + line.qty, 0);
  return {
    lines,
    digitizedTotal: grandTotal,
    totals: {
      uprightFrames: sum("upright"),
      beams: sum("beam"),
      decking: sum("wireDeck"),
      rowSpacers: sum("rowSpacer"),
      anchors: sum("anchor"),
      columnProtectors: sum("columnProtector"),
      endProtectors: sum("endProtector"),
    },
  };
}

/** Resulting design BOM total after applying, for the chosen scope. */
export function resultingBomTotal(
  existingGroups: ConfigGroup[],
  digitizedGroups: ConfigGroup[],
  mode: "add" | "replace",
  safety: SafetyElement[],
  manual: ManualBomLine[],
  fences: ChainLinkFence[],
): number {
  const groups = mode === "replace" ? digitizedGroups : [...existingGroups, ...digitizedGroups];
  return computeBom(groups, safety, manual, fences).grandTotal;
}
