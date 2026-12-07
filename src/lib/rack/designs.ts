import type { BuildingFeature, ConfigGroup, Facility, ManualBomLine, SafetyElement } from "./types";

export const SAVED_DESIGNS_KEY = "rackcraftpro_savedDesigns_v2";

export interface DesignSnapshot {
  groups: ConfigGroup[];
  facility: Facility;
  safetyElements: SafetyElement[];
  buildingFeatures?: BuildingFeature[];
  manualBomLines?: ManualBomLine[];
  activeGroupId: string;
  showPallets: boolean;
  showDimensions: boolean;
  showLabels: boolean;
}

export interface SavedDesignEntry {
  savedAt: number;
  state: DesignSnapshot;
}

export type SavedDesignsMap = Record<string, SavedDesignEntry>;

export function readSavedDesigns(): SavedDesignsMap {
  try {
    const raw = localStorage.getItem(SAVED_DESIGNS_KEY);
    return raw ? (JSON.parse(raw) as SavedDesignsMap) : {};
  } catch {
    return {};
  }
}

export function writeSavedDesigns(map: SavedDesignsMap): boolean {
  try {
    localStorage.setItem(SAVED_DESIGNS_KEY, JSON.stringify(map));
    return true;
  } catch {
    return false;
  }
}
