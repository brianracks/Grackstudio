import {
  clusterRackRows,
  dedupePoints,
  dist,
  dropCollinearVertices,
  fitRackRectangle,
  polygonArea,
  type RackRowDraft,
  type Segment,
} from "./geometry.ts";
import { lockMeasuredWalls } from "./measure.ts";
import { outerPerimeter } from "./perimeter.ts";
import { mergeSpecs, parseRackSpec, specHasDetail } from "./specs.ts";
import type {
  DrawingSource,
  InterpretedPlan,
  InterpretedRack,
  InterpretedWall,
  RackSpec,
  SrcPath,
  SrcPoint,
  SrcText,
} from "./types.ts";

const WALL_LAYER = /wall/i;
const RACK_LAYER = /rack|pallet|storage|shelv/i;
const IGNORED_LAYER = /defpoints|grid|dimen|annot|title|border|viewport|notes?/i;

function isWallLayer(layer: string): boolean {
  return WALL_LAYER.test(layer);
}

function isRackLayer(layer: string): boolean {
  return RACK_LAYER.test(layer);
}

function scalePoint(point: SrcPoint, factor: number): SrcPoint {
  return { x: point.x * factor, y: point.y * factor };
}

function unscalePoint(point: SrcPoint, factor: number): SrcPoint {
  return { x: point.x / factor, y: point.y / factor };
}

function edgeLengths(points: SrcPoint[], closed: boolean, feetPerUnit: number): number[] {
  const lengths: number[] = [];
  for (let i = 1; i < points.length; i++) {
    lengths.push(dist(points[i - 1], points[i]) * feetPerUnit);
  }
  if (closed && points.length > 2) {
    lengths.push(dist(points[points.length - 1], points[0]) * feetPerUnit);
  }
  return lengths.filter((length) => length > 0.05);
}

interface InchPath {
  source: SrcPath;
  points: SrcPoint[];
}

export function interpretDrawing(
  source: DrawingSource,
  feetPerUnit = source.feetPerUnit,
): InterpretedPlan {
  const warnings = [...source.warnings];
  const inchesPerUnit = feetPerUnit * 12;
  if (!(inchesPerUnit > 0)) {
    return {
      walls: [],
      racks: [],
      warnings: [...warnings, "Set a scale before the walls can be measured."],
      feetPerUnit,
      yUp: source.yUp,
      widthFt: 0,
      lengthFt: 0,
    };
  }

  const paths: InchPath[] = source.paths
    .map((path) => ({
      source: path,
      points: dedupePoints(
        path.points.map((point) => scalePoint(point, inchesPerUnit)),
        0.4,
      ),
    }))
    .filter((path) => path.points.length >= 2);

  const hasWallLayer = paths.some((path) => isWallLayer(path.source.layer));
  const rackPaths: InchPath[] = [];
  const wallPaths: InchPath[] = [];
  for (const path of paths) {
    if (isRackPath(path, hasWallLayer)) rackPaths.push(path);
    else if (isWallPath(path, hasWallLayer)) wallPaths.push(path);
  }

  const walls = buildWalls(wallPaths, feetPerUnit, inchesPerUnit);
  const racks = buildRacks(rackPaths, source.texts, inchesPerUnit, warnings);
  const box = overallFeet(walls, racks, feetPerUnit, source.yUp);
  if (walls.length === 0 && racks.length === 0) {
    warnings.push("No walls or racks were detected in that file.");
  }
  return lockMeasuredWalls(
    {
      walls,
      racks,
      warnings,
      feetPerUnit,
      yUp: source.yUp,
      widthFt: box.widthFt,
      lengthFt: box.lengthFt,
    },
    source.texts,
  );
}

function isRackPath(path: InchPath, hasWallLayer: boolean): boolean {
  if (path.source.rackHint && specHasDetail(path.source.rackHint)) return true;
  if (isRackLayer(path.source.layer)) return true;
  if (isWallLayer(path.source.layer)) return false;
  if (hasWallLayer && path.source.layer && !isRackLayer(path.source.layer)) return false;
  if (IGNORED_LAYER.test(path.source.layer)) return false;
  return fitRackRectangle(path.points, path.source.rackHint) != null;
}

function isWallPath(path: InchPath, hasWallLayer: boolean): boolean {
  if (isRackLayer(path.source.layer)) return false;
  if (hasWallLayer) return isWallLayer(path.source.layer);
  if (IGNORED_LAYER.test(path.source.layer)) return false;
  return true;
}

function buildWalls(
  paths: InchPath[],
  feetPerUnit: number,
  inchesPerUnit: number,
): InterpretedWall[] {
  const segments: Segment[] = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const path of paths) {
    const count = path.source.closed && path.points.length >= 3 ? path.points.length : path.points.length - 1;
    for (let i = 0; i < count; i++) {
      const a = path.points[i];
      const b = path.points[(i + 1) % path.points.length];
      if (dist(a, b) < 1) continue;
      segments.push({ a, b });
      for (const point of [a, b]) {
        minX = Math.min(minX, point.x);
        minY = Math.min(minY, point.y);
        maxX = Math.max(maxX, point.x);
        maxY = Math.max(maxY, point.y);
      }
    }
  }
  const span = Math.max(maxX - minX, maxY - minY, 1);
  const loop = outerPerimeter(segments, Math.max(0.75, span * 0.002));
  if (!loop || loop.length < 3 || polygonArea(loop) < 4) return [];
  const sourcePoints = loop.map((point) => unscalePoint(point, inchesPerUnit));
  return [
    {
      id: "wall-1",
      role: "exterior",
      points: sourcePoints,
      closed: true,
      lengthsFt: edgeLengths(sourcePoints, true, feetPerUnit),
    },
  ];
}

