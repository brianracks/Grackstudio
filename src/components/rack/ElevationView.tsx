import { RefreshCw } from "lucide-react";
import { useEffect, useRef } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { drawElevation, type BeamHit } from "@/lib/rack/elevation";
import { calculateCapacity } from "@/lib/rack/geometry";
import { useActiveGroup, useRackStore } from "@/lib/rack/store";
import { backingStoreRatio } from "@/lib/utils";

export function ElevationView() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const hitsRef = useRef<BeamHit[]>([]);
  const dragRef = useRef<{ idx: number; startY: number; startHeight: number } | null>(null);
  const scaleRef = useRef(1);
  const group = useActiveGroup();
  const groups = useRackStore((s) => s.groups);
  const showDimensions = useRackStore((s) => s.showDimensions);
  const showLabels = useRackStore((s) => s.showLabels);
  const selectedBeamLevelIdx = useRackStore((s) => s.selectedBeamLevelIdx);
  const setShowDimensions = useRackStore((s) => s.setShowDimensions);
  const setShowLabels = useRackStore((s) => s.setShowLabels);
  const setSelectedBeamLevelIdx = useRackStore((s) => s.setSelectedBeamLevelIdx);
  const nudgeBeamLevel = useRackStore((s) => s.nudgeBeamLevel);
  const capacity = calculateCapacity(groups, group.id);

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;

    const render = () => {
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
      const active = state.groups.find((g) => g.id === state.activeGroupId) ?? state.groups[0];
      hitsRef.current = drawElevation(ctx, {
        width,
        height,
        group: active,
        showDimensions: state.showDimensions,
        showLabels: state.showLabels,
        selectedBeamIdx: state.selectedBeamLevelIdx,
      });
      const maxHeightInches = active.uprightHeight * 1.18;
      const padding = Math.max(36, Math.min(64, width * 0.05));
      scaleRef.current = (height - padding * 2) / maxHeightInches;
    };

    render();
    const unsub = useRackStore.subscribe(render);
    const ro = new ResizeObserver(render);
    ro.observe(wrap);
    return () => {
      unsub();
      ro.disconnect();
    };
  }, []);

  function pointerPos(e: ReactPointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function onPointerDown(e: ReactPointerEvent<HTMLCanvasElement>) {
    const pos = pointerPos(e);
    const hit = [...hitsRef.current].reverse().find(
      (h) => pos.x >= h.x && pos.x <= h.x + h.w && pos.y >= h.y && pos.y <= h.y + h.h,
    );
    if (!hit) {
      setSelectedBeamLevelIdx(null);
      return;
    }
    setSelectedBeamLevelIdx(hit.idx);
    const height = useRackStore.getState().groups.find((g) => g.id === useRackStore.getState().activeGroupId)
      ?.beamLevels[hit.idx]?.height;
    dragRef.current = {
      idx: hit.idx,
      startY: pos.y,
      startHeight: height ?? 0,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function onPointerMove(e: ReactPointerEvent<HTMLCanvasElement>) {
    const drag = dragRef.current;
    if (!drag) return;
    const pos = pointerPos(e);
    const deltaInches = Math.round((drag.startY - pos.y) / Math.max(0.2, scaleRef.current));
    const current = useRackStore.getState().groups.find((g) => g.id === useRackStore.getState().activeGroupId)
      ?.beamLevels[drag.idx]?.height;
    if (current === undefined) return;
    const target = drag.startHeight + deltaInches;
    const step = target - current;
    if (step !== 0) nudgeBeamLevel(drag.idx, step);
  }

  function onPointerUp() {
    dragRef.current = null;
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (useRackStore.getState().activeTab !== "elevation") return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      const idx = useRackStore.getState().selectedBeamLevelIdx;
      if (idx === null) return;
      if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        const step = e.shiftKey ? 6 : 1;
        nudgeBeamLevel(idx, e.key === "ArrowUp" ? step : -step);
      }
      if (e.key === "Escape") setSelectedBeamLevelIdx(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [nudgeBeamLevel, setSelectedBeamLevelIdx]);

  return (
    <div className="flex min-h-0 flex-1 flex-col p-3 sm:p-4">
      <div className="no-print mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">
          Front & side elevation
          <span className="ml-2 rounded-sm border border-accent/30 bg-accent/10 px-2 py-0.5 text-xs font-medium text-accent">
            1-bay profile · {group.id} {group.name}
          </span>
        </h2>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-2.5">
            <input
              type="checkbox"
              checked={showDimensions}
              onChange={(e) => setShowDimensions(e.target.checked)}
              className="accent-accent"
            />
            Dimensions
          </label>
          <label className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-2.5">
            <input
              type="checkbox"
              checked={showLabels}
              onChange={(e) => setShowLabels(e.target.checked)}
              className="accent-accent"
            />
            Beam callouts
          </label>
          <button
            type="button"
            onClick={() => setSelectedBeamLevelIdx(null)}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-2.5 hover:bg-surface-elevated"
          >
            <RefreshCw className="size-3" /> Clear
          </button>
        </div>
      </div>
      <p className="no-print mb-2 hidden text-[11px] text-muted sm:block">
        Click a beam to select, drag it, or use ↑/↓ to nudge height (Shift = 6").
        {selectedBeamLevelIdx !== null
          ? ` Selected B${selectedBeamLevelIdx + 1} @ ${group.beamLevels[selectedBeamLevelIdx]?.height}".`
          : ""}
      </p>
      <div
        ref={wrapRef}
        className="relative min-h-0 flex-1 overflow-hidden rounded-xl border border-border bg-paper"
      >
        <canvas
          ref={canvasRef}
          className="h-full w-full touch-none"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        />
        <div className="pointer-events-none absolute top-3 right-3 hidden rounded-xl border border-border bg-background/90 px-3 py-2 text-xs shadow-lg sm:flex sm:items-center sm:gap-3">
          <span className="font-semibold tabular-nums text-accent">
            {capacity.activeGroup.toLocaleString()} positions ({group.id})
          </span>
          <span className="border-l border-border pl-3 text-muted">
            Warehouse{" "}
            <span className="font-semibold tabular-nums text-brand">
              {capacity.visibleTotal.toLocaleString()}
            </span>
          </span>
        </div>
      </div>
    </div>
  );
}
