import { create } from "zustand";
import { persist } from "zustand/middleware";
import { DEMO_GROUPS, DEFAULT_FACILITY } from "./defaults";
import { pushPast, redoStep, undoStep } from "./design-history";
import { freshWorkingDesign } from "./fresh-design";
import { clearOverlayDatabases, newLayoutDesign, scrubPersistedPlanOverlay } from "./new-layout";
import { evenBeamHeight } from "./beam-height";
import { buildFeature, sanitizeBuildingFeatures, snapFeatureToWall } from "./building-features";
import {
  GATE_DEFAULT_WIDTH_FT,
  clampGateOffset,
  normalizeFenceHeight,
  normalizeGateWidth,
  resolvedGates,
} from "./chain-link";
import { normalizeRailLength, normalizeSectionCount, normalizeTurns } from "./guard-rail";
import { colorForIndex, ensureRowLayouts, hydrateGroup, nextGroupId } from "./geometry";
import { bayKey, mutateBayLevels, patchBays, resolveBay, sanitizeBayOverrides, type BayScope } from "./bay-config";
import { groupRackSelection, sameFloorPlanItem, singleRackRowSelection } from "./plan-select";
import { rotateRowsTogether } from "./rack-plan";
import { newManualBomLine, sanitizeManualBomLines } from "./manual-bom";
import { deleteWallSegments, sanitizeFacility, sanitizeOutline } from "./plan-draw";
import { designFingerprint, findDesign, freshDesignSnapshot, loadProjectLibrary, migrateRackPersistState } from "./projects";
import { refreshPartNumbers } from "./part-numbers";
import { alignUnitPrices, setPriceAnchor } from "./steel";
import type { AppliedImport, PlanBackdrop } from "./import/types";
import type {
  BuildingFeature,
  BuildingFeatureKind,
  ChainLinkFence,
  ChainLinkGate,
  ConfigGroup,
  DigitizedSpecs,
  Facility,
  FloorPlanItem,
  InteriorWall,
  ManDoorSize,
  Manufacturer,
  MeasurementsMode,
  PartKey,
  RowMultiplicity,
  ManualBomLine,
  PlanPoint,
  SafetyElement,
  SafetyType,
  TabId,
} from "./types";
import { DECKING_TYPES, MANUFACTURERS } from "./types";

interface RackState {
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
  currentDesignName: string | null;
  currentProjectId: string | null;
  currentProjectName: string | null;
  currentDesignId: string | null;
  /** Fingerprint of the last saved or opened drawing. Not persisted. */
  cleanFingerprint: string | null;
  selectedBeamLevelIdx: number | null;
  /** Row shown in the elevation view (index into the active group's rows). */
  elevationRowIndex: number;
  /** Bay selected in the elevation view. */
  selectedBayIndex: number;
  /** Bumps when New Layout runs so the 3D camera returns to the start view. */
  viewReset: number;
  /** Photo or scan sitting under the floor plan for this session only. */
  planBackdrop: PlanBackdrop | null;
  /** Bumps when New Layout runs so an open import review throws away its scale and trace. */
  importEpoch: number;
  undoStack: DesignDoc[];
  redoStack: DesignDoc[];
  /** Design snapshot taken at the start of a drag. Null when no drag is open. */
  dragOrigin: DesignDoc | null;
}

interface RackActions {
  setTab: (tab: TabId) => void;
  setActiveGroupId: (id: string) => void;
  /** Highlight one rack row and make its group active (3D row click). */
  selectRackRow: (groupIndex: number, rowIndex: number) => void;
  addGroup: () => void;
  duplicateActiveGroup: () => void;
  deleteGroup: (id: string) => void;
  patchActiveGroup: (patch: Partial<ConfigGroup>) => void;
  toggleVisibility: (id: string, visible: boolean) => void;
  setFacility: (patch: Partial<Facility>) => void;
  commitFloorOutline: (points: PlanPoint[]) => void;
  addInteriorWall: (points: PlanPoint[]) => void;
  addChainLinkFence: (points: PlanPoint[], heightFt: number) => void;
  patchChainLinkFence: (id: string, patch: Partial<Pick<ChainLinkFence, "heightFt">>) => void;
  addChainLinkGate: (fenceId: string, segment: number) => void;
  patchChainLinkGate: (
    fenceId: string,
    gateId: string,
    patch: Partial<Pick<ChainLinkGate, "widthFt" | "offsetFt">>,
  ) => void;
  removeChainLinkGate: (fenceId: string, gateId: string) => void;
  replaceInteriorWall: (id: string, points: PlanPoint[]) => void;
  removeInteriorWall: (id: string) => void;
  resetRowPositions: () => void;
  setSelectedItems: (items: FloorPlanItem[]) => void;
  toggleSelectedItem: (item: FloorPlanItem) => void;
  clearSelection: () => void;
  setItemPositions: (
    updates: Array<{ item: FloorPlanItem; xFt: number; yFt: number }>,
  ) => void;
  nudgeSelected: (dxFt: number, dyFt: number) => void;
  rotateSelected: (angleDeg?: number) => void;
  deleteSelectedItems: () => void;
  addSafetyBarrier: (type: SafetyType) => void;
  patchSafetyElement: (index: number, patch: Partial<SafetyElement>) => void;
  addBuildingFeature: (draft: {
    kind: BuildingFeatureKind;
    label?: string;
    size?: number;
    manDoor?: ManDoorSize;
  }) => void;
  cycleMeasurementsMode: () => void;
  addBeamLevel: () => void;
  removeBeamLevel: (idx: number) => void;
  updateBeamLevel: (
    idx: number,
    field: "height" | "faceHeight" | "pinType",
    value: string | number,
  ) => void;
  nudgeBeamLevel: (idx: number, deltaInches: number) => void;
  setSelectedBeamLevelIdx: (idx: number | null) => void;
  setElevationRowIndex: (rowIndex: number) => void;
  setSelectedBayIndex: (bayIndex: number) => void;
  /** Patch one bay (or every bay in its row) in the elevation row. */
  patchBay: (
    rowIndex: number,
    bayIndex: number,
    patch: { beamLength?: number; faceHeight?: string },
    scope?: "bay" | "row",
  ) => void;
  addBayBeamLevel: (rowIndex: number, bayIndex: number, scope?: BayScope) => void;
  removeBayBeamLevel: (rowIndex: number, bayIndex: number, idx: number, scope?: BayScope) => void;
  nudgeBayBeamLevel: (rowIndex: number, bayIndex: number, idx: number, deltaInches: number, scope?: BayScope) => void;
  setShowDimensions: (v: boolean) => void;
  setShowLabels: (v: boolean) => void;
  setShowPallets: (v: boolean) => void;
  setAutoRotate: (v: boolean) => void;
  applyDigitizedSpecs: (specs: DigitizedSpecs) => void;
  /**
   * Insert reviewed digitizer row groups as one undo step. "add" keeps
   * the current rack groups; "replace" swaps them for the digitized
   * ones. A supplied drawing facility applies in BOTH scopes — the
   * digitized rows were placed against that building, so keeping the
   * old facility would strand them outside it — and stale interior
   * walls, fences, omitted edges, and aisle width from the previous
   * building do not carry into the new one.
   */
  applyDigitizedLayout: (
    groups: ConfigGroup[],
    mode: "add" | "replace",
    facility?: Pick<Facility, "widthFt" | "lengthFt"> & {
      outline?: Facility["outline"];
      aisleWidthFt?: number;
    },
  ) => void;
  importProject: (payload: unknown) => string | null;
  /** One history step for a reviewed floor-plan import. */
  applyImportedLayout: (next: AppliedImport) => void;
  resetDemo: () => void;
  startNewLayout: () => void;
  updatePartNumber: (groupId: string, key: PartKey, val: string) => void;
  updateUnitPrice: (groupId: string, key: PartKey, val: number) => void;
  addManualBomLine: () => void;
  updateManualBomLine: (id: string, patch: Partial<Omit<ManualBomLine, "id">>) => void;
  removeManualBomLine: (id: string) => void;
  getSnapshot: () => {
    groups: ConfigGroup[];
    facility: Facility;
    safetyElements: SafetyElement[];
    buildingFeatures: BuildingFeature[];
    manualBomLines: ManualBomLine[];
    activeGroupId: string;
    showPallets: boolean;
    showDimensions: boolean;
    showLabels: boolean;
  };
  applySnapshot: (
    state: {
      groups: ConfigGroup[];
      facility: Facility;
      safetyElements: SafetyElement[];
      buildingFeatures?: BuildingFeature[];
      manualBomLines?: ManualBomLine[];
      activeGroupId: string;
      showPallets?: boolean;
      showDimensions?: boolean;
      showLabels?: boolean;
    },
    name?: string | null,
    link?: { projectId: string | null; projectName: string | null; designId: string | null },
  ) => void;
  setCurrentDesignName: (name: string | null) => void;
  setDesignLink: (link: {
    currentProjectId: string | null;
    currentProjectName: string | null;
    currentDesignId: string | null;
    currentDesignName: string | null;
  }) => void;
  markClean: () => void;
  isWorkingDirty: () => boolean;
  establishBaseline: () => void;
  detachDesign: () => void;
  undo: () => void;
  redo: () => void;
  beginDragHistory: () => void;
  endDragHistory: () => void;
  /** Drop an in-progress drag without writing it into the undo stack. */
  cancelDragHistory: () => void;
}

