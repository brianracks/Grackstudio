export type Manufacturer =
  | "UMH"
  | "Nucor"
  | "Mecalux"
  | "Hannibal"
  | "Ridg-U-Rak"
  | "Unarco"
  | "Custom";

export type DeckingType =
  | "Wire Decking"
  | "Pallet Supports"
  | "Wood Decking"
  | "ProDeck (Punched Steel)"
  | "Open";

export type TabId = "elevation" | "floorplan" | "3d" | "bom" | "ocr";

export type RowMultiplicity = 1 | 2 | 3 | 4;

export type MeasurementsMode = "selected" | "all" | "off";

export type SafetyType = "guard_rail_single" | "guard_rail_double" | "bollard";

export interface BeamLevel {
  height: number;
  faceHeight: string;
  pinType: string;
  description: string;
}

/**
 * Per-bay override inside one row, keyed `"rowIndex:bayIndex"` on the group.
 * Missing fields fall back to the group defaults (beamLength / beamLevels),
 * so designs saved before per-bay editing load unchanged.
 */
export interface BayOverride {
  beamLength?: number;
  beamLevels?: BeamLevel[];
}

export interface RowLayout {
  id: string;
  xFt: number;
  yFt: number;
  rotation: number;
}

/** A 90° corner after `afterSection` sections. +90 is clockwise on the plan. */
export interface RailTurn {
  afterSection: number;
  deltaDeg: 90 | -90;
}

export interface SafetyElement {
  id: string;
  type: SafetyType;
  xFt: number;
  yFt: number;
  rotation: number;
  sectionLengthFt: number;
  numSections: number;
  /** Missing on rails saved before corners existed. */
  turns?: RailTurn[];
}

export type FloorPlanItem =
  | { type: "rack"; groupIndex: number; rowIndex: number }
  | { type: "safety"; safetyIndex: number }
  | { type: "feature"; featureId: string }
  | { type: "wall"; wallId: string; segment: number }
  | { type: "fence"; fenceId: string; segment: number }
  | { type: "gate"; fenceId: string; gateId: string }
  | { type: "outline"; segment: number };

export type BuildingFeatureKind = "dock_door" | "man_door" | "column" | "elec_panel" | "fire_riser";

/** Opening named the way a door schedule writes it. */
export type ManDoorSize = "3-0-single" | "3-0-double" | "6-0-double" | "3-6-single";

/**
 * A building object drawn on the plan and in the studio.
 * `size` is feet for a dock door and an electrical panel, and inches for a column.
 */
export interface BuildingFeature {
  id: string;
  kind: BuildingFeatureKind;
  xFt: number;
  yFt: number;
  rotation: number;
  label: string;
  size: number;
  manDoor?: ManDoorSize;
}

export type PartKey =
  | "upright"
  | "beam"
  | "wireDeck"
  | "rowSpacer"
  | "anchor"
  | "safetyPin"
  | "columnProtector"
  | "endProtector";

export type PartCatalog = Record<PartKey, string>;
export type PriceCatalog = Record<PartKey, number>;

/** A unit price that belongs to one steel weight. Other sizes scale from it. */
export interface PriceAnchor {
  price: number;
  weightLb: number;
}

export interface ConfigGroup {
  id: string;
  name: string;
  manufacturer: Manufacturer;
  visibleInFloorPlan: boolean;
  colorAccent: string;
  numRows: number;
  baysPerRow: number;
  isDoubleRow: boolean;
  rowMultiplicity: RowMultiplicity;
  rowSpacerLength: number;
  uprightHeight: number;
  uprightDepth: number;
  basePlate: string;
  uprightColor: string;
  beamLength: number;
  beamCapacity: number;
  /** Pounds, when a spec sheet named an upright capacity. */
  uprightCapacityLb?: number;
  beamColor: string;
  deckingType: DeckingType;
  hasColumnProtectors: boolean;
  hasEndProtectors: boolean;
  rowLayouts: RowLayout[];
  beamLevels: BeamLevel[];
  /** Per-row, per-bay beam overrides. Missing on older designs. */
  bayOverrides?: Record<string, BayOverride>;
  partNumbers: PartCatalog;
  unitPrices: PriceCatalog;
  /** Set when a price is edited or aligned. Missing on designs saved before steel pricing. */
  priceAnchors?: Partial<Record<PartKey, PriceAnchor>>;
}

export interface PlanPoint {
  xFt: number;
  yFt: number;
}

/** An open run of interior wall, in the same feet as the floor plan. */
export interface InteriorWall {
  id: string;
  points: PlanPoint[];
}

/** A swing gate in a chain-link fence segment. Offset is the gate center,
 * in feet from the segment start; width is 4/6/8/10 ft (10 = double swing). */
export interface ChainLinkGate {
  id: string;
  segment: number;
  offsetFt: number;
  widthFt: number;
}

/** An open run of chain-link fence. Height is 4-12 ft; posts every <=10 ft. */
export interface ChainLinkFence {
  id: string;
  points: PlanPoint[];
  heightFt: number;
  gates?: ChainLinkGate[];
}

