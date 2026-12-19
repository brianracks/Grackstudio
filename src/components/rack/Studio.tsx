import {
  Box,
  Calculator,
  Compass,
  Map,
  Sparkles,
} from "lucide-react";
import { Suspense, useEffect, useState } from "react";
import { Toaster } from "sonner";
import { Header } from "@/components/rack/Header";
import { ElevationView } from "@/components/rack/ElevationView";
import { Sidebar } from "@/components/rack/Sidebar";
import { Sheet } from "@/components/ui/sheet";
import { TABS, type TabId } from "@/lib/rack/types";
import { useRackStore } from "@/lib/rack/store";
import { cn } from "@/lib/utils";
import { lazyChunk } from "@/lib/lazy-chunk";
import type { ConfigGroup, Facility } from "@/lib/rack/types";

function loadFloorPlan() {
  return import("@/components/rack/FloorPlanView");
}
function loadThree() {
  return import("@/components/rack/ThreeView");
}
function loadBom() {
  return import("@/components/rack/BomView");
}
function loadDigitizer() {
  return import("@/components/rack/DigitizerView");
}

const FloorPlanView = lazyChunk(loadFloorPlan, "FloorPlanView");
const ThreeView = lazyChunk(loadThree, "ThreeView");
const BomView = lazyChunk(loadBom, "BomView");
const DigitizerView = lazyChunk(loadDigitizer, "DigitizerView");

const TAB_PRELOAD: Partial<Record<TabId, () => Promise<unknown>>> = {
  floorplan: loadFloorPlan,
  "3d": loadThree,
  bom: loadBom,
  ocr: loadDigitizer,
};

const TAB_ICONS: Record<TabId, typeof Compass> = {
  elevation: Compass,
  floorplan: Map,
  "3d": Box,
  bom: Calculator,
  ocr: Sparkles,
};

function ViewFallback({ label }: { label: string }) {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center bg-background text-sm text-muted">
      {label}
    </div>
  );
}

/**
 * Desktop: top tab strip. Phone/tablet (<lg): bottom tab bar with stacked
 * icon+label, 56px targets, and home-indicator safe-area padding — the
 * primary navigation sits under the thumb instead of at the top of a tall
 * screen, and the canvas gets the full height above it.
 */
function TabBar({ placement }: { placement: "top" | "bottom" }) {
  const tab = useRackStore((s) => s.activeTab);
  const setTab = useRackStore((s) => s.setTab);
  const bottom = placement === "bottom";
  return (
    <nav
      aria-label="Studio views"
      className={
        bottom
          ? "pb-safe no-print flex shrink-0 border-t border-border bg-surface lg:hidden"
          : "no-print hidden shrink-0 gap-1 overflow-x-auto border-b border-border bg-surface px-2 custom-scroll lg:flex"
      }
    >
      {TABS.map((t) => {
        const Icon = TAB_ICONS[t.id];
        const active = tab === t.id;
        return (
          <button
            key={t.id}
            type="button"
            onPointerDown={() => {
              // Preload errors are handled by lazyChunk on click; swallow here.
              void TAB_PRELOAD[t.id]?.()?.catch(() => {});
            }}
            onClick={() => setTab(t.id)}
            aria-current={active ? "page" : undefined}
            className={cn(
              "transition-colors duration-150",
              bottom
                ? "flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 border-t-2 px-1 py-1.5 text-[11px] font-semibold"
                : "inline-flex h-11 shrink-0 items-center gap-2 border-b-2 px-3 text-xs font-semibold",
              active
                ? "border-accent text-accent"
                : "border-transparent text-muted hover:text-foreground",
            )}
          >
            <Icon className={bottom ? "size-5" : "size-3.5"} />
            <span className={bottom ? undefined : "hidden sm:inline"}>{bottom ? t.short : t.label}</span>
            {bottom ? null : <span className="sm:hidden">{t.short}</span>}
          </button>
        );
      })}
    </nav>
  );
}

function ThreeFallback() {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center bg-paper text-sm text-paper-ink">
      Loading 3D studio…
    </div>
  );
}

export function Studio() {
  const [specsOpen, setSpecsOpen] = useState(false);
  // True on the server and the first client render so hydration matches.
  // After mount, phones drop the docked sidebar (it is already display:none
  // below 1024px). The specs sheet still mounts it when opened.
  const [dockSidebar, setDockSidebar] = useState(true);
  const tab = useRackStore((s) => s.activeTab);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 1023px)");
    const apply = () => setDockSidebar(!mq.matches);
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);

  useEffect(() => {
    void Promise.resolve(useRackStore.persist.rehydrate()).then(() => {
      try {
        if (typeof localStorage !== "undefined") {
          const v2 = localStorage.getItem("rackcraft-pro-v2");
          const v1 = localStorage.getItem("rackcraft-pro-v1");
          if (!v2 && v1) {
            const parsed = JSON.parse(v1) as {
              state?: {
                groups?: unknown;
                facility?: unknown;
                activeGroupId?: string;
                showPallets?: boolean;
                showDimensions?: boolean;
                showLabels?: boolean;
              };
            };
            const state = parsed.state;
            if (state?.groups && Array.isArray(state.groups)) {
              useRackStore.getState().applySnapshot({
                groups: state.groups as ConfigGroup[],
                facility: (state.facility as Facility) ?? useRackStore.getState().facility,
                safetyElements: [],
                activeGroupId: state.activeGroupId ?? "G1",
                showPallets: state.showPallets,
                showDimensions: state.showDimensions,
                showLabels: state.showLabels,
              });
            }
          }
        }
      } catch {
        /* ignore legacy import */
      }
      useRackStore.getState().establishBaseline();
    });
  }, []);

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background text-foreground">
      <Header onOpenSpecs={() => setSpecsOpen(true)} />
      <div className="flex min-h-0 flex-1">
        <aside className="no-print hidden w-96 shrink-0 border-r border-border lg:flex">
          {dockSidebar ? <Sidebar /> : null}
        </aside>
        <main className="flex min-h-0 min-w-0 flex-1 flex-col">
          <TabBar placement="top" />
          {tab === "elevation" ? <ElevationView /> : null}
          {tab === "floorplan" ? (
            <Suspense fallback={<ViewFallback label="Loading floor plan…" />}>
              <FloorPlanView />
            </Suspense>
          ) : null}
          {tab === "3d" ? (
            <Suspense fallback={<ThreeFallback />}>
              <ThreeView />
            </Suspense>
          ) : null}
          {tab === "bom" ? (
            <Suspense fallback={<ViewFallback label="Loading bill of materials…" />}>
              <BomView />
            </Suspense>
          ) : null}
          {tab === "ocr" ? (
            <Suspense fallback={<ViewFallback label="Loading digitizer…" />}>
              <DigitizerView />
            </Suspense>
          ) : null}
        </main>
      </div>
      <TabBar placement="bottom" />
      <Sheet open={specsOpen} onOpenChange={setSpecsOpen} title="Configuration specs">
        <Sidebar />
      </Sheet>
      <Toaster theme="dark" position="bottom-right" richColors={false} />
    </div>
  );
}