interface DesignDoc {
  groups: ConfigGroup[];
  facility: Facility;
  safetyElements: SafetyElement[];
  buildingFeatures: BuildingFeature[];
  manualBomLines: ManualBomLine[];
  showPallets: boolean;
  showDimensions: boolean;
  showLabels: boolean;
  measurementsMode: MeasurementsMode;
  activeGroupId: string;
  currentDesignName: string | null;
  currentProjectId: string | null;
  currentProjectName: string | null;
  currentDesignId: string | null;
}

function designDoc(state: RackState): DesignDoc {
  return {
    groups: structuredClone(state.groups),
    facility: structuredClone(state.facility),
    safetyElements: structuredClone(state.safetyElements),
    buildingFeatures: structuredClone(state.buildingFeatures),
    manualBomLines: structuredClone(state.manualBomLines),
    showPallets: state.showPallets,
    showDimensions: state.showDimensions,
    showLabels: state.showLabels,
    measurementsMode: state.measurementsMode,
    activeGroupId: state.activeGroupId,
    currentDesignName: state.currentDesignName,
    currentProjectId: state.currentProjectId,
    currentProjectName: state.currentProjectName,
    currentDesignId: state.currentDesignId,
  };
}

function sameDoc(a: DesignDoc, b: DesignDoc): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export type RackStore = RackState & RackActions;

function layout(groups: ConfigGroup[], aisle: number): ConfigGroup[] {
  return ensureRowLayouts(groups.map((g, i) => hydrateGroup(g, i)), aisle);
}

function isManufacturer(v: string): v is Manufacturer {
  return MANUFACTURERS.some((m) => m.value === v);
}

function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, n));
}

function getItemPos(
  groups: ConfigGroup[],
  safety: SafetyElement[],
  features: BuildingFeature[],
  item: FloorPlanItem,
  walls: InteriorWall[] = [],
  fences: ChainLinkFence[] = [],
): { xFt: number; yFt: number } | null {
  if (item.type === "rack") {
    const row = groups[item.groupIndex]?.rowLayouts[item.rowIndex];
    return row ? { xFt: row.xFt, yFt: row.yFt } : null;
  }
  if (item.type === "safety") {
    const el = safety[item.safetyIndex];
    return el ? { xFt: el.xFt, yFt: el.yFt } : null;
  }
  if (item.type === "wall") {
    const origin = walls.find((wall) => wall.id === item.wallId)?.points[0];
    return origin ? { xFt: origin.xFt, yFt: origin.yFt } : null;
  }
  if (item.type === "fence") {
    const origin = fences.find((fence) => fence.id === item.fenceId)?.points[0];
    return origin ? { xFt: origin.xFt, yFt: origin.yFt } : null;
  }
  if (item.type === "gate") {
    const fence = fences.find((entry) => entry.id === item.fenceId);
    const gate = fence ? resolvedGates(fence).find((entry) => entry.gate.id === item.gateId) : null;
    return gate ? gate.center : null;
  }
  if (item.type === "outline") return null;
  const feature = features.find((entry) => entry.id === item.featureId);
  return feature ? { xFt: feature.xFt, yFt: feature.yFt } : null;
}

