import DxfParser from "dxf-parser";
import { mergeSpecs, specFromAttribute } from "./specs.ts";
import type { DrawingSource, RackSpec, SrcPath, SrcPoint, SrcText } from "./types.ts";
import { scaleFromNearbyDimensions } from "./measure.ts";
import { feetPerInsunits } from "./units.ts";

interface DxfEntity {
  type?: string;
  layer?: string;
  vertices?: Array<{ x?: number; y?: number; bulge?: number }>;
  shape?: boolean;
  text?: string;
  startPoint?: { x?: number; y?: number };
  position?: { x?: number; y?: number };
  anchorPoint?: { x?: number; y?: number };
  middleOfText?: { x?: number; y?: number };
  name?: string;
  rotation?: number;
  xScale?: number;
  yScale?: number;
  columnCount?: number;
  rowCount?: number;
  columnSpacing?: number;
  rowSpacing?: number;
}

interface ParsedDxf {
  header?: Record<string, unknown>;
  entities?: DxfEntity[];
  blocks?: Record<string, { entities?: DxfEntity[] }>;
}

export interface InsertAttribute {
  tag: string;
  value: string;
}

/** ATTRIB entities are not read by dxf-parser, so they are scanned beside it. */
export function readInsertAttributes(dxf: string): InsertAttribute[][] {
  const lines = dxf.replace(/^\uFEFF/, "").split(/\r?\n/);
  const groups: Array<{ code: string; value: string }> = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    groups.push({ code: lines[i].trim(), value: lines[i + 1].trim() });
  }
  let section = "";
  const inserts: InsertAttribute[][] = [];
  let open: InsertAttribute[] | null = null;
  let attrib: { tag: string; value: string } | null = null;
  const flushAttrib = () => {
    if (attrib && open && (attrib.tag || attrib.value)) open.push(attrib);
    attrib = null;
  };
  for (let i = 0; i < groups.length; i++) {
    const group = groups[i];
    if (group.code === "0" && group.value === "SECTION") {
      const name = groups[i + 1];
      if (name?.code === "2") section = name.value;
    }
    if (group.code === "0" && group.value === "ENDSEC") section = "";
    if (section !== "ENTITIES") continue;
    if (group.code !== "0") {
      if (attrib) {
        if (group.code === "2") attrib.tag = group.value;
        if (group.code === "1") attrib.value = group.value;
      }
      continue;
    }
    flushAttrib();
    if (group.value === "INSERT") {
      open = [];
      inserts.push(open);
    } else if (group.value === "ATTRIB" && open) {
      attrib = { tag: "", value: "" };
    } else if (group.value === "SEQEND") {
      open = null;
    }
  }
  flushAttrib();
  return inserts;
}

function pointOf(vertex: { x?: number; y?: number } | undefined): SrcPoint | null {
  if (!vertex || typeof vertex.x !== "number" || typeof vertex.y !== "number") return null;
  return { x: vertex.x, y: vertex.y };
}

function entityPaths(entity: DxfEntity): SrcPath[] {
  const layer = entity.layer || "0";
  if (entity.type === "LINE" || entity.type === "LWPOLYLINE" || entity.type === "POLYLINE") {
    const points = (entity.vertices ?? [])
      .map((vertex) => pointOf(vertex))
      .filter((point): point is SrcPoint => point !== null);
    if (points.length < 2) return [];
    const bulged = (entity.vertices ?? []).some((vertex) => Math.abs(vertex.bulge ?? 0) > 0.05);
    return [
      {
        layer,
        points,
        closed: entity.type === "LINE" ? false : Boolean(entity.shape),
        rackHint: bulged ? undefined : undefined,
      },
    ];
  }
  return [];
}

function transformPoint(point: SrcPoint, insert: DxfEntity, column: number, row: number): SrcPoint {
  const sx = insert.xScale || 1;
  const sy = insert.yScale || 1;
  const rotation = ((insert.rotation || 0) * Math.PI) / 180;
  const x = point.x * sx;
  const y = point.y * sy;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const origin = insert.position ?? { x: 0, y: 0 };
  return {
    x: x * cos - y * sin + (origin.x ?? 0) + column * (insert.columnSpacing || 0),
    y: x * sin + y * cos + (origin.y ?? 0) + row * (insert.rowSpacing || 0),
  };
}

function hintFromAttributes(attributes: InsertAttribute[]): RackSpec {
  return attributes.reduce<RackSpec>(
    (spec, attribute) => mergeSpecs(spec, specFromAttribute(attribute.tag, attribute.value)),
    {},
  );
}

