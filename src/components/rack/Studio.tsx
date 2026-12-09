import {
  Box,
  Calculator,
  Compass,
  Map,
  Sparkles,
} from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { Toaster } from "sonner";
import { Header } from "@/components/rack/Header";
import { ElevationView } from "@/components/rack/ElevationView";
import { Sidebar } from "@/components/rack/Sidebar";
import { Sheet } from "@/components/ui/sheet";
import { TABS, type TabId } from "@/lib/rack/types";
import { readLibrary } from "@/lib/rack/projects";
import { useRackStore } from "@/lib/rack/store";
import { cn } from "@/lib/utils";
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

const FloorPlanView = lazy(() => loadFloorPlan().then((m) => ({ default: m.FloorPlanView })));
const ThreeView = lazy(() => loadThree().then((m) => ({ default: m.ThreeView })));
const BomView = lazy(() => loadBom().then((m) => ({ default: m.BomView })));
const DigitizerView = lazy(() => loadDigitizer().then((m) => ({ default: m.DigitizerView })));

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

function TabBar() {
  const tab = useRackStore((s) => s.activeTab);
  const setTab = useRackStore((s) => s.setTab);
  return (
    <div className="no-print flex shrink-0 gap-1 overflow-x-auto border-b border-border bg-surface px-2 custom-scroll">
      {TABS.map((t) => {
        const Icon = TAB_ICONS[t.id];
        const active = tab === t.id;
        return (
          <button
            key={t.id}
            type="button"
            onPointerDown={() => {
              void TAB_PRELOAD[t.id]?.();
            }}
            onClick={() => setTab(t.id)}
            className={cn(
              "inline-flex h-11 shrink-0 items-center gap-2 border-b-2 px-3 text-xs font-semibold transition-colors duration-150",
              active
                ? "border-accent text-accent"
                : "border-transparent text-muted hover:text-foreground",
            )}
          >
            <Icon className="size-3.5" />
            <span className="hidden sm:inline">{t.label}</span>
            <span className="sm:hidden">{t.short}</span>
          </button>
        );
      })}
    </div>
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
        readLibrary();
      } catch {
        /* storage unavailable */
      }
      useRackStore.getState().markClean();
      try {
        if (typeof localStorage === "undefined") return;
        const v2 = localStorage.getItem("rackcraft-pro-v2");
        const v1 = localStorage.getItem("rackcraft-pro-v1");
        if (v2 || !v1) return;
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
        if (!state?.groups || !Array.isArray(state.groups)) return;
        useRackStore.getState().applySnapshot({
          groups: state.groups as ConfigGroup[],
          facility: (state.facility as Facility) ?? useRackStore.getState().facility,
          safetyElements: [],
          activeGroupId: state.activeGroupId ?? "G1",
          showPallets: state.showPallets,
          showDimensions: state.showDimensions,
          showLabels: state.showLabels,
        });
      } catch {
        /* ignore legacy import */
      }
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
          <TabBar />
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
      <Sheet open={specsOpen} onOpenChange={setSpecsOpen} title="Configuration specs">
        <Sidebar />
      </Sheet>
      <Toaster theme="dark" position="bottom-right" richColors={false} />
    </div>
  );
}
