import type { ConfigGroup, Facility, SafetyElement } from "./types.ts";
import { DEFAULT_PART_NUMBERS, DEFAULT_UNIT_PRICES } from "./types.ts";

export const DEFAULT_FACILITY: Facility = {
  widthFt: 120,
  lengthFt: 100,
  aisleWidthFt: 12,
};

export const DEMO_SAFETY: SafetyElement[] = [];

/**
 * Fresh designs only. Saved `rackcraft-pro-v2` projects are merged back in
 * and are not replaced by this.
 *
 * One group, two single-row runs (rowMultiplicity 1, not back-to-back).
 * ensureRowLayouts spaces those runs by frame depth plus the 12 ft aisle.
 * Top beam is at 96", which is the highest elevation nudgeBeamLevel allows
 * (the frame height itself). The app does not model upright hole pitch.
 */
export const DEMO_GROUPS: ConfigGroup[] = [
  {
    id: "A1",
    name: "A1",
    manufacturer: "UMH",
    visibleInFloorPlan: true,
    colorAccent: "#2d8a4e",
    numRows: 2,
    baysPerRow: 2,
    isDoubleRow: false,
    rowMultiplicity: 1,
    rowSpacerLength: 12,
    uprightHeight: 96,
    uprightDepth: 42,
    basePlate: '5"x8" (4 holes)',
    uprightColor: "#1b6b38",
    beamLength: 96,
    beamCapacity: 5000,
    beamColor: "#e65100",
    deckingType: "Wire Decking",
    hasColumnProtectors: true,
    hasEndProtectors: false,
    rowLayouts: [],
    beamLevels: [
      { height: 48, faceHeight: '4"', pinType: "4P", description: "Level 1" },
      { height: 96, faceHeight: '4"', pinType: "4P", description: "Level 2" },
    ],
    partNumbers: { ...DEFAULT_PART_NUMBERS, upright: "UP-96-42", beam: "BM-96-40" },
    unitPrices: { ...DEFAULT_UNIT_PRICES },
  },
];
