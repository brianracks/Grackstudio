import {
  Minus,
  Plus,
  RotateCw,
  Ruler,
  Trash2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import {
  canvasToFeet,
  drawFloorPlan,
  hitTestFloorPlan,
  itemsInMarquee,
  type FloorPlanView as View,
  type MarqueeRect,
} from "@/lib/rack/floorplan";
import {
  detectPlanLines,
  segmentsOfPaths,
  snapToGuides,
} from "@/lib/rack/import/image-outline";
import { planGestureCamera } from "@/lib/rack/plan-gesture";
import {
  floorPlanPointerAction,
  isItemSelected,
  itemsInBox,
  mergeFloorPlanSelection,
  wholeGroupSelection,
} from "@/lib/rack/plan-select";
import { ChainLinkFields } from "@/components/rack/ChainLinkFields";
import { GuardRailFields } from "@/components/rack/GuardRailFields";
import {
  FENCE_DEFAULT_HEIGHT_FT,
  FENCE_HEIGHT_OPTIONS,
  fenceLayout,
  hitChainLinkGate,
  hitChainLinkSegment,
  resolvedGates,
  normalizeFenceHeight,
} from "@/lib/rack/chain-link";
import { calculateCapacity } from "@/lib/rack/geometry";
import { normalizeRailLength, normalizeSectionCount } from "@/lib/rack/guard-rail";
import {
  closeToleranceFt,
  formatPlanLength,
  parsePlanLength,
  hitWallSegment,
  isNearPlanPoint,
  nextPlanPoint,
  planDistance,
  rebasePlanPoints,
  wallHitToleranceFt,
} from "@/lib/rack/plan-draw";
import { setFloorPlanDrawing } from "@/lib/rack/draw-flag";
import { useRackStore } from "@/lib/rack/store";
import type { FloorPlanItem, MeasurementsMode, PlanPoint, SafetyType } from "@/lib/rack/types";
import { backingStoreRatio } from "@/lib/utils";

type DrawSession = {
  kind: "outline" | "wall" | "fence";
  points: PlanPoint[];
  hover: PlanPoint | null;
};

const MEASURE_LABEL: Record<MeasurementsMode, string> = {
  selected: "Selected only",
  all: "All aisles",
  off: "Off",
};

function guidesFromBackdrop(
  image: HTMLImageElement,
  backdrop: { xFt: number; yFt: number; widthFt: number; lengthFt: number },
) {
  const max = 800;
  const scale = Math.min(1, max / Math.max(image.naturalWidth, image.naturalHeight, 1));
  const width = Math.max(1, Math.round(image.naturalWidth * scale));
  const height = Math.max(1, Math.round(image.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return [];
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(image, 0, 0, width, height);
  const lines = detectPlanLines(width, height, ctx.getImageData(0, 0, width, height).data);
  const toSource = 1 / scale;
  return segmentsOfPaths(
    lines.map((points) => ({
      points: points.map((point) => ({
        x:
          backdrop.xFt +
          ((point.x * toSource) / Math.max(image.naturalWidth, 1)) * backdrop.widthFt,
        y:
          backdrop.yFt +
          ((point.y * toSource) / Math.max(image.naturalHeight, 1)) * backdrop.lengthFt,
      })),
      closed: points.length >= 4,
    })),
  );
}

export function FloorPlanView() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<View | null>(null);
  const zoomRef = useRef(1);
  const panRef = useRef({ x: 0, y: 0 });
  const marqueeRef = useRef<MarqueeRect | null>(null);
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{
    dist: number;
    zoom: number;
    panX: number;
    panY: number;
    midX: number;
    midY: number;
  } | null>(null);
  const selectionAtGestureRef = useRef<FloorPlanItem[] | null>(null);
  const dragRef = useRef<{
    kind: "marquee" | "group" | "pan" | "box";
    pointerId: number;
    additive: boolean;
    clickClears: boolean;
    mouseFtX: number;
    mouseFtY: number;
    startPxX: number;
    startPxY: number;
    panX: number;
    panY: number;
    starts: Array<{ item: FloorPlanItem; xFt: number; yFt: number }>;
  } | null>(null);
  const zoomLabelRef = useRef<HTMLSpanElement>(null);
  const [drawSession, setDrawSession] = useState<DrawSession | null>(null);
  const [fenceHeightFt, setFenceHeightFt] = useState(FENCE_DEFAULT_HEIGHT_FT);
  const fenceHeightRef = useRef(FENCE_DEFAULT_HEIGHT_FT);
  const [squareOn, setSquareOn] = useState(false);
  const drawRef = useRef<DrawSession | null>(null);
  const squareRef = useRef(false);
  const shiftRef = useRef(false);
  const rawPointerFt = useRef<PlanPoint | null>(null);
  const gestureRef = useRef<"draw" | "pinch" | null>(null);
  const drawActionsRef = useRef({
    exitDraw: () => {},
    finishDraw: () => {},
    undoDrawPoint: () => {},
    updateDraftHover: (_raw: PlanPoint, _shift?: boolean) => {},
  });

  const groups = useRackStore((s) => s.groups);
  const planBackdrop = useRackStore((s) => s.planBackdrop);
  const backdropRef = useRef<{ image: HTMLImageElement; url: string } | null>(null);
  const wallGuidesRef = useRef<Array<{ a: { x: number; y: number }; b: { x: number; y: number } }>>(
    [],
  );
  const [backdropTick, setBackdropTick] = useState(0);
  const facility = useRackStore((s) => s.facility);
  const selected = useRackStore((s) => s.selectedItems);
  const safety = useRackStore((s) => s.safetyElements);
  const buildingFeatures = useRackStore((s) => s.buildingFeatures);
  const measurementsMode = useRackStore((s) => s.measurementsMode);
  const activeId = useRackStore((s) => s.activeGroupId);
  const setFacility = useRackStore((s) => s.setFacility);
  const resetRowPositions = useRackStore((s) => s.resetRowPositions);
  const rotateSelected = useRackStore((s) => s.rotateSelected);
  const setSelectedItems = useRackStore((s) => s.setSelectedItems);
  const toggleSelectedItem = useRackStore((s) => s.toggleSelectedItem);
  const setItemPositions = useRackStore((s) => s.setItemPositions);
  const clearSelection = useRackStore((s) => s.clearSelection);
  const deleteSelectedItems = useRackStore((s) => s.deleteSelectedItems);
  const cycleMeasurementsMode = useRackStore((s) => s.cycleMeasurementsMode);
  const addSafetyBarrier = useRackStore((s) => s.addSafetyBarrier);
  const addChainLinkGate = useRackStore((s) => s.addChainLinkGate);
  const capacity = calculateCapacity(groups, activeId);

  function redraw() {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    const dpr = backingStoreRatio();
    const width = wrap.clientWidth;
    const height = wrap.clientHeight;
    if (width < 8 || height < 8) return;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const state = useRackStore.getState();
    viewRef.current = drawFloorPlan(ctx, {
      width,
      height,
      groups: state.groups,
      facility: state.facility,
      selected: state.selectedItems,
      safety: state.safetyElements,
      features: state.buildingFeatures,
      measurementsMode: state.measurementsMode,
      zoom: zoomRef.current,
      panX: panRef.current.x,
      panY: panRef.current.y,
      marquee: marqueeRef.current,
      outline: state.facility.outline,
      interiorWalls: state.facility.interiorWalls ?? [],
      chainLinkFences: state.facility.chainLinkFences ?? [],
      selectedWallId: null,
      draft: drawRef.current,
      backdrop:
        state.planBackdrop && backdropRef.current?.url === state.planBackdrop.dataUrl
          ? { image: backdropRef.current.image, ...state.planBackdrop }
          : null,
    });
    if (zoomLabelRef.current) {
      zoomLabelRef.current.textContent = `${Math.round(zoomRef.current * 100)}%`;
    }
  }

  useEffect(() => () => setFloorPlanDrawing(false), []);

  useEffect(() => {
    if (!planBackdrop) {
      backdropRef.current = null;
      wallGuidesRef.current = [];
      return;
    }
    const image = new Image();
    image.onload = () => {
      backdropRef.current = { image, url: planBackdrop.dataUrl };
      wallGuidesRef.current = guidesFromBackdrop(image, planBackdrop);
      setBackdropTick((tick) => tick + 1);
    };
    image.src = planBackdrop.dataUrl;
    return () => {
      image.onload = null;
    };
  }, [planBackdrop]);

  useEffect(() => {
    redraw();
  }, [backdropTick]);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    redraw();
    const unsub = useRackStore.subscribe(redraw);
    const ro = new ResizeObserver(redraw);
    ro.observe(wrap);
    const canvas = canvasRef.current;
    const onNativeWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const rect = canvas?.getBoundingClientRect();
      if (!rect) return;
      const pos = { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
      const factor = ev.deltaY > 0 ? 0.9 : 1.1;
      setZoom(zoomRef.current * factor, pos);
    };
    const blockTouchScroll = (ev: TouchEvent) => {
      if (ev.cancelable) ev.preventDefault();
    };
    canvas?.addEventListener("wheel", onNativeWheel, { passive: false });
    canvas?.addEventListener("touchmove", blockTouchScroll, { passive: false });
    return () => {
      unsub();
      ro.disconnect();
      canvas?.removeEventListener("wheel", onNativeWheel);
      canvas?.removeEventListener("touchmove", blockTouchScroll);
    };
  }, []);

  function pointerPos(e: { clientX: number; clientY: number }) {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function setZoom(next: number, around?: { x: number; y: number }) {
    const view = viewRef.current;
    const wrapped = wrapRef.current;
    const oldZoom = zoomRef.current;
    const zoom = Math.min(6, Math.max(0.4, next));
    if (view && wrapped && around) {
      const ft = canvasToFeet(around.x, around.y, view);
      zoomRef.current = zoom;
      const nextView = {
        ...view,
        scale: (view.scale / oldZoom) * zoom,
      };
      const newStartX = around.x - ft.xFt * nextView.scale;
      const newStartY = around.y - ft.yFt * nextView.scale;
      const facPxW = stateFacW() * nextView.scale;
      const facPxL = stateFacL() * nextView.scale;
      panRef.current = {
        x: newStartX - (wrapped.clientWidth - facPxW) / 2,
        y: newStartY - (wrapped.clientHeight - facPxL) / 2,
      };
    } else {
      zoomRef.current = zoom;
    }
    redraw();
  }

  function stateFacW() {
    return useRackStore.getState().facility.widthFt;
  }
  function stateFacL() {
    return useRackStore.getState().facility.lengthFt;
  }

  function updateDraftHover(raw: PlanPoint, shiftKey = false) {
    const session = drawRef.current;
    if (!session) return;
    let point = raw;
    if (session.kind === "wall" && wallGuidesRef.current.length > 0) {
      const reach = Math.max(0.75, (planBackdrop?.widthFt ?? 40) * 0.015);
      const snapped = snapToGuides({ x: raw.xFt, y: raw.yFt }, wallGuidesRef.current, reach);
      point = { xFt: snapped.x, yFt: snapped.y };
    }
    rawPointerFt.current = point;
    const from = session.points[session.points.length - 1] ?? null;
    const hover = nextPlanPoint(from, point, squareRef.current || shiftKey || shiftRef.current);
    const next = { ...session, hover };
    drawRef.current = next;
    setDrawSession(next);
    redraw();
  }

  function exitDraw() {
    drawRef.current = null;
    rawPointerFt.current = null;
    gestureRef.current = null;
    setFloorPlanDrawing(false);
    setDrawSession(null);
    redraw();
  }

  function startDraw(kind: DrawSession["kind"]) {
    clearSelection();
    const session: DrawSession = { kind, points: [], hover: null };
    drawRef.current = session;
    setFloorPlanDrawing(true);
    setDrawSession(session);
    redraw();
  }

  function undoDrawPoint() {
    const session = drawRef.current;
    if (!session || session.points.length === 0) return;
    const points = session.points.slice(0, -1);
    const from = points[points.length - 1] ?? null;
    const hover = rawPointerFt.current
      ? nextPlanPoint(from, rawPointerFt.current, squareRef.current || shiftRef.current)
      : null;
    const next = { ...session, points, hover };
    drawRef.current = next;
    setDrawSession(next);
    redraw();
  }

  function finishDraw() {
    const session = drawRef.current;
    if (!session) return;
    if (session.kind === "outline") {
      if (session.points.length < 3) return;
      const box = rebasePlanPoints(session.points);
      if (box.widthFt < 10 || box.lengthFt < 10) return;
      useRackStore.getState().commitFloorOutline(session.points);
    } else if (session.kind === "fence" && session.points.length >= 2) {
      useRackStore.getState().addChainLinkFence(session.points, fenceHeightRef.current);
    } else if (session.points.length >= 2) {
      useRackStore.getState().addInteriorWall(session.points);
    } else {
      return;
    }
    exitDraw();
  }

  function placeDrawPoint() {
    const session = drawRef.current;
    const view = viewRef.current;
    if (!session || !session.hover || !view) return;
    const hover = session.hover;
    if (session.kind === "outline" && session.points.length >= 3) {
      if (isNearPlanPoint(hover, session.points[0], closeToleranceFt(view.scale))) {
        finishDraw();
        return;
      }
    }
    const last = session.points[session.points.length - 1];
    if (last && isNearPlanPoint(last, hover, 0.05)) return;
    const next = { ...session, points: [...session.points, hover] };
    drawRef.current = next;
    setDrawSession(next);
    redraw();
  }

  drawActionsRef.current = { exitDraw, finishDraw, undoDrawPoint, updateDraftHover };

  function dragStarts(selection: FloorPlanItem[]) {
    const state = useRackStore.getState();
    const starts: Array<{ item: FloorPlanItem; xFt: number; yFt: number }> = [];
    for (const item of selection) {
      if (item.type === "rack") {
        const row = state.groups[item.groupIndex]?.rowLayouts[item.rowIndex];
        if (row) starts.push({ item, xFt: row.xFt, yFt: row.yFt });
      } else if (item.type === "safety") {
        const el = state.safetyElements[item.safetyIndex];
        if (el) starts.push({ item, xFt: el.xFt, yFt: el.yFt });
      } else if (item.type === "feature") {
        const feature = state.buildingFeatures.find((entry) => entry.id === item.featureId);
        if (feature) starts.push({ item, xFt: feature.xFt, yFt: feature.yFt });
      } else if (item.type === "wall") {
        const origin = state.facility.interiorWalls?.find((wall) => wall.id === item.wallId)
          ?.points[0];
        if (origin) starts.push({ item, xFt: origin.xFt, yFt: origin.yFt });
      } else if (item.type === "fence") {
        const origin = state.facility.chainLinkFences?.find((fence) => fence.id === item.fenceId)
          ?.points[0];
        if (origin) starts.push({ item, xFt: origin.xFt, yFt: origin.yFt });
      } else if (item.type === "gate") {
        const fence = state.facility.chainLinkFences?.find((entry) => entry.id === item.fenceId);
        const gate = fence
          ? resolvedGates(fence).find((entry) => entry.gate.id === item.gateId)
          : null;
        if (gate) starts.push({ item, xFt: gate.center.xFt, yFt: gate.center.yFt });
      }
    }
    return starts;
  }

  function syncCursor(
    pointerType: string,
    pos: { x: number; y: number } | null,
    dragging: "pan" | "box" | "marquee" | "group" | null,
  ) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (pointerType !== "mouse" || drawRef.current) {
      canvas.style.cursor = "crosshair";
      return;
    }
    if (dragging === "pan") {
      canvas.style.cursor = "grabbing";
      return;
    }
    if (dragging === "box" || dragging === "marquee") {
      canvas.style.cursor = "crosshair";
      return;
    }
    if (dragging === "group" || !pos || !viewRef.current) {
      canvas.style.cursor = dragging === "group" ? "default" : "grab";
      return;
    }
    const ft = canvasToFeet(pos.x, pos.y, viewRef.current);
    const state = useRackStore.getState();
    const hit =
      hitTestFloorPlan(
        ft.xFt,
        ft.yFt,
        state.groups,
        state.safetyElements,
        state.buildingFeatures,
      ) ?? itemUnderPointer(ft, viewRef.current.scale, pointerType);
    canvas.style.cursor = hit ? "default" : "grab";
  }

  function coarsePointer(pointerType: string) {
    return pointerType === "touch" || pointerType === "pen";
  }

  function itemUnderPointer(
    ft: PlanPoint,
    scale: number,
    pointerType: string,
  ): FloorPlanItem | null {
    const facility = useRackStore.getState().facility;
    const tolerance = wallHitToleranceFt(scale, coarsePointer(pointerType));
    const gateHit = hitChainLinkGate(ft, facility.chainLinkFences ?? [], tolerance);
    if (gateHit) return { type: "gate", fenceId: gateHit.fenceId, gateId: gateHit.gateId };
    const hit = hitWallSegment(ft, facility, tolerance);
    const fenceHit = hitChainLinkSegment(ft, facility.chainLinkFences ?? [], tolerance);
    if (fenceHit && (!hit || fenceHit.distanceFt < hit.distanceFt)) {
      return { type: "fence", fenceId: fenceHit.fenceId, segment: fenceHit.segment };
    }
    if (!hit) return null;
    if (hit.kind === "outline") return { type: "outline", segment: hit.segment };
    if (!hit.wallId) return null;
    return { type: "wall", wallId: hit.wallId, segment: hit.segment };
  }

  function rememberSelection() {
    if (selectionAtGestureRef.current) return;
    selectionAtGestureRef.current = [...useRackStore.getState().selectedItems];
  }

  function cancelActiveGesture() {
    if (dragRef.current?.kind === "group") useRackStore.getState().cancelDragHistory();
    const previous = selectionAtGestureRef.current;
    dragRef.current = null;
    marqueeRef.current = null;
    if (gestureRef.current === "draw") gestureRef.current = null;
    if (previous) useRackStore.getState().setSelectedItems(previous);
  }

  function beginTwoFinger() {
    const pts = [...pointersRef.current.values()];
    if (pts.length < 2) return;
    cancelActiveGesture();
    const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    pinchRef.current = {
      dist,
      zoom: zoomRef.current,
      panX: panRef.current.x,
      panY: panRef.current.y,
      midX: (pts[0].x + pts[1].x) / 2,
      midY: (pts[0].y + pts[1].y) / 2,
    };
    gestureRef.current = "pinch";
  }

  function applyTwoFinger() {
    const pinch = pinchRef.current;
    const wrap = wrapRef.current;
    if (!pinch || !wrap) return;
    const pts = [...pointersRef.current.values()];
    if (pts.length < 2) return;
    const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    const midX = (pts[0].x + pts[1].x) / 2;
    const midY = (pts[0].y + pts[1].y) / 2;
    const facility = useRackStore.getState().facility;
    const next = planGestureCamera(
      pinch,
      midX,
      midY,
      dist,
      wrap.clientWidth,
      wrap.clientHeight,
      facility,
    );
    zoomRef.current = next.zoom;
    panRef.current = { x: next.panX, y: next.panY };
    redraw();
  }

  function beginPan(
    e: ReactPointerEvent<HTMLCanvasElement>,
    pos: { x: number; y: number },
    ft: { xFt: number; yFt: number },
    clickClears: boolean,
  ) {
    dragRef.current = {
      kind: "pan",
      pointerId: e.pointerId,
      additive: false,
      clickClears,
      mouseFtX: ft.xFt,
      mouseFtY: ft.yFt,
      startPxX: pos.x,
      startPxY: pos.y,
      panX: panRef.current.x,
      panY: panRef.current.y,
      starts: [],
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    if (e.pointerType === "mouse") e.currentTarget.style.cursor = "grabbing";
  }

  function pickHit(
    hit: FloorPlanItem,
    e: ReactPointerEvent<HTMLCanvasElement>,
    pos: { x: number; y: number },
    ft: { xFt: number; yFt: number },
  ) {
    const state = useRackStore.getState();
    if (e.ctrlKey || e.metaKey) {
      toggleSelectedItem(hit);
      return;
    }
    const already = isItemSelected(hit, state.selectedItems);
    const selection = already ? state.selectedItems : [hit];
    if (!already) setSelectedItems(selection);
    if (hit.type === "outline" || (hit.type === "wall" && e.pointerType !== "mouse")) {
      redraw();
      return;
    }
    useRackStore.getState().beginDragHistory();
    dragRef.current = {
      kind: "group",
      pointerId: e.pointerId,
      additive: false,
      clickClears: false,
      mouseFtX: ft.xFt,
      mouseFtY: ft.yFt,
      startPxX: pos.x,
      startPxY: pos.y,
      panX: panRef.current.x,
      panY: panRef.current.y,
      starts: dragStarts(selection),
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function onPointerDown(e: ReactPointerEvent<HTMLCanvasElement>) {
    if (e.button === 2) {
      e.preventDefault();
      if (dragRef.current || drawRef.current) return;
      const action = floorPlanPointerAction({
        pointerType: e.pointerType,
        button: e.button,
        shiftKey: e.shiftKey,
        drawing: false,
        activePointers: pointersRef.current.size,
      });
      if (action !== "box") return;
      const pos = pointerPos(e);
      const view = viewRef.current;
      const ft = view ? canvasToFeet(pos.x, pos.y, view) : { xFt: 0, yFt: 0 };
      marqueeRef.current = { x1: pos.x, y1: pos.y, x2: pos.x, y2: pos.y };
      dragRef.current = {
        kind: "box",
        pointerId: e.pointerId,
        additive: e.shiftKey || e.ctrlKey || e.metaKey,
        clickClears: false,
        mouseFtX: ft.xFt,
        mouseFtY: ft.yFt,
        startPxX: pos.x,
        startPxY: pos.y,
        panX: panRef.current.x,
        panY: panRef.current.y,
        starts: [],
      };
      e.currentTarget.setPointerCapture(e.pointerId);
      e.currentTarget.style.cursor = "crosshair";
      redraw();
      return;
    }

    const pos = pointerPos(e);
    pointersRef.current.set(e.pointerId, pos);

    const action = floorPlanPointerAction({
      pointerType: e.pointerType,
      button: e.button,
      shiftKey: e.shiftKey,
      drawing: Boolean(drawRef.current),
      activePointers: pointersRef.current.size,
    });

    if (action === "pinch") {
      beginTwoFinger();
      return;
    }

    if (pointersRef.current.size === 1) rememberSelection();

    if (action === "draw") {
      gestureRef.current = "draw";
      const view = viewRef.current;
      if (view) updateDraftHover(canvasToFeet(pos.x, pos.y, view), e.shiftKey);
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    const view = viewRef.current;
    if (!view || action === "ignore") {
      pointersRef.current.delete(e.pointerId);
      return;
    }
    const ft = canvasToFeet(pos.x, pos.y, view);
    const state = useRackStore.getState();
    const hit: FloorPlanItem | null =
      hitTestFloorPlan(
        ft.xFt,
        ft.yFt,
        state.groups,
        state.safetyElements,
        state.buildingFeatures,
      ) ?? itemUnderPointer(ft, view.scale, e.pointerType);

    if (action === "pan") {
      beginPan(e, pos, ft, false);
      return;
    }

    if (action === "mouse-primary") {
      if (hit) pickHit(hit, e, pos, ft);
      else beginPan(e, pos, ft, !(e.ctrlKey || e.metaKey));
      return;
    }

    if (hit) {
      pickHit(hit, e, pos, ft);
      return;
    }

    dragRef.current = {
      kind: "marquee",
      pointerId: e.pointerId,
      additive: e.ctrlKey || e.metaKey,
      clickClears: false,
      mouseFtX: ft.xFt,
      mouseFtY: ft.yFt,
      startPxX: pos.x,
      startPxY: pos.y,
      panX: panRef.current.x,
      panY: panRef.current.y,
      starts: [],
    };
    marqueeRef.current = { x1: pos.x, y1: pos.y, x2: pos.x, y2: pos.y };
    e.currentTarget.setPointerCapture(e.pointerId);
    redraw();
  }

  function onPointerMove(e: ReactPointerEvent<HTMLCanvasElement>) {
    const pos = pointerPos(e);
    if (pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, pos);
    }

    if (pointersRef.current.size >= 2 || gestureRef.current === "pinch") {
      if (pointersRef.current.size >= 2) {
        if (!pinchRef.current) beginTwoFinger();
        applyTwoFinger();
      }
      return;
    }

    if (drawRef.current) {
      const viewNow = viewRef.current;
      if (!viewNow) return;
      updateDraftHover(canvasToFeet(pos.x, pos.y, viewNow), e.shiftKey);
      return;
    }

    const drag = dragRef.current;
    const view = viewRef.current;
    if (!drag || drag.pointerId !== e.pointerId || !view) {
      if (!drag) syncCursor(e.pointerType, pos, null);
      return;
    }

    if (drag.kind === "pan") {
      panRef.current = {
        x: drag.panX + (pos.x - drag.startPxX),
        y: drag.panY + (pos.y - drag.startPxY),
      };
      redraw();
      return;
    }

    if (drag.kind === "marquee" || drag.kind === "box") {
      marqueeRef.current = { x1: drag.startPxX, y1: drag.startPxY, x2: pos.x, y2: pos.y };
      redraw();
      return;
    }

    const ft = canvasToFeet(pos.x, pos.y, view);
    const dx = ft.xFt - drag.mouseFtX;
    const dy = ft.yFt - drag.mouseFtY;
    setItemPositions(drag.starts.map((s) => ({ item: s.item, xFt: s.xFt + dx, yFt: s.yFt + dy })));
  }

  function onPointerUp(e: ReactPointerEvent<HTMLCanvasElement>) {
    const pos = pointerPos(e);
    const wasPinch = gestureRef.current === "pinch";
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) pinchRef.current = null;
    if (wasPinch) {
      dragRef.current = null;
      marqueeRef.current = null;
      if (pointersRef.current.size === 0) {
        gestureRef.current = null;
        selectionAtGestureRef.current = null;
      }
      syncCursor(e.pointerType, pos, null);
      redraw();
      return;
    }
    if (
      drawRef.current &&
      gestureRef.current === "draw" &&
      pointersRef.current.size === 0
    ) {
      placeDrawPoint();
      gestureRef.current = null;
      selectionAtGestureRef.current = null;
      return;
    }
    if (pointersRef.current.size === 0) gestureRef.current = null;

    const drag = dragRef.current;
    const view = viewRef.current;
    if (!drag || drag.pointerId !== e.pointerId) {
      if (pointersRef.current.size === 0) selectionAtGestureRef.current = null;
      syncCursor(e.pointerType, pos, null);
      redraw();
      return;
    }

    if (drag.kind === "marquee" && marqueeRef.current && view) {
      const m = marqueeRef.current;
      const far = Math.abs(m.x2 - m.x1) > 4 || Math.abs(m.y2 - m.y1) > 4;
      if (far) {
        const state = useRackStore.getState();
        const hits = itemsInMarquee(
          m,
          view,
          state.groups,
          state.safetyElements,
          state.buildingFeatures,
        );
        setSelectedItems(mergeFloorPlanSelection(state.selectedItems, hits, drag.additive));
      } else if (!drag.additive) {
        clearSelection();
      }
    }

    if (drag.kind === "box" && marqueeRef.current && view) {
      const box = marqueeRef.current;
      const far = Math.abs(box.x2 - box.x1) > 4 || Math.abs(box.y2 - box.y1) > 4;
      if (far) {
        const a = canvasToFeet(box.x1, box.y1, view);
        const b = canvasToFeet(box.x2, box.y2, view);
        const state = useRackStore.getState();
        const hits = itemsInBox(
          {
            minX: Math.min(a.xFt, b.xFt),
            minY: Math.min(a.yFt, b.yFt),
            maxX: Math.max(a.xFt, b.xFt),
            maxY: Math.max(a.yFt, b.yFt),
          },
          state.groups,
          state.safetyElements,
          state.buildingFeatures,
          state.facility.interiorWalls ?? [],
          state.facility.chainLinkFences ?? [],
        );
        setSelectedItems(mergeFloorPlanSelection(state.selectedItems, hits, drag.additive));
      }
    }

    if (drag.kind === "pan" && drag.clickClears) {
      const moved = Math.hypot(pos.x - drag.startPxX, pos.y - drag.startPxY);
      if (moved < 4) clearSelection();
    }

    if (drag.kind === "group") useRackStore.getState().endDragHistory();
    marqueeRef.current = null;
    dragRef.current = null;
    if (pointersRef.current.size === 0) selectionAtGestureRef.current = null;
    syncCursor(e.pointerType, pos, null);
    redraw();
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (useRackStore.getState().activeTab !== "floorplan") return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      const state = useRackStore.getState();

      if (drawRef.current) {
        if (e.key === "Escape") {
          drawActionsRef.current.exitDraw();
          return;
        }
        if (
          e.key === "Delete" ||
          e.key === "Backspace" ||
          (e.key.toLowerCase() === "z" && !e.shiftKey && (e.metaKey || e.ctrlKey))
        ) {
          e.preventDefault();
          drawActionsRef.current.undoDrawPoint();
          return;
        }
        if (e.key === "Enter") {
          e.preventDefault();
          drawActionsRef.current.finishDraw();
          return;
        }
      }
      if (e.key === "Escape") {
        state.clearSelection();
        return;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && state.selectedItems.length > 0) {
        e.preventDefault();
        state.deleteSelectedItems();
        return;
      }
      if (e.code === "Space" || e.key === " ") {
        e.preventDefault();
        state.rotateSelected(45);
        return;
      }
      if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) {
        e.preventDefault();
        const step = e.shiftKey ? 0.1 : 1;
        const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        state.nudgeSelected(dx, dy);
      }
    };
    const onShift = (e: KeyboardEvent) => {
      if (e.key !== "Shift") return;
      shiftRef.current = e.type === "keydown";
      if (rawPointerFt.current) {
        drawActionsRef.current.updateDraftHover(rawPointerFt.current, shiftRef.current);
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onShift);
    window.addEventListener("keydown", onShift);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onShift);
      window.removeEventListener("keydown", onShift);
    };
  }, []);

  const wallCount = selected.filter((item) => item.type === "wall" || item.type === "outline").length;
  const wallOnly = selected.length > 0 && wallCount === selected.length;
  const fenceOnly =
    selected.length > 0 && selected.every((item) => item.type === "fence");
  const gateOnly =
    selected.length > 0 && selected.every((item) => item.type === "gate");
  const selectedFenceItem =
    selected.length === 1 && selected[0].type === "fence" ? selected[0] : null;
  const selectedRackCount = selected.filter((item) => item.type === "rack").length;
  const deleteLabel = wallOnly
    ? wallCount > 1
      ? "Delete walls"
      : "Delete wall"
    : fenceOnly
      ? "Delete fence"
      : gateOnly
        ? "Delete gate"
        : selectedRackCount === selected.length && selectedRackCount > 1
          ? `Delete ${selectedRackCount} rows`
          : "Delete";

  const selectedMeta = (() => {
    if (selected.length === 0) return null;
    const wholeGroup = wholeGroupSelection(groups, selected);
    if (wholeGroup) {
      return `${wholeGroup.id} · all ${selected.length} row${selected.length > 1 ? "s" : ""}`;
    }
    if (selected.length > 1) {
      const racks = selected.filter((i) => i.type === "rack").length;
      const bars = selected.filter((i) => i.type === "safety").length;
      const feats = selected.filter((i) => i.type === "feature").length;
      const walls = selected.filter((i) => i.type === "wall" || i.type === "outline").length;
      const fences = selected.filter((i) => i.type === "fence").length;
      const gates = selected.filter((i) => i.type === "gate").length;
      const parts = [];
      if (racks) parts.push(`${racks} row${racks > 1 ? "s" : ""}`);
      if (bars) parts.push(`${bars} barrier${bars > 1 ? "s" : ""}`);
      if (feats) parts.push(`${feats} feature${feats > 1 ? "s" : ""}`);
      if (walls) parts.push(`${walls} wall${walls > 1 ? "s" : ""}`);
      if (fences) parts.push(`${fences} fence segment${fences > 1 ? "s" : ""}`);
      if (gates) parts.push(`${gates} gate${gates > 1 ? "s" : ""}`);
      return parts.join(" + ") || `${selected.length} items selected`;
    }
    const item = selected[0];
    if (item.type === "rack") {
      const g = groups[item.groupIndex];
      const row = g?.rowLayouts[item.rowIndex];
      if (!g || !row) return null;
      return `${g.id} · Row ${row.id} · ${row.rotation}°`;
    }
    if (item.type === "feature") {
      const feature = buildingFeatures.find((entry) => entry.id === item.featureId);
      if (!feature) return null;
      return `${feature.label} · ${Math.round(feature.rotation)}°`;
    }
    if (item.type === "wall") return "Wall";
    if (item.type === "outline") return "Outer wall";
    if (item.type === "fence") {
      const fence = (facility.chainLinkFences ?? []).find((entry) => entry.id === item.fenceId);
      if (!fence) return null;
      const layout = fenceLayout(fence.points, fence.gates ?? []);
      return `Chain-link fence · ${normalizeFenceHeight(fence.heightFt)}' H · ${formatPlanLength(layout.lengthFt)} · ${layout.terminalPosts + layout.linePosts + layout.gatePosts} posts`;
    }
    if (item.type === "gate") {
      const fence = (facility.chainLinkFences ?? []).find((entry) => entry.id === item.fenceId);
      const gate = fence
        ? resolvedGates(fence).find((entry) => entry.gate.id === item.gateId)
        : null;
      if (!fence || !gate) return null;
      return `Gate ${gate.widthFt}'${gate.widthFt >= 10 ? " double" : ""} swing · ${normalizeFenceHeight(fence.heightFt)}' H fence`;
    }
    const el = safety[item.safetyIndex];
    if (!el) return null;
    const names: Record<SafetyType, string> = {
      guard_rail_single: "Single guard rail",
      guard_rail_double: "Double guard rail",
      bollard: "Bollard",
    };
    const length = normalizeRailLength(el.sectionLengthFt);
    const sections = normalizeSectionCount(el.numSections);
    return el.type === "bollard"
      ? `${names[el.type]} · ${el.rotation}°`
      : `${names[el.type]} · ${length}' × ${sections} sec · ${el.rotation}°`;
  })();

  return (
    <div className="flex min-h-0 flex-1 flex-col p-1.5 sm:p-4">
      <div className="no-print mb-1.5 flex flex-wrap items-center justify-between gap-1.5 sm:mb-2 sm:gap-2">
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <h2 className="hidden text-sm font-semibold lg:block">Facility floor plan</h2>
          {drawSession ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={undoDrawPoint}
                disabled={drawSession.points.length === 0}
                className="inline-flex h-11 items-center rounded-md border border-border bg-surface px-3 text-sm font-semibold disabled:opacity-40"
              >
                Undo
              </button>
              <button
                type="button"
                aria-pressed={squareOn}
                onClick={() => {
                  squareRef.current = !squareRef.current;
                  setSquareOn(squareRef.current);
                  if (rawPointerFt.current) updateDraftHover(rawPointerFt.current);
                }}
                className={`inline-flex h-11 items-center rounded-md border px-3 text-sm font-semibold ${
                  squareOn
                    ? "border-accent bg-accent text-accent-foreground"
                    : "border-border bg-surface"
                }`}
              >
                Square
              </button>
              <button
                type="button"
                onClick={finishDraw}
                disabled={
                  drawSession.kind === "outline"
                    ? drawSession.points.length < 3
                    : drawSession.points.length < 2
                }
                className="inline-flex h-11 items-center rounded-md bg-accent px-3 text-sm font-semibold text-accent-foreground disabled:opacity-40"
              >
                Finish
              </button>
              <button
                type="button"
                onClick={exitDraw}
                className="inline-flex h-11 items-center rounded-md border border-border bg-surface px-3 text-sm font-semibold"
              >
                Cancel
              </button>
              {drawSession.kind === "fence" ? (
                <label className="inline-flex h-11 items-center gap-1.5 rounded-md border border-border bg-surface px-2 text-sm font-semibold">
                  Height
                  <select
                    aria-label="Chain-link fence height"
                    className="h-9 rounded bg-background px-1"
                    value={fenceHeightFt}
                    onChange={(e) => {
                      const next = normalizeFenceHeight(Number(e.target.value));
                      fenceHeightRef.current = next;
                      setFenceHeightFt(next);
                    }}
                  >
                    {FENCE_HEIGHT_OPTIONS.map((ft) => (
                      <option key={ft} value={ft}>
                        {ft}' H
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              <span className="font-mono text-xs text-accent">
                {drawSession.points.length > 0 && drawSession.hover
                  ? formatPlanLength(
                      planDistance(
                        drawSession.points[drawSession.points.length - 1],
                        drawSession.hover,
                      ),
                    )
                  : drawSession.kind === "outline"
                    ? "Tap corners"
                    : drawSession.kind === "fence"
                      ? "Tap fence points"
                      : "Tap wall points"}
              </span>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={() => startDraw("outline")}
                className="inline-flex h-11 items-center rounded-md bg-accent px-2.5 text-[13px] sm:px-3 sm:text-sm font-semibold text-accent-foreground"
              >
                Draw floor plan
              </button>
              <button
                type="button"
                onClick={() => startDraw("wall")}
                className="inline-flex h-11 items-center rounded-md border border-border bg-surface px-2.5 text-[13px] sm:px-3 sm:text-sm font-semibold"
              >
                Draw walls
              </button>
              <button
                type="button"
                onClick={() => startDraw("fence")}
                className="inline-flex h-11 items-center rounded-md border border-teal-700/50 bg-surface px-2.5 text-[13px] sm:px-3 sm:text-sm font-semibold text-teal-700"
              >
                Draw fence
              </button>
            </div>
          )}
          <div className="flex flex-nowrap items-center gap-1 rounded-lg border border-border bg-surface px-1.5 py-0.5 text-[11px] sm:gap-2 sm:px-2 sm:py-1 sm:text-xs">
            <span className="hidden text-muted sm:inline">Size</span>
            <LengthField
              feet={facility.widthFt}
              label="Facility width"
              onCommit={(widthFt) => {
                if (widthFt >= 4) setFacility({ widthFt });
              }}
            />
            ×
            <LengthField
              feet={facility.lengthFt}
              label="Facility length"
              onCommit={(lengthFt) => {
                if (lengthFt >= 4) setFacility({ lengthFt });
              }}
            />
            <span className="ml-0.5 text-muted sm:ml-1">Aisle</span>
            <LengthField
              feet={facility.aisleWidthFt}
              label="Aisle width"
              onCommit={(aisleWidthFt) => {
                if (aisleWidthFt >= 1) setFacility({ aisleWidthFt });
              }}
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <button
            type="button"
            onClick={cycleMeasurementsMode}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-2.5 hover:bg-surface-elevated"
          >
            <Ruler className="size-3 text-accent" />
            <span className="hidden sm:inline">{MEASURE_LABEL[measurementsMode]}</span>
            <span className="sm:hidden">Dims</span>
          </button>
          <div className="inline-flex h-8 items-center rounded-md border border-border bg-surface">
            <button
              type="button"
              onClick={() => setZoom(zoomRef.current * 0.8)}
              className="inline-flex size-8 items-center justify-center hover:bg-surface-elevated"
              aria-label="Zoom out"
            >
              <Minus className="size-3" />
            </button>
            <span ref={zoomLabelRef} className="min-w-10 text-center font-mono text-[11px] text-accent">
              100%
            </span>
            <button
              type="button"
              onClick={() => setZoom(zoomRef.current * 1.2)}
              className="inline-flex size-8 items-center justify-center hover:bg-surface-elevated"
              aria-label="Zoom in"
            >
              <Plus className="size-3" />
            </button>
            <button
              type="button"
              onClick={() => {
                zoomRef.current = 1;
                panRef.current = { x: 0, y: 0 };
                redraw();
              }}
              className="border-l border-border px-2 text-[11px] font-semibold hover:bg-surface-elevated"
            >
              Reset
            </button>
          </div>
          <button
            type="button"
            onClick={() =>
              rotateSelected(selected.every((item) => item.type === "feature") ? 90 : 45)
            }
            disabled={selected.length === 0}
            className="hidden h-8 items-center gap-1.5 rounded-md bg-accent px-2.5 font-semibold text-accent-foreground disabled:opacity-40 lg:inline-flex"
          >
            <RotateCw className="size-3" />
            <span className="hidden sm:inline">
              {selected.length > 0 && selected.every((item) => item.type === "feature")
                ? "Rotate 90°"
                : "Rotate 45°"}
            </span>
            <span className="sm:hidden">
              {selected.length > 0 && selected.every((item) => item.type === "feature") ? "90°" : "45°"}
            </span>
          </button>
          <button
            type="button"
            onClick={resetRowPositions}
            className="hidden h-8 items-center rounded-md border border-border bg-surface px-2.5 hover:bg-surface-elevated lg:inline-flex"
          >
            Auto arrange
          </button>
        </div>
      </div>

      <div
        ref={wrapRef}
        className="relative min-h-0 flex-1 touch-none overflow-hidden rounded-xl border border-border bg-paper"
      >
        <canvas
          ref={canvasRef}
          className="h-full w-full touch-none"
          style={{ cursor: "crosshair" }}
          onContextMenu={(e) => e.preventDefault()}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        />
        <div className="pointer-events-none absolute top-2 right-2 rounded-lg border border-border bg-background/90 px-2 py-1 text-[11px] font-semibold tabular-nums text-accent shadow-lg sm:top-3 sm:right-3 sm:rounded-xl sm:px-3 sm:py-2 sm:text-xs">
          {capacity.visibleTotal.toLocaleString()} positions
        </div>
        <div className="pointer-events-none absolute top-3 left-3 hidden max-w-[min(100%-6rem,28rem)] rounded-lg border border-border bg-background/90 px-3 py-1.5 text-[10px] text-muted shadow-lg sm:block">
          Click a wall to select it · left-drag empty space to pan · right-drag to box select ·
          Delete removes the selection · scroll to zoom
        </div>
        {drawSession ? null : (
          <div
            className={`absolute right-2 flex flex-col items-end gap-1.5 sm:hidden ${selectedMeta ? "bottom-36" : "bottom-2"}`}
          >
            <button
              type="button"
              onClick={() => addSafetyBarrier("guard_rail_single")}
              className="inline-flex h-11 items-center rounded-lg border border-border bg-background/95 px-3 text-xs font-semibold shadow-lg"
            >
              + Rail
            </button>
            <button
              type="button"
              onClick={() => addSafetyBarrier("bollard")}
              className="inline-flex h-11 items-center rounded-lg border border-border bg-background/95 px-3 text-xs font-semibold shadow-lg"
            >
              + Bollard
            </button>
          </div>
        )}
        {selectedMeta ? (
          <div className="absolute bottom-3 left-3 flex max-w-[min(100%-1.5rem,40rem)] flex-wrap items-end gap-2 rounded-lg border border-border bg-background/95 px-3 py-2 text-xs shadow-lg">
            <span className="font-semibold text-accent">Selected {selectedMeta}</span>
            {selected.length === 1 &&
            (selected[0].type === "fence" ||
              selected[0].type === "gate" ||
              (selected[0].type === "safety" &&
                safety[selected[0].safetyIndex]?.type !== "bollard")) ? (
              <span className="w-full text-[11px] text-muted lg:hidden">
                Drag to move · edit in config specs (☰ menu)
              </span>
            ) : null}
            {selected.length === 1 ? <SelectedWallLengths item={selected[0]} /> : null}
            {/* Configure fields are desktop-only: on mobile this panel must not
                block the plan. Edit guard rails / fence height in config specs,
                then drag them here. */}
            {selected.length === 1 && selected[0].type === "safety" && safety[selected[0].safetyIndex] && safety[selected[0].safetyIndex].type !== "bollard" ? (
              <div className="hidden lg:block">
                <GuardRailFields index={selected[0].safetyIndex} />
              </div>
            ) : null}
            {selected.length === 1 && selected[0].type === "fence" ? (
              <div className="hidden lg:block">
                <ChainLinkFields fenceId={selected[0].fenceId} segment={selected[0].segment} />
              </div>
            ) : null}
            {selected.length === 1 && selected[0].type === "gate" ? (
              <div className="hidden lg:block">
                <ChainLinkFields fenceId={selected[0].fenceId} gateId={selected[0].gateId} />
              </div>
            ) : null}
            {selectedFenceItem ? (
              <button
                type="button"
                onClick={() =>
                  addChainLinkGate(selectedFenceItem.fenceId, selectedFenceItem.segment)
                }
                className="inline-flex h-11 items-center rounded-md border border-teal-700/50 bg-surface px-3 font-semibold text-teal-700"
              >
                + Gate
              </button>
            ) : null}
            <button
              type="button"
              onClick={() =>
                rotateSelected(selected.every((item) => item.type === "feature") ? 90 : 45)
              }
              className="inline-flex h-11 items-center gap-1 rounded-md border border-border bg-surface px-3 font-semibold"
            >
              <RotateCw className="size-4" />
              {selected.every((item) => item.type === "feature") ? "90°" : "45°"}
            </button>
            <button
              type="button"
              onClick={deleteSelectedItems}
              className={`inline-flex h-11 items-center justify-center gap-1 rounded-md border border-danger/40 bg-danger/15 px-3 font-semibold text-danger ${
                wallOnly ? "w-full sm:w-auto" : ""
              }`}
            >
              <Trash2 className="size-4" /> {deleteLabel}
            </button>
          </div>
        ) : (
          <div className="pointer-events-none absolute bottom-2 left-2 max-w-[calc(100%-7rem)] rounded-lg border border-border bg-background/90 px-2.5 py-1.5 text-[11px] leading-snug text-muted shadow-lg sm:hidden">
            Tap a wall, then Delete wall · two fingers pan and zoom
          </div>
        )}
      </div>
    </div>
  );
}

function SelectedWallLengths({ item }: { item: FloorPlanItem }) {
  const walls = useRackStore((s) => s.facility.interiorWalls);
  if (item.type !== "wall") return null;
  const wall = (walls ?? []).find((entry) => entry.id === item.wallId);
  const start = wall?.points[item.segment];
  const end = wall?.points[item.segment + 1];
  if (!wall || !start || !end) return null;
  return (
    <LengthField
      feet={planDistance(start, end)}
      label="Wall length"
      onCommit={(feet) => setWallSegmentLength(wall.id, item.segment, feet)}
    />
  );
}

function setWallSegmentLength(wallId: string, index: number, feet: number) {
  if (!(feet >= 1 / 12)) return;
  const walls = useRackStore.getState().facility.interiorWalls ?? [];
  const wall = walls.find((item) => item.id === wallId);
  if (!wall) return;
  const start = wall.points[index];
  const end = wall.points[index + 1];
  if (!start || !end) return;
  const dx = end.xFt - start.xFt;
  const dy = end.yFt - start.yFt;
  const len = Math.hypot(dx, dy) || 1;
  const points = wall.points.map((point, pointIndex) =>
    pointIndex === index + 1
      ? { xFt: start.xFt + (dx / len) * feet, yFt: start.yFt + (dy / len) * feet }
      : point,
  );
  useRackStore.getState().replaceInteriorWall(wallId, points);
}

function LengthField({
  feet,
  label,
  onCommit,
}: {
  feet: number;
  label: string;
  onCommit: (feet: number) => void;
}) {
  const [text, setText] = useState(() => formatPlanLength(feet));
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(formatPlanLength(feet));
  }, [feet, focused]);
  return (
    <input
      className="h-8 w-[4.6rem] min-w-0 max-w-40 rounded border border-border bg-background px-1 text-center font-mono text-xs text-accent sm:h-11 sm:w-32 sm:min-w-28 sm:px-2 sm:text-sm"
      aria-label={label}
      inputMode="text"
      autoComplete="off"
      value={text}
      onFocus={() => setFocused(true)}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => {
        setFocused(false);
        const parsed = parsePlanLength(text);
        if (parsed != null && parsed > 0) onCommit(parsed);
        else setText(formatPlanLength(feet));
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
      }}
    />
  );
}
