import { DEMO_GROUPS, DEFAULT_FACILITY } from "../defaults.ts";
import { colorForIndex, hydrateGroup, nextGroupId, rowFootprint } from "../geometry.ts";
import { sanitizeBuildingFeatures } from "../building-features.ts";
import { sanitizeManualBomLines } from "../manual-bom.ts";
import type { ConfigGroup, Facility, PlanPoint } from "../types.ts";
import type {
  AppliedImport,
  DrawingSource,
  InterpretedPlan,
  InterpretedRack,
  InterpretedWall,
  PlanBackdrop,
  ProjectPayload,
  ProjectSource,
} from "./types.ts";

export interface DesignSlice {
  facility: Facility;
  groups: ConfigGroup[];
  safetyElements: AppliedImport["safetyElements"];
  buildingFeatures: AppliedImport["buildingFeatures"];
  manualBomLines: AppliedImport["manualBomLines"];
}

export interface ApplyChoices {
  mode: "replace" | "add";
  disabledWallIds?: ReadonlySet<string>;
  disabledRackIds?: ReadonlySet<string>;
  rackEdits?: Readonly<
    Record<
      string,
      Partial<
        Pick<
          InterpretedRack,
          | "beamLengthIn"
          | "frameDepthIn"
          | "frameHeightIn"
          | "elevationsIn"
          | "multiplicity"
          | "bays"
        >
      >
    >
  >;
}

function planPoint(point: { x: number; y: number }, feetPerUnit: number, yUp: boolean): PlanPoint {
  return {
    xFt: point.x * feetPerUnit,
    yFt: (yUp ? -point.y : point.y) * feetPerUnit,
  };
}

function boundsOf(points: PlanPoint[]): {
  minX: number;
  minY: number;
  widthFt: number;
  lengthFt: number;
} {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point.xFt);
    minY = Math.min(minY, point.yFt);
    maxX = Math.max(maxX, point.xFt);
    maxY = Math.max(maxY, point.yFt);
  }
  if (!Number.isFinite(minX)) return { minX: 0, minY: 0, widthFt: 0, lengthFt: 0 };
  return { minX, minY, widthFt: maxX - minX, lengthFt: maxY - minY };
}