function buildRacks(
  paths: InchPath[],
  texts: SrcText[],
  inchesPerUnit: number,
  warnings: string[],
): InterpretedRack[] {
  const drafts: Array<RackRowDraft & { hint: RackSpec }> = [];
  for (const path of paths) {
    const cleaned = path.source.closed ? dropCollinearVertices(path.points, 0.75) : path.points;
    const fit = fitRackRectangle(cleaned.length >= 4 ? cleaned : path.points, path.source.rackHint);
    if (!fit) continue;
    drafts.push({
      cx: fit.cx,
      cy: fit.cy,
      length: fit.length,
      depth: fit.depth,
      rotation: fit.rotation,
      beamLengthIn: fit.beamLengthIn,
      frameDepthIn: fit.frameDepthIn,
      frameHeightIn: path.source.rackHint?.frameHeightIn,
      elevationsIn: path.source.rackHint?.elevationsIn,
      levelCount: path.source.rackHint?.levelCount,
      bays: fit.bays,
      multiplicity: fit.multiplicity,
      label: path.source.rackHint?.label,
      hint: path.source.rackHint ?? {},
    });
  }

  const clustered = clusterRackRows(drafts).map((row, index) => {
    const source = drafts.find(
      (draft) => Math.abs(draft.cx - row.cx) < 1 && Math.abs(draft.cy - row.cy) < 1,
    );
    return { ...row, hint: source?.hint ?? {}, id: index };
  });

  const notes = texts
    .map((text) => ({
      ...text,
      x: text.x * inchesPerUnit,
      y: text.y * inchesPerUnit,
      spec: parseRackSpec(text.text),
    }))
    .filter((text) => specHasDetail(text.spec));

  const specByRow = clustered.map((row) => row.hint);
  for (const note of notes) {
    let best = -1;
    let bestDist = 25 * 12;
    clustered.forEach((row, rowIndex) => {
      const gap = Math.hypot(note.x - row.cx, note.y - row.cy);
      if (gap < bestDist) {
        bestDist = gap;
        best = rowIndex;
      }
    });
    if (best < 0) continue;
    specByRow[best] = mergeSpecs(specByRow[best], note.spec);
  }

  return clustered.map((row, index) => {
    const spec = specByRow[index];
    const assumed: string[] = [];
    const beam = evenish(spec.beamLengthIn ?? row.beamLengthIn);
    const depth = evenish(spec.frameDepthIn ?? row.frameDepthIn);
    let height = spec.frameHeightIn ?? row.frameHeightIn;
    if (height == null) {
      height = 192;
      assumed.push("frame height 192 in");
    }
    height = evenish(height);
    let elevations = (spec.elevationsIn ?? row.elevationsIn ?? [])
      .map(evenish)
      .filter((n) => n > 0);
    elevations = [...new Set(elevations)].sort((a, b) => a - b);
    if (elevations.length === 0) {
      const count = spec.levelCount ?? row.levelCount ?? 2;
      elevations = defaultElevations(height, count);
      assumed.push(`${count} beam elevations`);
    }
    if (elevations[elevations.length - 1] > height) height = elevations[elevations.length - 1];
    const multiplicity = spec.multiplicity ?? row.multiplicity;
    const bays = spec.bays ?? row.bays;
    if (assumed.length > 0) {
      warnings.push(
        `Rack ${index + 1} is missing ${assumed.join(" and ")}. You can correct it before applying.`,
      );
    }
    return {
      id: `rack-${index + 1}`,
      cx: row.cx / inchesPerUnit,
      cy: row.cy / inchesPerUnit,
      lengthSrc: row.length / inchesPerUnit,
      depthSrc: row.depth / inchesPerUnit,
      rotationDeg: (row.rotation * 180) / Math.PI,
      beamLengthIn: beam,
      frameDepthIn: depth,
      frameHeightIn: height,
      elevationsIn: elevations,
      bays,
      multiplicity,
      label: row.label || `${beam}" beam`,
      assumed,
    };
  });
}

function evenish(n: number): number {
  return Math.round(n / 2) * 2;
}

function defaultElevations(height: number, count: number): number[] {
  const levels = Math.max(1, Math.min(12, count));
  const elevations: number[] = [];
  for (let i = 1; i <= levels; i++) {
    elevations.push(evenish((height * i) / levels));
  }
  elevations[elevations.length - 1] = evenish(height);
  return [...new Set(elevations)].filter((n) => n > 0);
}

function overallFeet(
  walls: InterpretedWall[],
  racks: InterpretedRack[],
  feetPerUnit: number,
  yUp: boolean,
): { widthFt: number; lengthFt: number } {
  const points: SrcPoint[] = [];
  const exterior = walls.filter((wall) => wall.role === "exterior");
  const source = exterior.length > 0 ? exterior : walls;
  for (const wall of source) points.push(...wall.points);
  if (points.length === 0) {
    for (const rack of racks) points.push({ x: rack.cx, y: rack.cy });
  }
  if (points.length === 0) return { widthFt: 0, lengthFt: 0 };
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    const x = point.x * feetPerUnit;
    const y = (yUp ? -point.y : point.y) * feetPerUnit;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  return { widthFt: roundFt(maxX - minX), lengthFt: roundFt(maxY - minY) };
}

function roundFt(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function specKey(
  rack: Pick<
    InterpretedRack,
    "beamLengthIn" | "frameDepthIn" | "frameHeightIn" | "bays" | "multiplicity" | "elevationsIn"
  >,
): string {
  return [
    rack.beamLengthIn,
    rack.frameDepthIn,
    rack.frameHeightIn,
    rack.bays,
    rack.multiplicity,
    rack.elevationsIn.join(","),
  ].join("|");
}
