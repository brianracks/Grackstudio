import {
  Minus,
  Plus,
  RotateCw,
  Ruler,
  Trash2,
} from "lucide-react";
import { useEffect, useRef } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import {
  canvasToFeet,
  drawFloorPlan,
  hitTestFloorPlan,
  isItemSelected,
  itemsInMarquee,
  sameFloorPlanItem,
  type FloorPlanView as View,
  type MarqueeRect,
} from "@/lib/rack/floorplan";
import { calculateCapacity } from "@/lib/rack/geometry";
import { useRackStore } from "@/lib/rack/store";
import type { FloorPlanItem, MeasurementsMode, SafetyType } from "@/lib/rack/types";
import { backingStoreRatio } from "@/lib/utils";

const MEASURE_LABEL: Record<MeasurementsMode, string> = {
  selected: "Selected only",
  all: "All aisles",
  off: "Off",
};

export function FloorPlanView() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<View | null>(null);
  const zoomRef = useRef(1);
  const panRef = useRef({ x: 0, y: 0 });
  const marqueeRef = useRef<MarqueeRect | null>(null);
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{ dist: number; zoom: number; panX: number; panY: number } | null>(null);
  const dragRef = useRef<{
    kind: "marquee" | "group" | "pan";
    additive: boolean;
    mouseFtX: number;
    mouseFtY: number;
    startPxX: number;
    startPxY: number;
    panX: number;
    panY: number;
    starts: Array<{ item: FloorPlanItem; xFt: number; yFt: number }>;
  } | null>(null);
  const zoomLabelRef = useRef<HTMLSpanElement>(null);

  const groups = useRackStore((s) => s.groups);
  const facility = useRackStore((s) => s.facility);
  const selected = useRackStore((s) => s.selectedItems);
  const safety = useRackStore((s) => s.safetyElements);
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
      measurementsMode: state.measurementsMode,
      zoom: zoomRef.current,
      panX: panRef.current.x,
      panY: panRef.current.y,
      marquee: marqueeRef.current,
    });
    if (zoomLabelRef.current) {
      zoomLabelRef.current.textContent = `${Math.round(zoomRef.current * 100)}%`;
    }
  }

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
    canvas?.addEventListener("wheel", onNativeWheel, { passive: false });
    return () => {
      unsub();
      ro.disconnect();
      canvas?.removeEventListener("wheel", onNativeWheel);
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

  function onPointerDown(e: ReactPointerEvent<HTMLCanvasElement>) {
    if (e.button === 2) return;
    const pos = pointerPos(e);
    pointersRef.current.set(e.pointerId, pos);

    if (pointersRef.current.size === 2) {
      const pts = [...pointersRef.current.values()];
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      pinchRef.current = {
        dist,
        zoom: zoomRef.current,
        panX: panRef.current.x,
        panY: panRef.current.y,
      };
      dragRef.current = null;
      marqueeRef.current = null;
      return;
    }

    const view = viewRef.current;
    if (!view) return;
    const ft = canvasToFeet(pos.x, pos.y, view);
    const state = useRackStore.getState();

    if (e.button === 1 || e.shiftKey) {
      dragRef.current = {
        kind: "pan",
        additive: false,
        mouseFtX: ft.xFt,
        mouseFtY: ft.yFt,
        startPxX: pos.x,
        startPxY: pos.y,
        panX: panRef.current.x,
        panY: panRef.current.y,
        starts: [],
      };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    const hit = hitTestFloorPlan(ft.xFt, ft.yFt, state.groups, state.safetyElements);

    if (hit) {
      if (e.ctrlKey || e.metaKey) {
        toggleSelectedItem(hit);
        return;
      }
      const already = isItemSelected(hit, state.selectedItems);
      const selection = already ? state.selectedItems : [hit];
      if (!already) setSelectedItems(selection);
      const starts: Array<{ item: FloorPlanItem; xFt: number; yFt: number }> = [];
      for (const item of selection) {
        if (item.type === "rack") {
          const row = state.groups[item.groupIndex]?.rowLayouts[item.rowIndex];
          if (row) starts.push({ item, xFt: row.xFt, yFt: row.yFt });
        } else {
          const el = state.safetyElements[item.safetyIndex];
          if (el) starts.push({ item, xFt: el.xFt, yFt: el.yFt });
        }
      }
      dragRef.current = {
        kind: "group",
        additive: false,
        mouseFtX: ft.xFt,
        mouseFtY: ft.yFt,
        startPxX: pos.x,
        startPxY: pos.y,
        panX: panRef.current.x,
        panY: panRef.current.y,
        starts,
      };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    dragRef.current = {
      kind: "marquee",
      additive: e.ctrlKey || e.metaKey,
      mouseFtX: ft.xFt,
      mouseFtY: ft.yFt,
      startPxX: pos.x,
      startPxY: pos.y,
      panX: panRef.current.x,
      panY: panRef.current.y,
      starts: [],
    };
    marqueeRef.current = { x1: pos.x, y1: pos.y, x2: pos.x, y2: pos.y };
    if (!(e.ctrlKey || e.metaKey)) clearSelection();
    e.currentTarget.setPointerCapture(e.pointerId);
    redraw();
  }

  function onPointerMove(e: ReactPointerEvent<HTMLCanvasElement>) {
    if (pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, pointerPos(e));
    }

    if (pointersRef.current.size >= 2 && pinchRef.current) {
      const pts = [...pointersRef.current.values()];
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      if (pinchRef.current.dist > 4) {
        setZoom(pinchRef.current.zoom * (dist / pinchRef.current.dist), mid);
      }
      return;
    }

    const drag = dragRef.current;
    const view = viewRef.current;
    if (!drag || !view) return;
    const pos = pointerPos(e);

    if (drag.kind === "pan") {
      panRef.current = {
        x: drag.panX + (pos.x - drag.startPxX),
        y: drag.panY + (pos.y - drag.startPxY),
      };
      redraw();
      return;
    }

    if (drag.kind === "marquee") {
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
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) pinchRef.current = null;

    const drag = dragRef.current;
    const view = viewRef.current;
    if (drag?.kind === "marquee" && marqueeRef.current && view) {
      const m = marqueeRef.current;
      const far = Math.abs(m.x2 - m.x1) > 4 || Math.abs(m.y2 - m.y1) > 4;
      if (far) {
        const state = useRackStore.getState();
        const hits = itemsInMarquee(m, view, state.groups, state.safetyElements);
        if (drag.additive) {
          const merged = [...state.selectedItems];
          hits.forEach((h) => {
            if (!merged.some((s) => sameFloorPlanItem(s, h))) merged.push(h);
          });
          setSelectedItems(merged);
        } else {
          setSelectedItems(hits);
        }
      }
    }
    marqueeRef.current = null;
    dragRef.current = null;
    redraw();
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (useRackStore.getState().activeTab !== "floorplan") return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      const state = useRackStore.getState();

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
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const selectedMeta = (() => {
    if (selected.length === 0) return null;
    if (selected.length > 1) {
      const racks = selected.filter((i) => i.type === "rack").length;
      const bars = selected.filter((i) => i.type === "safety").length;
      const parts = [];
      if (racks) parts.push(`${racks} row${racks > 1 ? "s" : ""}`);
      if (bars) parts.push(`${bars} barrier${bars > 1 ? "s" : ""}`);
      return parts.join(" + ");
    }
    const item = selected[0];
    if (item.type === "rack") {
      const g = groups[item.groupIndex];
      const row = g?.rowLayouts[item.rowIndex];
      if (!g || !row) return null;
      return `${g.id} · Row ${row.id} · ${row.rotation}°`;
    }
    const el = safety[item.safetyIndex];
    if (!el) return null;
    const names: Record<SafetyType, string> = {
      guard_rail_single: "Single guard rail",
      guard_rail_double: "Double guard rail",
      bollard: "Bollard",
    };
    const len = (el.sectionLengthFt || 10) * (el.numSections || 1);
    return el.type === "bollard"
      ? `${names[el.type]} · ${el.rotation}°`
      : `${names[el.type]} · ${len}' · ${el.rotation}°`;
  })();

  return (
    <div className="flex min-h-0 flex-1 flex-col p-3 sm:p-4">
      <div className="no-print mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold">Facility floor plan</h2>
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface px-2 py-1 text-xs">
            <span className="text-muted">Size</span>
            <input
              type="number"
              value={facility.widthFt}
              onChange={(e) =>
                setFacility({ widthFt: Number.parseFloat(e.target.value) || 40 })
              }
              className="h-8 w-14 rounded border border-border bg-background text-center font-mono"
              aria-label="Facility width feet"
            />
            ×
            <input
              type="number"
              value={facility.lengthFt}
              onChange={(e) =>
                setFacility({ lengthFt: Number.parseFloat(e.target.value) || 40 })
              }
              className="h-8 w-14 rounded border border-border bg-background text-center font-mono"
              aria-label="Facility length feet"
            />
            ft
            <span className="ml-1 text-muted">Aisle</span>
            <input
              type="number"
              step={0.5}
              value={facility.aisleWidthFt}
              onChange={(e) =>
                setFacility({ aisleWidthFt: Number.parseFloat(e.target.value) || 8 })
              }
              className="h-8 w-12 rounded border border-border bg-background text-center font-mono text-accent"
              aria-label="Aisle width feet"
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
            onClick={() => rotateSelected(45)}
            disabled={selected.length === 0}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-accent px-2.5 font-semibold text-accent-foreground disabled:opacity-40"
          >
            <RotateCw className="size-3" />
            <span className="hidden sm:inline">Rotate 45°</span>
            <span className="sm:hidden">45°</span>
          </button>
          <button
            type="button"
            onClick={resetRowPositions}
            className="inline-flex h-8 items-center rounded-md border border-border bg-surface px-2.5 hover:bg-surface-elevated"
          >
            Auto arrange
          </button>
        </div>
      </div>

      <div
        ref={wrapRef}
        className="relative min-h-0 flex-1 overflow-hidden rounded-xl border border-border bg-paper"
      >
        <canvas
          ref={canvasRef}
          className="h-full w-full cursor-crosshair touch-none active:cursor-grabbing"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        />
        <div className="pointer-events-none absolute top-3 right-3 rounded-xl border border-border bg-background/90 px-3 py-2 text-xs font-semibold tabular-nums text-accent shadow-lg">
          {capacity.visibleTotal.toLocaleString()} positions
        </div>
        <div className="pointer-events-none absolute top-3 left-3 hidden max-w-[min(100%-6rem,28rem)] rounded-lg border border-border bg-background/90 px-3 py-1.5 text-[10px] text-muted shadow-lg sm:block">
          Drag empty space to marquee-select · Ctrl/Cmd-click to toggle · drag any selected item to
          move the group · Space rotates 45° · arrows nudge 1 ft (Shift 0.1) · pinch or scroll to zoom
        </div>
        <div className="absolute right-3 bottom-3 flex flex-col gap-1.5 sm:hidden">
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
        {selectedMeta ? (
          <div className="absolute bottom-3 left-3 flex max-w-[min(100%-1.5rem,28rem)] flex-wrap items-center gap-2 rounded-lg border border-border bg-background/95 px-3 py-2 text-xs shadow-lg">
            <span className="font-semibold text-accent">Selected {selectedMeta}</span>
            <button
              type="button"
              onClick={() => rotateSelected(45)}
              className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-surface px-2 font-semibold"
            >
              <RotateCw className="size-3" /> 45°
            </button>
            <button
              type="button"
              onClick={deleteSelectedItems}
              className="inline-flex h-8 items-center gap-1 rounded-md border border-danger/40 bg-danger/15 px-2 font-semibold text-danger"
            >
              <Trash2 className="size-3" /> Delete
            </button>
          </div>
        ) : (
          <div className="pointer-events-none absolute bottom-3 left-3 rounded-lg border border-border bg-background/90 px-3 py-1.5 text-[11px] text-muted shadow-lg sm:hidden">
            Drag empty space to select several · pinch to zoom
          </div>
        )}
      </div>
    </div>
  );
}