export interface Facility {
  widthFt: number;
  lengthFt: number;
  aisleWidthFt: number;
  /**
   * Closed exterior outline. Missing or null means the width × length rectangle.
   * Points sit inside that rectangle, which is the outline's bounding box.
   */
  outline?: PlanPoint[] | null;
  /**
   * Exterior edges that were deleted. Index i runs from corner i to the next
   * corner of the custom outline, or of the width × length rectangle when
   * there is no outline. The corners stay so the building size does not change.
   */
  omittedOutline?: number[];
  interiorWalls?: InteriorWall[];
  chainLinkFences?: ChainLinkFence[];
}

export interface PalletCapacity {
  activeGroup: number;
  visibleTotal: number;
  allTotal: number;
}

export interface ManualBomLine {
  id: string;
  description: string;
  partNo: string;
  unitPrice: number;
  qty: number;
}

export interface BomLine {
  groupId: string;
  groupName: string;
  type: string;
  description: string;
  partKey:
    | PartKey
    | "sgrPost"
    | "sgrRail"
    | "dgrPost"
    | "dgrRail"
    | "bollard"
    | "clFabric"
    | "clLinePost"
    | "clTerminalPost"
    | "clTopRail"
    | "clGate"
    | "clGatePost"
    | "clGateHardware"
    | "custom";
  partNo: string;
  qty: number;
  unitPrice: number;
  /** Steel in one piece, when this component is sized. */
  weightLb: number | null;
  lineTotal: number;
}

export interface DigitizedSpecs {
  manufacturer?: string;
  uprightHeight?: number;
  uprightDepth?: number;
  beamLength?: number;
  numRows?: number;
  baysPerRow?: number;
  isDoubleRow?: boolean;
  rowSpacerLength?: number;
  beamCapacity?: number;
  deckingType?: string;
  beamLevels?: Array<{
    height: number;
    faceHeight?: string;
    pinType?: string;
  }>;
  notes?: string;
}

export const MANUFACTURERS: { value: Manufacturer; label: string }[] = [
  { value: "UMH", label: "UMH (Universal)" },
  { value: "Nucor", label: "Nucor / Teardrop" },
  { value: "Mecalux", label: "Mecalux Interlake" },
  { value: "Hannibal", label: "Hannibal Industries" },
  { value: "Ridg-U-Rak", label: "Ridg-U-Rak" },
  { value: "Unarco", label: "Unarco" },
  { value: "Custom", label: "Custom / Other" },
];

export const DECKING_TYPES: DeckingType[] = [
  "Wire Decking",
  "ProDeck (Punched Steel)",
  "Pallet Supports",
  "Wood Decking",
  "Open",
];

export const BEAM_LENGTHS = [
  { value: 48, label: '48" (4 ft)' },
  { value: 72, label: '72" (6 ft)' },
  { value: 96, label: '96" (8 ft)' },
  { value: 108, label: '108" (9 ft)' },
  { value: 120, label: '120" (10 ft)' },
  { value: 144, label: '144" (12 ft)' },
  { value: 168, label: '168" (14 ft)' },
];

export const FRAME_DEPTHS = [
  { value: 24, label: '24" Deep' },
  { value: 30, label: '30" Deep' },
  { value: 36, label: '36" Deep' },
  { value: 42, label: '42" Deep (Std)' },
  { value: 48, label: '48" Deep' },
  { value: 54, label: '54" Deep' },
  { value: 60, label: '60" Deep' },
];

export const FLUE_GAPS = [6, 8, 10, 12, 18, 24];

export const FACE_HEIGHTS = ['3"', '3.5"', '4"', '4.5"', '5"', '5.5"', '6"'];
export const PIN_TYPES = ["3P", "4P", "5P"];

export const ROW_TYPES: { value: RowMultiplicity; label: string }[] = [
  { value: 1, label: "Single row" },
  { value: 2, label: "Double back-to-back" },
  { value: 3, label: "Triple row" },
  { value: 4, label: "Quadruple row" },
];

export const GROUP_COLORS = [
  "#2d8a4e",
  "#2563eb",
  "#0e7490",
  "#b45309",
  "#a855f7",
  "#ec4899",
  "#06b6d4",
  "#10b981",
] as const;

export const TABS: { id: TabId; label: string; short: string }[] = [
  { id: "elevation", label: "2D Elevation", short: "Elevation" },
  { id: "floorplan", label: "Floor Plan", short: "Plan" },
  { id: "3d", label: "3D Studio", short: "3D" },
  { id: "bom", label: "Quantities & BOM", short: "BOM" },
  { id: "ocr", label: "Spec Digitizer", short: "Digitizer" },
];

export const DEFAULT_PART_NUMBERS: PartCatalog = {
  upright: "UP-192-42",
  beam: "BM-144-55",
  wireDeck: "WD-4246-FL",
  rowSpacer: "RS-12-HD",
  anchor: "ANC-12-4",
  safetyPin: "PIN-U-LOCK",
  columnProtector: "CP-12-BOOT",
  endProtector: "EAP-42",
};

export const DEFAULT_UNIT_PRICES: PriceCatalog = {
  upright: 185,
  beam: 48.5,
  wireDeck: 22,
  rowSpacer: 8.5,
  anchor: 3.25,
  safetyPin: 0.75,
  columnProtector: 28,
  endProtector: 185,
};