function shift(point: PlanPoint, originX: number, originY: number): PlanPoint {
  return { xFt: round3(point.xFt - originX), yFt: round3(point.yFt - originY) };
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function newId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.round(Math.random() * 1e6)}`;
}

function enabledWalls(plan: InterpretedPlan, disabled?: ReadonlySet<string>): InterpretedWall[] {
  return plan.walls.filter((wall) => !disabled?.has(wall.id));
}

function editedRacks(plan: InterpretedPlan, choices: ApplyChoices): InterpretedRack[] {
  return plan.racks
    .filter((rack) => !choices.disabledRackIds?.has(rack.id))
    .map((rack) => {
      const edit = choices.rackEdits?.[rack.id];
      if (!edit) return rack;
      const elevations = edit.elevationsIn?.filter((value) => value > 0) ?? rack.elevationsIn;
      const height = Math.max(edit.frameHeightIn ?? rack.frameHeightIn, ...elevations, 0);
      return {
        ...rack,
        ...edit,
        elevationsIn: [...elevations].sort((a, b) => a - b),
        frameHeightIn: height,
      };
    });
}

function rotationOf(sourceDeg: number, yUp: boolean): number {
  const rad = (sourceDeg * Math.PI) / 180;
  const dx = Math.cos(rad);
  const dy = yUp ? -Math.sin(rad) : Math.sin(rad);
  let deg = (Math.atan2(dy, dx) * 180) / Math.PI;
  if (deg < 0) deg += 360;
  if (deg < 0.01 || deg > 359.99) return 0;
  return Math.round(deg * 1000) / 1000;
}

function buildGroups(
  racks: InterpretedRack[],
  existing: ConfigGroup[],
  origin: PlanPoint,
  feetPerUnit: number,
  yUp: boolean,
): ConfigGroup[] {
  const buckets = new Map<string, InterpretedRack[]>();
  for (const rack of racks) {
    const key = [
      rack.beamLengthIn,
      rack.frameDepthIn,
      rack.frameHeightIn,
      rack.bays,
      rack.multiplicity,
      rack.elevationsIn.join(","),
    ].join("|");
    const list = buckets.get(key) ?? [];
    list.push(rack);
    buckets.set(key, list);
  }
  const made: ConfigGroup[] = [];
  for (const rows of buckets.values()) {
    const spec = rows[0];
    const id = nextGroupId([...existing, ...made]);
    const sample: ConfigGroup = {
      ...DEMO_GROUPS[0],
      id,
      name: `${spec.beamLengthIn}" × ${spec.frameDepthIn}" × ${spec.frameHeightIn}"`,
      manufacturer: "Custom",
      visibleInFloorPlan: true,
      colorAccent: colorForIndex(existing.length + made.length),
      numRows: rows.length,
      baysPerRow: spec.bays,
      isDoubleRow: spec.multiplicity >= 2,
      rowMultiplicity: spec.multiplicity,
      rowSpacerLength: 12,
      uprightHeight: spec.frameHeightIn,
      uprightDepth: spec.frameDepthIn,
      beamLength: spec.beamLengthIn,
      hasColumnProtectors: false,
      hasEndProtectors: false,
      beamLevels: spec.elevationsIn.map((height, index) => ({
        height,
        faceHeight: '4"',
        pinType: "4P",
        description: `Level ${index + 1}`,
      })),
      rowLayouts: rows.map((row, index) => {
        const center = shift(
          planPoint({ x: row.cx, y: row.cy }, feetPerUnit, yUp),
          origin.xFt,
          origin.yFt,
        );
        const footprint = rowFootprint({
          ...DEMO_GROUPS[0],
          baysPerRow: spec.bays,
          beamLength: spec.beamLengthIn,
          uprightDepth: spec.frameDepthIn,
          rowMultiplicity: spec.multiplicity,
          isDoubleRow: spec.multiplicity >= 2,
          rowSpacerLength: 12,
        });
        return {
          id: `R${index + 1}`,
          xFt: round3(center.xFt - footprint.lengthFt / 2),
          yFt: round3(center.yFt - footprint.depthFt / 2),
          rotation: rotationOf(row.rotationDeg, yUp),
        };
      }),
    };
    made.push(hydrateGroup(sample, existing.length + made.length));
  }
  return made;
}

function wallChain(
  wall: InterpretedWall,
  feetPerUnit: number,
  yUp: boolean,
  origin: PlanPoint,
): PlanPoint[] {
  const points = wall.points.map((point) =>
    shift(planPoint(point, feetPerUnit, yUp), origin.xFt, origin.yFt),
  );
  if (wall.closed && points.length >= 3) {
    const first = points[0];
    const last = points[points.length - 1];
    if (first.xFt !== last.xFt || first.yFt !== last.yFt) points.push({ ...first });
  }
  return points;
}

