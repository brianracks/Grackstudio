import { DEMO_GROUPS, DEFAULT_FACILITY } from "./defaults.ts";
import { ensureRowLayouts, hydrateGroup } from "./geometry.ts";
import type {
  BuildingFeature,
  ConfigGroup,
  Facility,
  FloorPlanItem,
  ManualBomLine,
  MeasurementsMode,
  SafetyElement,
  TabId,
} from "./types.ts";

/** The working design a first-time visitor gets. Named snapshots live elsewhere. */
export interface FreshWorkingDesign {
  groups: ConfigGroup[];
  activeGroupId: string;
  activeTab: TabId;
  facility: Facility;
  showDimensions: boolean;
  showLabels: boolean;
  showPallets: boolean;
  autoRotate: boolean;
  selectedItems: FloorPlanItem[];
  safetyElements: SafetyElement[];
  buildingFeatures: BuildingFeature[];
  manualBomLines: ManualBomLine[];
  measurementsMode: MeasurementsMode;
  currentDesignName: null;
  currentProjectId: null;
  currentProjectName: null;
  currentDesignId: null;
  selectedBeamLevelIdx: null;
}

/** One factory for the store's initial state and for New Layout. */
export function freshWorkingDesign(): FreshWorkingDesign {
  const facility = { ...DEFAULT_FACILITY };
  const groups = ensureRowLayouts(
    structuredClone(DEMO_GROUPS).map((group, index) => hydrateGroup(group, index)),
    facility.aisleWidthFt,
  );
  return {
    groups,
    activeGroupId: "A1",
    activeTab: "elevation",
    facility,
    showDimensions: true,
    showLabels: true,
    showPallets: true,
    autoRotate: false,
    selectedItems: [],
    safetyElements: [],
    buildingFeatures: [],
    manualBomLines: [],
    measurementsMode: "selected",
    currentDesignName: null,
    currentProjectId: null,
    currentProjectName: null,
    currentDesignId: null,
    selectedBeamLevelIdx: null,
  };
}
