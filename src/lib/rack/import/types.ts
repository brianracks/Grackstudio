import type {
  BuildingFeature,
  ConfigGroup,
  Facility,
  ManualBomLine,
  SafetyElement,
} from "../types.ts";

export interface SrcPoint {
  x: number;
  y: number;
}

/** A partial rack spec read from text, attributes, or a block. Lengths are inches. */
export interface RackSpec {
  beamLengthIn?: number;
  beamCapacityLb?: number;
  frameDepthIn?: number;
  frameHeightIn?: number;
  uprightCapacityLb?: number;
  elevationsIn?: number[];
  levelCount?: number;
  bays?: number;
  multiplicity?: 1 | 2 | 3 | 4;
  label?: string;
}

export interface SrcPath {
  layer: string;
  points: SrcPoint[];
  closed: boolean;
  rackHint?: RackSpec;
}

export interface SrcText {
  x: number;
  y: number;
  text: string;
  layer: string;
}

export interface PlanImage {
  dataUrl: string;
  widthPx: number;
  heightPx: number;
}

/** Geometry in the file's own coordinates. `feetPerUnit` turns those into plan feet. */
export interface DrawingSource {
  kind: "dxf" | "pdf" | "image";
  fileName: string;
  unitName: string;
  feetPerUnit: number;
  /** CAD and PDF user space grow upward. Images and the floor plan grow downward. */
  yUp: boolean;
  paths: SrcPath[];
  texts: SrcText[];
  warnings: string[];
  needsScale: boolean;
  scaleNote: string | null;
  image?: PlanImage;
}

export interface ProjectPayload {
  version?: number;
  facility?: Facility;
  groups: ConfigGroup[];
  safetyElements?: SafetyElement[];
  buildingFeatures?: BuildingFeature[];
  manualBomLines?: ManualBomLine[];
}

export interface ProjectSource {
  kind: "project";
  fileName: string;
  payload: ProjectPayload;
}

export type ImportSource = DrawingSource | ProjectSource;

export interface InterpretedWall {
  id: string;
  role: "exterior" | "interior";
  points: SrcPoint[];
  closed: boolean;
  lengthsFt: number[];
}

export interface InterpretedRack {
  id: string;
  /** Center of the row in source coordinates. */
  cx: number;
  cy: number;
  /** Drawn bay-run and depth, in source units. */
  lengthSrc: number;
  depthSrc: number;
  /** Degrees of the bay run, counterclockwise in source space. */
  rotationDeg: number;
  beamLengthIn: number;
  frameDepthIn: number;
  frameHeightIn: number;
  elevationsIn: number[];
  bays: number;
  multiplicity: 1 | 2 | 3 | 4;
  label: string;
  assumed: string[];
}

export interface InterpretedPlan {
  walls: InterpretedWall[];
  racks: InterpretedRack[];
  warnings: string[];
  feetPerUnit: number;
  yUp: boolean;
  widthFt: number;
  lengthFt: number;
}

/** Session-only underlay. Kept out of the saved design so a photo cannot fill storage. */
export interface PlanBackdrop {
  dataUrl: string;
  xFt: number;
  yFt: number;
  widthFt: number;
  lengthFt: number;
}

export interface AppliedImport {
  facility: Facility;
  groups: ConfigGroup[];
  safetyElements?: SafetyElement[];
  buildingFeatures?: BuildingFeature[];
  manualBomLines?: ManualBomLine[];
  activeGroupId?: string;
  backdrop?: PlanBackdrop | null;
}