export function parseDxfText(
  dxf: string,
  fileName: string,
): { ok: true; source: DrawingSource } | { ok: false; error: string } {
  let parsed: ParsedDxf;
  try {
    parsed = new DxfParser().parseSync(dxf) as ParsedDxf;
  } catch {
    return {
      ok: false,
      error: "That DXF could not be read. Export it as an ASCII DXF and try again.",
    };
  }
  if (!parsed || !Array.isArray(parsed.entities)) {
    return { ok: false, error: "That DXF has no drawing entities." };
  }

  const unitCode = Number(parsed.header?.$INSUNITS ?? 0);
  const units = feetPerInsunits(Number.isFinite(unitCode) ? unitCode : 0);
  const warnings: string[] = [];
  if (!units.known) {
    warnings.push(`The DXF unit is ${units.unitName}. Confirm the scale before applying.`);
  }
  let curveCount = 0;
  const paths: SrcPath[] = [];
  const texts: SrcText[] = [];
  const attributes = readInsertAttributes(dxf);
  let insertIndex = 0;

  const consume = (
    entity: DxfEntity,
    hint?: RackSpec,
    transform?: (point: SrcPoint) => SrcPoint,
  ) => {
    if (
      entity.type === "ARC" ||
      entity.type === "CIRCLE" ||
      entity.type === "SPLINE" ||
      entity.type === "ELLIPSE"
    ) {
      curveCount += 1;
      return;
    }
    if (entity.type === "TEXT" || entity.type === "MTEXT" || entity.type === "DIMENSION") {
      const at =
        entity.type === "MTEXT"
          ? entity.position
          : entity.type === "DIMENSION"
            ? (entity.middleOfText ?? entity.anchorPoint ?? entity.position)
            : entity.startPoint;
      const point = pointOf(at);
      if (point && entity.text) {
        const placed = transform ? transform(point) : point;
        texts.push({ x: placed.x, y: placed.y, text: entity.text, layer: entity.layer || "0" });
      }
      return;
    }
    if ((entity.vertices ?? []).some((vertex) => Math.abs(vertex.bulge ?? 0) > 0.05))
      curveCount += 1;
    for (const path of entityPaths(entity)) {
      paths.push({
        ...path,
        points: transform ? path.points.map(transform) : path.points,
        rackHint: hint ?? path.rackHint,
      });
    }
  };

  for (const entity of parsed.entities) {
    if (entity.type === "INSERT" && entity.name) {
      const block = parsed.blocks?.[entity.name];
      const hint = hintFromAttributes(attributes[insertIndex] ?? []);
      insertIndex += 1;
      const columns = Math.max(1, entity.columnCount || 1);
      const rows = Math.max(1, entity.rowCount || 1);
      const blockEntities = block?.entities ?? [];
      if (blockEntities.length === 0 && specHas(hint)) {
        const origin = pointOf(entity.position) ?? { x: 0, y: 0 };
        paths.push({
          layer: entity.layer || "0",
          points: [origin, { x: origin.x + 1, y: origin.y }],
          closed: false,
          rackHint: hint,
        });
      }
      for (let row = 0; row < rows; row++) {
        for (let column = 0; column < columns; column++) {
          for (const child of blockEntities) {
            consume(child, hint, (point) => transformPoint(point, entity, column, row));
          }
        }
      }
      continue;
    }
    consume(entity);
  }

  if (curveCount > 0) {
    warnings.push(
      `${curveCount} curved entit${curveCount === 1 ? "y was" : "ies were"} drawn as straight segments.`,
    );
  }
  if (paths.length === 0 && texts.length === 0) {
    return { ok: false, error: "That DXF has no lines, polylines, or text to import." };
  }

  const measured = units.known ? null : scaleFromNearbyDimensions(paths, texts);
  if (measured) {
    warnings.push("Scale was taken from the dimension text because the DXF units were not set.");
  }
  return {
    ok: true,
    source: {
      kind: "dxf",
      fileName,
      unitName: units.unitName,
      feetPerUnit: measured ?? units.feetPerUnit,
      yUp: true,
      paths,
      texts,
      warnings,
      needsScale: !units.known && measured == null,
      scaleNote: measured ? "Matched to dimension text" : null,
    },
  };
}

function specHas(spec: RackSpec): boolean {
  return spec.beamLengthIn != null || spec.frameDepthIn != null || spec.frameHeightIn != null;
}