export const useRackStore = create<RackStore>()(
  persist(
    (set, get) => {
      const setDesign = (partial: Partial<RackState>) => {
        const current = get();
        if (current.dragOrigin) {
          set(partial);
          return;
        }
        const history = pushPast(
          { past: current.undoStack, future: current.redoStack },
          designDoc(current),
        );
        set({ ...partial, undoStack: history.past, redoStack: history.future });
      };
      return {
      ...freshWorkingDesign(),
      viewReset: 0,
      planBackdrop: null,
      importEpoch: 0,
      cleanFingerprint: null,
      elevationRowIndex: 0,
      selectedBayIndex: 0,
      undoStack: [],
      redoStack: [],
      dragOrigin: null,

      setTab: (activeTab) => set({ activeTab }),

      // Picking a group selects its racks on the floor plan, so clicking
      // through groups shows which physical rows belong to each one.
      setActiveGroupId: (id) =>
        set({
          activeGroupId: id,
          selectedItems: groupRackSelection(get().groups, id),
          selectedBeamLevelIdx: null,
          elevationRowIndex: 0,
          selectedBayIndex: 0,
        }),

      // Clicking a row in the 3D studio highlights just that row (the rest
      // gray out) and moves the group selector to its group, so the
      // configuration specs show that row's group. Deliberately not
      // setActiveGroupId, which would highlight the whole group.
      selectRackRow: (groupIndex, rowIndex) => {
        const selection = singleRackRowSelection(get().groups, groupIndex, rowIndex);
        if (!selection) return;
        set({
          ...selection,
          selectedBeamLevelIdx: null,
          selectedBayIndex: 0,
        });
      },

      addGroup: () => {
        const { groups, facility } = get();
        const id = nextGroupId(groups);
        const base = structuredClone(groups[0] ?? DEMO_GROUPS[0]);
        const newbie: ConfigGroup = {
          ...hydrateGroup(base, groups.length),
          id,
          name: `Custom Rack ${id}`,
          colorAccent: colorForIndex(groups.length),
          visibleInFloorPlan: true,
          rowLayouts: [],
        };
        setDesign({
          groups: layout([...groups, newbie], facility.aisleWidthFt),
          activeGroupId: id,
        });
      },

      duplicateActiveGroup: () => {
        const { groups, activeGroupId, facility } = get();
        const source = groups.find((g) => g.id === activeGroupId) ?? groups[0];
        if (!source) return;
        const id = nextGroupId(groups);
        const clone = hydrateGroup(structuredClone(source), groups.length);
        clone.id = id;
        clone.name = `${source.name.replace(/^CONFIG\s+\S+\s*-\s*/i, "")} copy`;
        clone.colorAccent = colorForIndex(groups.length);
        clone.visibleInFloorPlan = true;
        clone.rowLayouts = source.rowLayouts.map((row) => ({
          ...row,
          xFt: row.xFt + 10,
          yFt: row.yFt + 12,
        }));
        setDesign({
          groups: layout([...groups, clone], facility.aisleWidthFt),
          activeGroupId: id,
        });
      },

      deleteGroup: (id) => {
        const { groups, activeGroupId, facility } = get();
        if (groups.length <= 1) return;
        const next = groups.filter((g) => g.id !== id);
        setDesign({
          groups: layout(next, facility.aisleWidthFt),
          activeGroupId: activeGroupId === id ? next[0].id : activeGroupId,
          selectedItems: [],
        });
      },

      patchActiveGroup: (patch) => {
        const { groups, activeGroupId, facility } = get();
        const mapped = groups.map((g) => {
          if (g.id !== activeGroupId) return g;
          const next = { ...g, ...patch };
          if (patch.rowMultiplicity !== undefined) {
            next.isDoubleRow = patch.rowMultiplicity >= 2;
          }
          if (patch.isDoubleRow !== undefined && patch.rowMultiplicity === undefined) {
            next.rowMultiplicity = (patch.isDoubleRow ? 2 : 1) as RowMultiplicity;
          }
          next.bayOverrides = sanitizeBayOverrides(next);
          next.partNumbers = refreshPartNumbers(next, g);
          const priced = alignUnitPrices(next, g);
          next.unitPrices = priced.unitPrices;
          next.priceAnchors = priced.priceAnchors;
          return next;
        });
        const needsLayout =
          patch.numRows !== undefined ||
          patch.isDoubleRow !== undefined ||
          patch.rowMultiplicity !== undefined ||
          patch.uprightDepth !== undefined ||
          patch.baysPerRow !== undefined ||
          patch.beamLength !== undefined ||
          patch.rowSpacerLength !== undefined;
        setDesign({
          groups: needsLayout ? layout(mapped, facility.aisleWidthFt) : mapped,
        });
      },

      toggleVisibility: (id, visible) => {
        const { groups, selectedItems } = get();
        const groupIndex = groups.findIndex((g) => g.id === id);
        setDesign({
          groups: groups.map((g) =>
            g.id === id ? { ...g, visibleInFloorPlan: visible } : g,
          ),
          // Hidden rows leave the selection: Delete/Rotate must never act
          // on racks that are not drawn.
          ...(visible
            ? {}
            : {
                selectedItems: selectedItems.filter(
                  (item) => item.type !== "rack" || item.groupIndex !== groupIndex,
                ),
              }),
        });
      },

      setFacility: (patch) => {
        const facility = sanitizeFacility({ ...get().facility, ...patch });
        if (
          (patch.widthFt !== undefined || patch.lengthFt !== undefined) &&
          patch.outline === undefined
        ) {
          facility.outline = null;
          facility.omittedOutline = [];
        }
        const groups =
          patch.aisleWidthFt !== undefined
            ? layout(
                get().groups.map((g) => ({ ...g, rowLayouts: [] })),
                facility.aisleWidthFt,
              )
            : get().groups;
        setDesign({
          facility,
          groups,
          selectedItems: patch.aisleWidthFt !== undefined ? [] : get().selectedItems,
        });
      },

      commitFloorOutline: (points) => {
        const outline = sanitizeOutline(points);
        if (!outline) return;
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const point of outline) {
          minX = Math.min(minX, point.xFt);
          minY = Math.min(minY, point.yFt);
          maxX = Math.max(maxX, point.xFt);
          maxY = Math.max(maxY, point.yFt);
        }
        const widthFt = maxX - minX;
        const lengthFt = maxY - minY;
        if (widthFt < 10 || lengthFt < 10) return;
        const { groups, safetyElements, buildingFeatures, facility } = get();
        const shift = (xFt: number, yFt: number) => ({ xFt: xFt - minX, yFt: yFt - minY });
        setDesign({
          facility: sanitizeFacility({
            ...facility,
            widthFt,
            lengthFt,
            outline: outline.map((point) => shift(point.xFt, point.yFt)),
            omittedOutline: [],
            interiorWalls: (facility.interiorWalls ?? []).map((wall) => ({
              ...wall,
              points: wall.points.map((point) => shift(point.xFt, point.yFt)),
            })),
            chainLinkFences: (facility.chainLinkFences ?? []).map((fence) => ({
              ...fence,
              points: fence.points.map((point) => shift(point.xFt, point.yFt)),
            })),
          }),
          groups: groups.map((group) => ({
            ...group,
            rowLayouts: group.rowLayouts.map((row) => ({
              ...row,
              ...shift(row.xFt, row.yFt),
            })),
          })),
          safetyElements: safetyElements.map((el) => ({
            ...el,
            ...shift(el.xFt, el.yFt),
          })),
          buildingFeatures: buildingFeatures.map((feature) => ({
            ...feature,
            ...shift(feature.xFt, feature.yFt),
          })),
        });
      },

      addInteriorWall: (points) => {
        if (points.length < 2) return;
        const id =
          typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
            ? crypto.randomUUID()
            : `wall-${Date.now()}`;
        const facility = get().facility;
        setDesign({
          facility: {
            ...facility,
            interiorWalls: [...(facility.interiorWalls ?? []), { id, points }],
          },
        });
      },

      addChainLinkFence: (points, heightFt) => {
        if (points.length < 2) return;
        const id =
          typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
            ? crypto.randomUUID()
            : `fence-${Date.now()}`;
        const facility = get().facility;
        setDesign({
          facility: {
            ...facility,
            chainLinkFences: [
              ...(facility.chainLinkFences ?? []),
              { id, points, heightFt: normalizeFenceHeight(heightFt) },
            ],
          },
          selectedItems: [{ type: "fence", fenceId: id, segment: 0 }],
        });
      },

      patchChainLinkFence: (id, patch) => {
        const facility = get().facility;
        setDesign({
          facility: {
            ...facility,
            chainLinkFences: (facility.chainLinkFences ?? []).map((fence) =>
              fence.id === id
                ? { ...fence, heightFt: normalizeFenceHeight(patch.heightFt ?? fence.heightFt) }
                : fence,
            ),
          },
        });
      },

      addChainLinkGate: (fenceId, segment) => {
        const facility = get().facility;
        const fence = (facility.chainLinkFences ?? []).find((entry) => entry.id === fenceId);
        const a = fence?.points[segment];
        const b = fence?.points[segment + 1];
        if (!fence || !a || !b) return;
        const segLen = Math.hypot(b.xFt - a.xFt, b.yFt - a.yFt);
        if (segLen <= 0) return;
        const id =
          typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
            ? crypto.randomUUID()
            : `gate-${Date.now()}`;
        const gate: ChainLinkGate = {
          id,
          segment,
          widthFt: GATE_DEFAULT_WIDTH_FT,
          offsetFt: clampGateOffset(segLen / 2, GATE_DEFAULT_WIDTH_FT, segLen),
        };
        setDesign({
          facility: {
            ...facility,
            chainLinkFences: (facility.chainLinkFences ?? []).map((entry) =>
              entry.id === fenceId ? { ...entry, gates: [...(entry.gates ?? []), gate] } : entry,
            ),
          },
          selectedItems: [{ type: "gate", fenceId, gateId: id }],
        });
      },

      patchChainLinkGate: (fenceId, gateId, patch) => {
        const facility = get().facility;
        setDesign({
          facility: {
            ...facility,
            chainLinkFences: (facility.chainLinkFences ?? []).map((fence) => {
              if (fence.id !== fenceId) return fence;
              return {
                ...fence,
                gates: (fence.gates ?? []).map((gate) => {
                  if (gate.id !== gateId) return gate;
                  const widthFt = normalizeGateWidth(patch.widthFt ?? gate.widthFt);
                  const a = fence.points[gate.segment];
                  const b = fence.points[gate.segment + 1];
                  const segLen = a && b ? Math.hypot(b.xFt - a.xFt, b.yFt - a.yFt) : 0;
                  return {
                    ...gate,
                    widthFt,
                    offsetFt: clampGateOffset(patch.offsetFt ?? gate.offsetFt, widthFt, segLen),
                  };
                }),
              };
            }),
          },
        });
      },

      removeChainLinkGate: (fenceId, gateId) => {
        const facility = get().facility;
        setDesign({
          facility: {
            ...facility,
            chainLinkFences: (facility.chainLinkFences ?? []).map((fence) =>
              fence.id === fenceId
                ? { ...fence, gates: (fence.gates ?? []).filter((gate) => gate.id !== gateId) }
                : fence,
            ),
          },
          selectedItems: get().selectedItems.filter(
            (item) => !(item.type === "gate" && item.fenceId === fenceId && item.gateId === gateId),
          ),
        });
      },

      replaceInteriorWall: (id, points) => {
        if (points.length < 2) return;
        const facility = get().facility;
        setDesign({
          facility: {
            ...facility,
            interiorWalls: (facility.interiorWalls ?? []).map((wall) =>
              wall.id === id ? { ...wall, points } : wall,
            ),
          },
        });
      },

      removeInteriorWall: (id) => {
        const facility = get().facility;
        setDesign({
          facility: {
            ...facility,
            interiorWalls: (facility.interiorWalls ?? []).filter((wall) => wall.id !== id),
          },
        });
      },

      resetRowPositions: () => {
        const { groups, facility } = get();
        setDesign({
          groups: layout(
            groups.map((g) => ({ ...g, rowLayouts: [] })),
            facility.aisleWidthFt,
          ),
          selectedItems: [],
        });
      },

      setSelectedItems: (selectedItems) => set({ selectedItems }),

      toggleSelectedItem: (item) => {
        const { selectedItems } = get();
        const exists = selectedItems.some((entry) => sameFloorPlanItem(entry, item));
        set({
          selectedItems: exists
            ? selectedItems.filter((entry) => !sameFloorPlanItem(entry, item))
            : [...selectedItems, item],
        });
      },

      clearSelection: () => set({ selectedItems: [] }),

      setItemPositions: (updates) => {
        const { groups, safetyElements, buildingFeatures, facility } = get();
        const maxX = facility.widthFt + 40;
        const maxY = facility.lengthFt + 40;
        let nextGroups = groups;
        let nextSafety = safetyElements;
        let nextFeatures = buildingFeatures;
        let nextWalls = facility.interiorWalls ?? [];
        let wallsMoved = false;
        let nextFences = facility.chainLinkFences ?? [];
        let fencesMoved = false;
        for (const { item, xFt, yFt } of updates) {
          const nx = clamp(xFt, -40, maxX);
          const ny = clamp(yFt, -40, maxY);
          if (item.type === "rack") {
            nextGroups = nextGroups.map((g, gi) => {
              if (gi !== item.groupIndex) return g;
              return {
                ...g,
                rowLayouts: g.rowLayouts.map((row, ri) =>
                  ri === item.rowIndex ? { ...row, xFt: nx, yFt: ny } : row,
                ),
              };
            });
          } else if (item.type === "safety") {
            nextSafety = nextSafety.map((el, i) =>
              i === item.safetyIndex ? { ...el, xFt: nx, yFt: ny } : el,
            );
          } else if (item.type === "wall") {
            nextWalls = nextWalls.map((wall) => {
              if (wall.id !== item.wallId || wall.points.length === 0) return wall;
              const dx = nx - wall.points[0].xFt;
              const dy = ny - wall.points[0].yFt;
              if (dx === 0 && dy === 0) return wall;
              wallsMoved = true;
              return {
                ...wall,
                points: wall.points.map((point) => ({
                  xFt: point.xFt + dx,
                  yFt: point.yFt + dy,
                })),
              };
            });
          } else if (item.type === "fence") {
            nextFences = nextFences.map((fence) => {
              if (fence.id !== item.fenceId || fence.points.length === 0) return fence;
              const dx = nx - fence.points[0].xFt;
              const dy = ny - fence.points[0].yFt;
              if (dx === 0 && dy === 0) return fence;
              fencesMoved = true;
              return {
                ...fence,
                points: fence.points.map((point) => ({
                  xFt: point.xFt + dx,
                  yFt: point.yFt + dy,
                })),
              };
            });
          } else if (item.type === "gate") {
            nextFences = nextFences.map((fence) => {
              if (fence.id !== item.fenceId) return fence;
              const gate = (fence.gates ?? []).find((entry) => entry.id === item.gateId);
              const a = gate ? fence.points[gate.segment] : undefined;
              const b = gate ? fence.points[gate.segment + 1] : undefined;
              if (!gate || !a || !b) return fence;
              const dxSeg = b.xFt - a.xFt;
              const dySeg = b.yFt - a.yFt;
              const segLen = Math.hypot(dxSeg, dySeg);
              if (segLen <= 0) return fence;
              const along =
                ((nx - a.xFt) * dxSeg + (ny - a.yFt) * dySeg) / segLen;
              const offsetFt = clampGateOffset(along, gate.widthFt, segLen);
              if (offsetFt === gate.offsetFt) return fence;
              fencesMoved = true;
              return {
                ...fence,
                gates: (fence.gates ?? []).map((entry) =>
                  entry.id === item.gateId ? { ...entry, offsetFt } : entry,
                ),
              };
            });
          } else if (item.type === "feature") {
            nextFeatures = nextFeatures.map((feature) => {
              if (feature.id !== item.featureId) return feature;
              const moved = { ...feature, xFt: nx, yFt: ny };
              return { ...moved, ...snapFeatureToWall(moved, facility, 2) };
            });
          }
        }
        setDesign({
          groups: nextGroups,
          safetyElements: nextSafety,
          buildingFeatures: nextFeatures,
          ...(wallsMoved || fencesMoved
            ? {
                facility: {
                  ...facility,
                  ...(wallsMoved ? { interiorWalls: nextWalls } : {}),
                  ...(fencesMoved ? { chainLinkFences: nextFences } : {}),
                },
              }
            : {}),
        });
      },

      nudgeSelected: (dxFt, dyFt) => {
        const { selectedItems, groups, safetyElements, buildingFeatures, facility } = get();
        if (selectedItems.length === 0) return;
        const maxX = facility.widthFt + 40;
        const maxY = facility.lengthFt + 40;
        const updates = selectedItems
          .map((item) => {
            const pos = getItemPos(
              groups,
              safetyElements,
              buildingFeatures,
              item,
              facility.interiorWalls ?? [],
              facility.chainLinkFences ?? [],
            );
            if (!pos) return null;
            return {
              item,
              xFt: clamp(pos.xFt + dxFt, -40, maxX),
              yFt: clamp(pos.yFt + dyFt, -40, maxY),
            };
          })
          .filter((u): u is { item: FloorPlanItem; xFt: number; yFt: number } => u !== null);
        get().setItemPositions(updates);
      },

      rotateSelected: (angleDeg = 45) => {
        const { selectedItems, groups, safetyElements, buildingFeatures } = get();
        if (selectedItems.length === 0) return;
        if (
          selectedItems.every(
            (item) =>
              item.type === "wall" ||
              item.type === "outline" ||
              item.type === "fence" ||
              item.type === "gate",
          )
        )
          return;
        let nextGroups = groups;
        let nextSafety = safetyElements;
        let nextFeatures = buildingFeatures;
        const racks = selectedItems.flatMap((item) =>
          item.type === "rack" ? [{ groupIndex: item.groupIndex, rowIndex: item.rowIndex }] : [],
        );
        const spun = racks.length >= 2 ? rotateRowsTogether(groups, racks, angleDeg) : null;
        if (spun) nextGroups = spun;
        for (const item of selectedItems) {
          if (item.type === "rack") {
            if (spun) continue;
            nextGroups = nextGroups.map((g, gi) => {
              if (gi !== item.groupIndex) return g;
              return {
                ...g,
                rowLayouts: g.rowLayouts.map((row, ri) =>
                  ri === item.rowIndex
                    ? { ...row, rotation: (row.rotation + angleDeg + 360) % 360 }
                    : row,
                ),
              };
            });
          } else if (item.type === "safety") {
            nextSafety = nextSafety.map((el, i) =>
              i === item.safetyIndex
                ? { ...el, rotation: (el.rotation + angleDeg + 360) % 360 }
                : el,
            );
          } else if (item.type === "feature") {
            nextFeatures = nextFeatures.map((feature) =>
              feature.id === item.featureId
                ? { ...feature, rotation: (feature.rotation + 90) % 360 }
                : feature,
            );
          }
        }
        setDesign({
          groups: nextGroups,
          safetyElements: nextSafety,
          buildingFeatures: nextFeatures,
        });
      },

      deleteSelectedItems: () => {
        const { selectedItems, groups, safetyElements, buildingFeatures, facility } = get();
        if (selectedItems.length === 0) return;

        const safetyIdx = selectedItems
          .filter((i): i is Extract<FloorPlanItem, { type: "safety" }> => i.type === "safety")
          .map((i) => i.safetyIndex)
          .sort((a, b) => b - a);
        const nextSafety = [...safetyElements];
        for (const idx of safetyIdx) nextSafety.splice(idx, 1);
        const removeFeatures = new Set(
          selectedItems
            .filter((i): i is Extract<FloorPlanItem, { type: "feature" }> => i.type === "feature")
            .map((i) => i.featureId),
        );
        const nextFeatures = buildingFeatures.filter((feature) => !removeFeatures.has(feature.id));

        const rackByGroup = new Map<number, number[]>();
        selectedItems
          .filter((i): i is Extract<FloorPlanItem, { type: "rack" }> => i.type === "rack")
          .forEach((i) => {
            const list = rackByGroup.get(i.groupIndex) ?? [];
            list.push(i.rowIndex);
            rackByGroup.set(i.groupIndex, list);
          });

        const nextGroups = groups.map((g, gi) => {
          const idxs = rackByGroup.get(gi);
          if (!idxs || idxs.length === 0) return g;
          const remove = new Set(idxs);
          const rowLayouts = g.rowLayouts.filter((_, ri) => !remove.has(ri));
          if (rowLayouts.length === 0) {
            return { ...g, numRows: 1, rowLayouts: [] };
          }
          return { ...g, numRows: rowLayouts.length, rowLayouts };
        });

        const nextFacility = deleteWallSegments(facility, selectedItems);
        const racksRemoved = rackByGroup.size > 0;

        setDesign({
          groups: racksRemoved ? layout(nextGroups, facility.aisleWidthFt) : groups,
          safetyElements: nextSafety,
          buildingFeatures: nextFeatures,
          ...(nextFacility !== facility ? { facility: nextFacility } : {}),
          selectedItems: [],
        });
      },

      addSafetyBarrier: (type) => {
        const { safetyElements } = get();
        let maxY = 10;
        for (const el of safetyElements) {
          const bottom = el.yFt + (el.type === "bollard" ? 2 : 4);
          if (bottom > maxY) maxY = bottom;
        }
        const next: SafetyElement = {
          id: `SE_${Date.now()}`,
          type,
          xFt: 18,
          yFt: safetyElements.length === 0 ? 12 : maxY + 6,
          rotation: 0,
          sectionLengthFt: 10,
          numSections: 1,
        };
        const list = [...safetyElements, next];
        setDesign({
          safetyElements: list,
          selectedItems: [{ type: "safety", safetyIndex: list.length - 1 }],
        });
      },

      addBuildingFeature: (draft) => {
        const { buildingFeatures, facility } = get();
        const next = buildFeature({
          kind: draft.kind,
          facility,
          existing: buildingFeatures,
          label: draft.label,
          size: draft.size,
          manDoor: draft.manDoor,
        });
        const list = [...buildingFeatures, next];
        setDesign({
          buildingFeatures: list,
          selectedItems: [{ type: "feature", featureId: next.id }],
        });
      },

      patchSafetyElement: (index, patch) => {
        setDesign({
          safetyElements: get().safetyElements.map((el, i) => {
            if (i !== index) return el;
            const next = { ...el, ...patch };
            if (next.type === "bollard") return next;
            next.sectionLengthFt = normalizeRailLength(next.sectionLengthFt);
            next.numSections = normalizeSectionCount(next.numSections);
            next.turns = normalizeTurns(next.turns, next.numSections);
            return next;
          }),
        });
      },

      cycleMeasurementsMode: () => {
        const order: MeasurementsMode[] = ["selected", "all", "off"];
        const cur = get().measurementsMode;
        const next = order[(order.indexOf(cur) + 1) % order.length] ?? "selected";
        setDesign({ measurementsMode: next });
      },

      addBeamLevel: () => {
        const { groups, activeGroupId } = get();
        setDesign({
          groups: groups.map((g) => {
            if (g.id !== activeGroupId || g.beamLevels.length >= 8) return g;
            const last = g.beamLevels[g.beamLevels.length - 1];
            const lastHeight = last?.height ?? 0;
            const height = Math.min(g.uprightHeight - 12, lastHeight + 48);
            return {
              ...g,
              beamLevels: [
                ...g.beamLevels,
                {
                  height,
                  faceHeight: '5"',
                  pinType: "4P",
                  description: `Level ${g.beamLevels.length + 1}`,
                },
              ],
            };
          }),
        });
      },

      removeBeamLevel: (idx) => {
        const { groups, activeGroupId, selectedBeamLevelIdx } = get();
        setDesign({
          groups: groups.map((g) => {
            if (g.id !== activeGroupId || g.beamLevels.length <= 1) return g;
            return { ...g, beamLevels: g.beamLevels.filter((_, i) => i !== idx) };
          }),
          selectedBeamLevelIdx: selectedBeamLevelIdx === idx ? null : selectedBeamLevelIdx,
        });
      },

      updateBeamLevel: (idx, field, value) => {
        const { groups, activeGroupId } = get();
        setDesign({
          groups: groups.map((g) => {
            if (g.id !== activeGroupId) return g;
            const beamLevels = g.beamLevels.map((lvl, i) => {
              if (i !== idx) return lvl;
              if (field !== "height") return { ...lvl, [field]: value };
              const prev = idx === 0 ? 12 : g.beamLevels[idx - 1].height + 6;
              const nextLimit =
                idx === g.beamLevels.length - 1
                  ? g.uprightHeight
                  : g.beamLevels[idx + 1].height - 6;
              const height = evenBeamHeight(lvl.height, Number(value), prev, nextLimit);
              return { ...lvl, height };
            });
            if (field === "height") {
              beamLevels.sort((a, b) => a.height - b.height);
            }
            return { ...g, beamLevels };
          }),
        });
      },

      nudgeBeamLevel: (idx, deltaInches) => {
        const { groups, activeGroupId } = get();
        setDesign({
          groups: groups.map((g) => {
            if (g.id !== activeGroupId || !g.beamLevels[idx]) return g;
            const current = g.beamLevels[idx].height;
            const prev = idx === 0 ? 12 : g.beamLevels[idx - 1].height + 6;
            const next =
              idx === g.beamLevels.length - 1
                ? g.uprightHeight
                : g.beamLevels[idx + 1].height - 6;
            const height = evenBeamHeight(current, current + deltaInches, prev, next);
            return {
              ...g,
              beamLevels: g.beamLevels.map((lvl, i) => (i === idx ? { ...lvl, height } : lvl)),
            };
          }),
        });
      },

      setSelectedBeamLevelIdx: (selectedBeamLevelIdx) => set({ selectedBeamLevelIdx }),

      setElevationRowIndex: (rowIndex) => {
        const group = get().groups.find((g) => g.id === get().activeGroupId);
        const rows = Math.max(1, group?.numRows ?? 1);
        set({
          elevationRowIndex: Math.max(0, Math.min(rows - 1, Math.round(rowIndex))),
          selectedBeamLevelIdx: null,
        });
      },

      setSelectedBayIndex: (bayIndex) => {
        const group = get().groups.find((g) => g.id === get().activeGroupId);
        const bays = Math.max(1, group?.baysPerRow ?? 1);
        set({ selectedBayIndex: Math.max(0, Math.min(bays - 1, Math.round(bayIndex))) });
      },

      patchBay: (rowIndex, bayIndex, patch, scope = "bay") => {
        const { groups, activeGroupId } = get();
        setDesign({
          groups: groups.map((g) =>
            g.id !== activeGroupId ? g : { ...g, bayOverrides: patchBays(g, rowIndex, bayIndex, patch, scope) },
          ),
        });
      },

      addBayBeamLevel: (rowIndex, bayIndex, scope = "bay") => {
        const { groups, activeGroupId } = get();
        setDesign({
          groups: groups.map((g) => {
            if (g.id !== activeGroupId) return g;
            return {
              ...g,
              bayOverrides: mutateBayLevels(g, rowIndex, bayIndex, scope, (levels) => {
                if (levels.length >= 8) return undefined;
                const last = levels[levels.length - 1];
                const height = Math.min(g.uprightHeight - 12, (last?.height ?? 0) + 48);
                return [
                  ...levels,
                  {
                    height,
                    faceHeight: last?.faceHeight ?? '5"',
                    pinType: last?.pinType ?? "4P",
                    description: `Level ${levels.length + 1}`,
                  },
                ];
              }),
            };
          }),
        });
      },

      removeBayBeamLevel: (rowIndex, bayIndex, idx, scope = "bay") => {
        const { groups, activeGroupId, selectedBeamLevelIdx } = get();
        setDesign({
          groups: groups.map((g) => {
            if (g.id !== activeGroupId) return g;
            return {
              ...g,
              bayOverrides: mutateBayLevels(g, rowIndex, bayIndex, scope, (levels) =>
                levels.length <= 1 || !levels[idx] ? undefined : levels.filter((_, i) => i !== idx),
              ),
            };
          }),
          selectedBeamLevelIdx: selectedBeamLevelIdx === idx ? null : selectedBeamLevelIdx,
        });
      },

      nudgeBayBeamLevel: (rowIndex, bayIndex, idx, deltaInches, scope = "bay") => {
        const { groups, activeGroupId } = get();
        setDesign({
          groups: groups.map((g) => {
            if (g.id !== activeGroupId) return g;
            return {
              ...g,
              bayOverrides: mutateBayLevels(g, rowIndex, bayIndex, scope, (levels) => {
                const current = levels[idx]?.height;
                if (current === undefined) return undefined;
                const prev = idx === 0 ? 12 : levels[idx - 1].height + 6;
                const nextLimit =
                  idx === levels.length - 1 ? g.uprightHeight : levels[idx + 1].height - 6;
                const height = evenBeamHeight(current, current + deltaInches, prev, nextLimit);
                return levels.map((lvl, i) => (i === idx ? { ...lvl, height } : lvl));
              }),
            };
          }),
        });
      },

      setShowDimensions: (showDimensions) => setDesign({ showDimensions }),
      setShowLabels: (showLabels) => setDesign({ showLabels }),
      setShowPallets: (showPallets) => setDesign({ showPallets }),
      setAutoRotate: (autoRotate) => set({ autoRotate }),

      applyDigitizedSpecs: (specs) => {
        const patch: Partial<ConfigGroup> = {};
        if (specs.manufacturer && isManufacturer(specs.manufacturer)) {
          patch.manufacturer = specs.manufacturer;
        } else if (specs.manufacturer) {
          patch.manufacturer = "Custom";
        }
        if (typeof specs.uprightHeight === "number")
          patch.uprightHeight = specs.uprightHeight;
        if (typeof specs.uprightDepth === "number")
          patch.uprightDepth = specs.uprightDepth;
        if (typeof specs.beamLength === "number")
          patch.beamLength = specs.beamLength;
        if (typeof specs.numRows === "number") patch.numRows = specs.numRows;
        if (typeof specs.baysPerRow === "number")
          patch.baysPerRow = specs.baysPerRow;
        if (typeof specs.isDoubleRow === "boolean") {
          patch.isDoubleRow = specs.isDoubleRow;
          patch.rowMultiplicity = specs.isDoubleRow ? 2 : 1;
        }
        if (typeof specs.rowSpacerLength === "number")
          patch.rowSpacerLength = specs.rowSpacerLength;
        if (typeof specs.beamCapacity === "number")
          patch.beamCapacity = specs.beamCapacity;
        if (
          specs.deckingType &&
          DECKING_TYPES.includes(specs.deckingType as ConfigGroup["deckingType"])
        ) {
          patch.deckingType = specs.deckingType as ConfigGroup["deckingType"];
        }
        if (specs.beamLevels && specs.beamLevels.length > 0) {
          patch.beamLevels = specs.beamLevels.map((l, i) => ({
            height: l.height,
            faceHeight: l.faceHeight || '5"',
            pinType: l.pinType || "4P",
            description: `Level ${i + 1}`,
          }));
        }
        get().patchActiveGroup(patch);
      },

      applyDigitizedLayout: (digitized, mode, facilityOverride) => {
        if (digitized.length === 0) return;
        const { groups, facility } = get();
        const next = mode === "replace" ? digitized : [...groups, ...digitized];
        const nextFacility = facilityOverride
          ? sanitizeFacility({
              ...facility,
              ...facilityOverride,
              outline: facilityOverride.outline ?? null,
              omittedOutline: [],
              interiorWalls: [],
              chainLinkFences: [],
              aisleWidthFt: facilityOverride.aisleWidthFt ?? facility.aisleWidthFt,
            })
          : facility;
        setDesign({
          groups: layout(next, nextFacility.aisleWidthFt),
          facility: nextFacility,
          activeGroupId: digitized[0].id,
          selectedItems: [],
          elevationRowIndex: 0,
          selectedBayIndex: 0,
        });
      },

      importProject: (payload) => {
        if (!payload || typeof payload !== "object") return "Invalid file.";
        const data = payload as {
          groups?: ConfigGroup[];
          facility?: Facility;
          safetyElements?: SafetyElement[];
          buildingFeatures?: unknown;
          manualBomLines?: unknown;
        };
        if (!Array.isArray(data.groups) || data.groups.length === 0) {
          return "No rack groups found in that file.";
        }
        const facility = sanitizeFacility({ ...DEFAULT_FACILITY, ...data.facility });
        const groups = layout(data.groups, facility.aisleWidthFt);
        setDesign({
          groups,
          facility,
          safetyElements: Array.isArray(data.safetyElements) ? data.safetyElements : [],
          buildingFeatures: sanitizeBuildingFeatures(data.buildingFeatures),
          manualBomLines: sanitizeManualBomLines(data.manualBomLines),
          activeGroupId: groups[0].id,
          selectedItems: [],
        });
        return null;
      },

      applyImportedLayout: (next) => {
        const facility = sanitizeFacility({ ...DEFAULT_FACILITY, ...next.facility });
        const groups = next.groups.length
          ? layout(next.groups, facility.aisleWidthFt)
          : get().groups;
        setDesign({
          facility,
          groups,
          activeGroupId: next.activeGroupId || groups[0]?.id || get().activeGroupId,
          selectedItems: [],
          ...(next.safetyElements ? { safetyElements: next.safetyElements } : {}),
          ...(next.buildingFeatures
            ? { buildingFeatures: sanitizeBuildingFeatures(next.buildingFeatures) }
            : {}),
          ...(next.manualBomLines
            ? { manualBomLines: sanitizeManualBomLines(next.manualBomLines) }
            : {}),
          ...(next.backdrop !== undefined ? { planBackdrop: next.backdrop } : {}),
        });
      },

      resetDemo: () => {
        set({
          ...freshWorkingDesign(),
          facility: {
            ...DEFAULT_FACILITY,
            outline: null,
            interiorWalls: [],
            chainLinkFences: [],
          },
          viewReset: get().viewReset + 1,
          planBackdrop: null,
          selectedItems: [],
          undoStack: [],
          redoStack: [],
          dragOrigin: null,
        });
        set({ cleanFingerprint: designFingerprint(get().getSnapshot()) });
        clearPlanOverlayStorage();
      },

      startNewLayout: () => {
        const next = newLayoutDesign();
        set({
          ...next,
          viewReset: get().viewReset + 1,
          planBackdrop: null,
          importEpoch: get().importEpoch + 1,
          undoStack: [],
          redoStack: [],
          dragOrigin: null,
        });
        set({ cleanFingerprint: designFingerprint(get().getSnapshot()) });
        clearPlanOverlayStorage();
      },

      updatePartNumber: (groupId, key, val) =>
        setDesign({
          groups: get().groups.map((g) => {
            if (g.id !== groupId) return g;
            const next = { ...g, partNumbers: { ...g.partNumbers, [key]: val } };
            const priced = alignUnitPrices(next, g);
            return {
              ...next,
              unitPrices: priced.unitPrices,
              priceAnchors: priced.priceAnchors,
            };
          }),
        }),

      updateUnitPrice: (groupId, key, val) =>
        setDesign({
          groups: get().groups.map((g) => {
            if (g.id !== groupId) return g;
            const priced = setPriceAnchor(g, key, val);
            return { ...g, unitPrices: priced.unitPrices, priceAnchors: priced.priceAnchors };
          }),
        }),

      addManualBomLine: () =>
        setDesign({ manualBomLines: [...get().manualBomLines, newManualBomLine()] }),

      updateManualBomLine: (id, patch) =>
        setDesign({
          manualBomLines: get().manualBomLines.map((line) => {
            if (line.id !== id) return line;
            const next = { ...line, ...patch, id: line.id };
            const qty = Number(next.qty);
            const unitPrice = Number(next.unitPrice);
            return {
              ...next,
              qty: Number.isFinite(qty) && qty > 0 ? qty : 1,
              unitPrice: Number.isFinite(unitPrice) ? unitPrice : 0,
            };
          }),
        }),

      removeManualBomLine: (id) =>
        setDesign({ manualBomLines: get().manualBomLines.filter((line) => line.id !== id) }),

      getSnapshot: () => {
        const s = get();
        return {
          groups: structuredClone(s.groups),
          facility: { ...s.facility },
          safetyElements: structuredClone(s.safetyElements),
          buildingFeatures: structuredClone(s.buildingFeatures),
          manualBomLines: structuredClone(s.manualBomLines),
          activeGroupId: s.activeGroupId,
          showPallets: s.showPallets,
          showDimensions: s.showDimensions,
          showLabels: s.showLabels,
        };
      },

      applySnapshot: (state, name, link) => {
        const facility = sanitizeFacility({ ...DEFAULT_FACILITY, ...state.facility });
        setDesign({
          groups: layout(state.groups, facility.aisleWidthFt),
          facility,
          safetyElements: state.safetyElements ?? [],
          buildingFeatures: sanitizeBuildingFeatures(state.buildingFeatures),
          manualBomLines: sanitizeManualBomLines(state.manualBomLines),
          activeGroupId: state.activeGroupId || state.groups[0]?.id || "G1",
          showPallets: state.showPallets ?? get().showPallets,
          showDimensions: state.showDimensions ?? get().showDimensions,
          showLabels: state.showLabels ?? get().showLabels,
          selectedItems: [],
          ...(name !== undefined ? { currentDesignName: name } : {}),
          ...(link
            ? {
                currentProjectId: link.projectId,
                currentProjectName: link.projectName,
                currentDesignId: link.designId,
              }
            : {}),
        });
        set({ cleanFingerprint: designFingerprint(get().getSnapshot()) });
      },

      setCurrentDesignName: (currentDesignName) => setDesign({ currentDesignName }),

      setDesignLink: (link) => setDesign(link),

      markClean: () => set({ cleanFingerprint: designFingerprint(get().getSnapshot()) }),

      isWorkingDirty: () => {
        const clean = get().cleanFingerprint;
        if (!clean) return false;
        return designFingerprint(get().getSnapshot()) !== clean;
      },

      detachDesign: () => {
        setDesign({
          currentProjectId: null,
          currentProjectName: null,
          currentDesignId: null,
          currentDesignName: null,
        });
        set({ cleanFingerprint: designFingerprint(freshDesignSnapshot()) });
      },

      establishBaseline: () => {
        const current = get();
        let storage: { getItem(key: string): string | null; setItem(key: string, value: string): void } | null =
          null;
        try {
          if (typeof localStorage !== "undefined") storage = localStorage;
        } catch {
          storage = null;
        }
        if (!storage) {
          set({ cleanFingerprint: designFingerprint(freshDesignSnapshot()) });
          return;
        }
        const library = loadProjectLibrary(storage);
        const saved = findDesign(library, current.currentProjectId, current.currentDesignId);
        set({
          cleanFingerprint: designFingerprint(saved ? saved.design.state : freshDesignSnapshot()),
        });
      },

      undo: () => {
        const current = get();
        if (current.dragOrigin) return;
        const step = undoStep(
          { past: current.undoStack, future: current.redoStack },
          designDoc(current),
        );
        if (!step) return;
        set({
          ...step.current,
          undoStack: step.history.past,
          redoStack: step.history.future,
          selectedItems: [],
          dragOrigin: null,
        });
      },

      redo: () => {
        const current = get();
        if (current.dragOrigin) return;
        const step = redoStep(
          { past: current.undoStack, future: current.redoStack },
          designDoc(current),
        );
        if (!step) return;
        set({
          ...step.current,
          undoStack: step.history.past,
          redoStack: step.history.future,
          selectedItems: [],
          dragOrigin: null,
        });
      },

      beginDragHistory: () => {
        const current = get();
        if (current.dragOrigin) return;
        set({ dragOrigin: designDoc(current) });
      },

      endDragHistory: () => {
        const current = get();
        const origin = current.dragOrigin;
        if (!origin) return;
        const now = designDoc(current);
        if (sameDoc(origin, now)) {
          set({ dragOrigin: null });
          return;
        }
        const history = pushPast({ past: current.undoStack, future: current.redoStack }, origin);
        set({
          undoStack: history.past,
          redoStack: history.future,
          dragOrigin: null,
        });
      },

      cancelDragHistory: () => {
        const current = get();
        const origin = current.dragOrigin;
        if (!origin) return;
        set({
          ...origin,
          undoStack: current.undoStack,
          redoStack: current.redoStack,
          dragOrigin: null,
          selectedItems: current.selectedItems,
        });
      },
    };
    },
    {
      name: "rackcraft-pro-v2",
      skipHydration: true,
      merge: (persisted, current) => {
        if (!persisted || typeof persisted !== "object") return current;
        const p = persisted as Partial<RackStore>;
        const aisle = p.facility?.aisleWidthFt ?? current.facility.aisleWidthFt;
        const groups = Array.isArray(p.groups)
          ? layout(p.groups, aisle)
          : current.groups;
        const facility = sanitizeFacility({
          ...current.facility,
          ...p.facility,
          aisleWidthFt: aisle,
        });
        return {
          ...current,
          ...p,
          facility,
          groups,
          safetyElements: Array.isArray(p.safetyElements) ? p.safetyElements : [],
          buildingFeatures: sanitizeBuildingFeatures(p.buildingFeatures),
          manualBomLines: sanitizeManualBomLines(p.manualBomLines),
          selectedItems: [],
          measurementsMode: p.measurementsMode ?? "selected",
          currentProjectId: typeof p.currentProjectId === "string" ? p.currentProjectId : null,
          currentProjectName: typeof p.currentProjectName === "string" ? p.currentProjectName : null,
          currentDesignId: typeof p.currentDesignId === "string" ? p.currentDesignId : null,
          cleanFingerprint: null,
      elevationRowIndex: 0,
      selectedBayIndex: 0,
          undoStack: [],
          redoStack: [],
          dragOrigin: null,
          planBackdrop: null,
          importEpoch: 0,
        };
      },
      version: 1,
      migrate: (persisted, version) =>
        migrateRackPersistState(
          (persisted && typeof persisted === "object" ? persisted : {}) as Record<string, unknown>,
          version,
        ),
      partialize: (s) => ({
        groups: s.groups,
        activeGroupId: s.activeGroupId,
        facility: s.facility,
        safetyElements: s.safetyElements,
        buildingFeatures: s.buildingFeatures,
        manualBomLines: s.manualBomLines,
        showPallets: s.showPallets,
        showDimensions: s.showDimensions,
        showLabels: s.showLabels,
        measurementsMode: s.measurementsMode,
        currentDesignName: s.currentDesignName,
        currentProjectId: s.currentProjectId,
        currentProjectName: s.currentProjectName,
        currentDesignId: s.currentDesignId,
      }),
    },
  ),
);

function clearPlanOverlayStorage() {
  try {
    if (typeof localStorage !== "undefined") scrubPersistedPlanOverlay(localStorage);
  } catch {
    /* private mode */
  }
  clearOverlayDatabases();
}

export function useActiveGroup(): ConfigGroup {
  return useRackStore((s) => {
    return s.groups.find((g) => g.id === s.activeGroupId) ?? s.groups[0];
  });
}
