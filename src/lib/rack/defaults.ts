import type { ConfigGroup, Facility, SafetyElement } from "./types";
import { DEFAULT_PART_NUMBERS, DEFAULT_UNIT_PRICES } from "./types";

export const DEFAULT_FACILITY: Facility = {
  widthFt: 120,
  lengthFt: 100,
  aisleWidthFt: 12,
};

export const DEMO_SAFETY: SafetyElement[] = [];

export const DEMO_GROUPS: ConfigGroup[] = [
  {
    id: "G1",
    name: "Standard 12' Bays",
    manufacturer: "UMH",
    visibleInFloorPlan: true,
    colorAccent: "#2d8a4e",
    numRows: 4,
    baysPerRow: 8,
    isDoubleRow: true,
    rowMultiplicity: 2,
    rowSpacerLength: 12,
    uprightHeight: 192,
    uprightDepth: 42,
    basePlate: '5"x8" (4 holes)',
    uprightColor: "#1b6b38",
    beamLength: 144,
    beamCapacity: 5000,
    beamColor: "#e65100",
    deckingType: "Wire Decking",
    hasColumnProtectors: true,
    hasEndProtectors: true,
    rowLayouts: [],
    beamLevels: [
      { height: 78, faceHeight: '5.5"', pinType: "4P", description: "Level 1" },
      { height: 140, faceHeight: '5"', pinType: "4P", description: "Level 2" },
    ],
    partNumbers: { ...DEFAULT_PART_NUMBERS, upright: "UP-192-42-GREEN", beam: "BM-144-55-ORANGE" },
    unitPrices: { ...DEFAULT_UNIT_PRICES },
  },
  {
    id: "G2",
    name: "High Clearance 12' Bays",
    manufacturer: "Nucor",
    visibleInFloorPlan: true,
    colorAccent: "#2563eb",
    numRows: 2,
    baysPerRow: 6,
    isDoubleRow: true,
    rowMultiplicity: 2,
    rowSpacerLength: 12,
    uprightHeight: 192,
    uprightDepth: 42,
    basePlate: '5"x8" (4 holes)',
    uprightColor: "#163569",
    beamLength: 144,
    beamCapacity: 6000,
    beamColor: "#e65100",
    deckingType: "Wire Decking",
    hasColumnProtectors: false,
    hasEndProtectors: true,
    rowLayouts: [],
    beamLevels: [
      { height: 84, faceHeight: '5.5"', pinType: "4P", description: "Level 1" },
      { height: 146, faceHeight: '5"', pinType: "4P", description: "Level 2" },
    ],
    partNumbers: { ...DEFAULT_PART_NUMBERS, upright: "UP-192-42-NUC", beam: "BM-144-55-NUC" },
    unitPrices: { ...DEFAULT_UNIT_PRICES, upright: 195, beam: 52 },
  },
];