export function designFromPlan(
  plan: InterpretedPlan,
  source: Pick<DrawingSource, "yUp" | "feetPerUnit" | "image" | "kind">,
  current: DesignSlice,
  choices: ApplyChoices,
): AppliedImport {
  const walls = enabledWalls(plan, choices.disabledWallIds);
  const racks = editedRacks(plan, choices);
  const exterior = walls.find((wall) => wall.role === "exterior") ?? null;
  const reference = exterior ? [exterior] : walls;
  const referencePoints = reference.flatMap((wall) =>
    wall.points.map((point) => planPoint(point, plan.feetPerUnit, plan.yUp)),
  );
  const box = boundsOf(
    referencePoints.length > 0
      ? referencePoints
      : racks.map((rack) => planPoint({ x: rack.cx, y: rack.cy }, plan.feetPerUnit, plan.yUp)),
  );
  const origin = { xFt: box.minX, yFt: box.minY };
  const widthFt = Math.max(10, round3(box.widthFt || current.facility.widthFt));
  const lengthFt = Math.max(10, round3(box.lengthFt || current.facility.lengthFt));
  const groups = buildGroups(
    racks,
    choices.mode === "add" ? current.groups : [],
    origin,
    plan.feetPerUnit,
    plan.yUp,
  );
  const interior = walls
    .filter((wall) => wall !== exterior)
    .map((wall) => ({
      id: newId("import-wall"),
      points: wallChain(wall, plan.feetPerUnit, plan.yUp, origin),
    }))
    .filter((wall) => wall.points.length >= 2);
  const outline =
    exterior && exterior.points.length >= 3
      ? exterior.points.map((point) =>
          shift(planPoint(point, plan.feetPerUnit, plan.yUp), origin.xFt, origin.yFt),
        )
      : null;

  let backdrop: PlanBackdrop | null = null;
  if (source.image && source.kind === "image" && plan.feetPerUnit > 0) {
    const topLeft = shift(
      planPoint({ x: 0, y: 0 }, plan.feetPerUnit, false),
      origin.xFt,
      origin.yFt,
    );
    backdrop = {
      dataUrl: source.image.dataUrl,
      xFt: topLeft.xFt,
      yFt: topLeft.yFt,
      widthFt: source.image.widthPx * plan.feetPerUnit,
      lengthFt: source.image.heightPx * plan.feetPerUnit,
    };
  }

  if (choices.mode === "add") {
    const facility: Facility = {
      ...current.facility,
      widthFt: Math.max(current.facility.widthFt, widthFt),
      lengthFt: Math.max(current.facility.lengthFt, lengthFt),
      interiorWalls: [
        ...(current.facility.interiorWalls ?? []),
        ...interior,
        ...(outline && outline.length >= 3
          ? [{ id: newId("import-shell"), points: [...outline, outline[0]] }]
          : []),
      ],
    };
    return {
      facility,
      groups: groups.length > 0 ? [...current.groups, ...groups] : current.groups,
      activeGroupId: groups[0]?.id ?? current.groups[0]?.id,
      backdrop: backdrop ?? undefined,
    };
  }

  const facility: Facility = {
    ...current.facility,
    widthFt,
    lengthFt,
    outline,
    interiorWalls: interior,
  };
  return {
    facility,
    groups: groups.length > 0 ? groups : current.groups,
    activeGroupId: groups[0]?.id ?? current.groups[0]?.id,
    backdrop,
  };
}

export function designFromProject(
  source: ProjectSource,
  current: DesignSlice,
  choices: {
    mode: "replace" | "add";
    disabledGroupIds?: ReadonlySet<string>;
    disabledWallIds?: ReadonlySet<string>;
  },
): AppliedImport {
  const payload: ProjectPayload = source.payload;
  const picked = payload.groups.filter((group) => !choices.disabledGroupIds?.has(group.id));
  const imported = { ...DEFAULT_FACILITY, ...payload.facility };
  const interior = (imported.interiorWalls ?? []).filter(
    (wall) => !choices.disabledWallIds?.has(wall.id),
  );
  if (choices.mode === "add") {
    const renamed = renameGroups(picked, current.groups);
    return {
      facility: {
        ...current.facility,
        widthFt: Math.max(current.facility.widthFt, imported.widthFt),
        lengthFt: Math.max(current.facility.lengthFt, imported.lengthFt),
        interiorWalls: [...(current.facility.interiorWalls ?? []), ...interior],
      },
      groups: [...current.groups, ...renamed],
      activeGroupId: renamed[0]?.id ?? current.groups[0]?.id,
      backdrop: null,
    };
  }
  const keptWalls = choices.disabledWallIds?.has("exterior") ? null : (imported.outline ?? null);
  return {
    facility: {
      ...imported,
      outline: keptWalls,
      interiorWalls: interior,
    },
    groups: picked.length > 0 ? picked : current.groups,
    safetyElements: payload.safetyElements ?? [],
    buildingFeatures: sanitizeBuildingFeatures(payload.buildingFeatures),
    manualBomLines: sanitizeManualBomLines(payload.manualBomLines),
    activeGroupId: (picked[0] ?? current.groups[0])?.id,
    backdrop: null,
  };
}

function renameGroups(incoming: ConfigGroup[], existing: ConfigGroup[]): ConfigGroup[] {
  const ids = new Set(existing.map((group) => group.id));
  const renamed: ConfigGroup[] = [];
  for (const group of incoming) {
    let id = group.id;
    if (ids.has(id)) id = nextGroupId([...existing, ...renamed]);
    ids.add(id);
    renamed.push({ ...group, id });
  }
  return renamed;
}
