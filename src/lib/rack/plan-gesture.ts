import type { Facility } from "./types.ts";
import { canvasToFeet, computeFloorPlanView } from "./plan-view.ts";

export interface PlanGestureStart {
  dist: number;
  zoom: number;
  panX: number;
  panY: number;
  midX: number;
  midY: number;
}

/**
 * Two-finger camera. The world point under the starting midpoint stays under
 * the moving midpoint, and the finger distance scales the zoom around it.
 * A spread with no slide is a pinch. A slide with no spread is a pan.
 */
export function planGestureCamera(
  start: PlanGestureStart,
  midX: number,
  midY: number,
  dist: number,
  width: number,
  height: number,
  facility: Pick<Facility, "widthFt" | "lengthFt">,
): { zoom: number; panX: number; panY: number } {
  const zoom =
    start.dist < 8
      ? start.zoom
      : Math.min(6, Math.max(0.4, start.zoom * (Math.max(dist, 1) / start.dist)));
  const startView = computeFloorPlanView(
    width,
    height,
    facility,
    start.zoom,
    start.panX,
    start.panY,
  );
  const anchor = canvasToFeet(start.midX, start.midY, startView);
  const scale = (startView.scale / Math.max(start.zoom, 0.001)) * zoom;
  const facPxW = facility.widthFt * scale;
  const facPxL = facility.lengthFt * scale;
  return {
    zoom,
    panX: midX - anchor.xFt * scale - (width - facPxW) / 2,
    panY: midY - anchor.yFt * scale - (height - facPxL) / 2,
  };
}
