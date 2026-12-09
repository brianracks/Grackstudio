import { detectPlanLines } from "./image-outline.ts";
import { scaleFromNearbyDimensions } from "./measure.ts";
import type { SrcPath, SrcText } from "./types.ts";

export interface RasterTrace {
  paths: SrcPath[];
  feetPerUnit: number;
  needsScale: boolean;
  scaleNote: string | null;
  warnings: string[];
}

/**
 * Turn dark straight runs into wall paths and, when measurement text is nearby,
 * a feet-per-pixel scale. `toSource` maps the analyzed pixels back to the photo.
 */
export function traceRasterPlan(
  width: number,
  height: number,
  rgba: Uint8ClampedArray,
  texts: SrcText[],
  toSource = 1,
): RasterTrace | null {
  const lines = detectPlanLines(width, height, rgba);
  if (lines.length === 0) return null;
  const paths: SrcPath[] = lines.map((points, index) => ({
    layer: "WALL",
    points: points.map((point) => ({ x: point.x * toSource, y: point.y * toSource })),
    closed: index === 0 && points.length >= 4,
  }));
  const scaledTexts = texts.map((text) => ({
    ...text,
    x: text.x / toSource,
    y: text.y / toSource,
  }));
  const feetPerPixel = scaleFromNearbyDimensions(
    paths.map((path) => ({
      ...path,
      points: path.points.map((point) => ({ x: point.x / toSource, y: point.y / toSource })),
    })),
    scaledTexts,
  );
  const feetPerUnit = feetPerPixel != null ? feetPerPixel / toSource : 0;
  const closed = paths.filter((path) => path.closed).length;
  const open = paths.length - closed;
  return {
    paths,
    feetPerUnit,
    needsScale: !(feetPerUnit > 0),
    scaleNote: feetPerUnit > 0 ? "Matched to dimension text" : null,
    warnings:
      feetPerUnit > 0
        ? [
            `Traced ${closed + open} wall${closed + open === 1 ? "" : "s"} and set the scale from the measurements on the plan.`,
          ]
        : [
            `Traced ${closed + open} wall${closed + open === 1 ? "" : "s"}, but no measurement text matched a line. Set the scale from two points.`,
          ],
  };
}
