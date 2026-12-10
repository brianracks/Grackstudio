import type { Facility } from "./types.ts";

export interface FloorPlanView {
  scale: number;
  startX: number;
  startY: number;
  facPxW: number;
  facPxL: number;
}

export function computeFloorPlanView(
  width: number,
  height: number,
  facility: Pick<Facility, "widthFt" | "lengthFt">,
  zoom = 1,
  panX = 0,
  panY = 0,
): FloorPlanView {
  const baseScale = Math.min((width - 120) / facility.widthFt, (height - 120) / facility.lengthFt);
  const scale = baseScale * zoom;
  const facPxW = facility.widthFt * scale;
  const facPxL = facility.lengthFt * scale;
  return {
    scale,
    startX: (width - facPxW) / 2 + panX,
    startY: (height - facPxL) / 2 + panY,
    facPxW,
    facPxL,
  };
}

export function canvasToFeet(
  x: number,
  y: number,
  view: FloorPlanView,
): { xFt: number; yFt: number } {
  return {
    xFt: (x - view.startX) / view.scale,
    yFt: (y - view.startY) / view.scale,
  };
}
