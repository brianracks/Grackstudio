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
import { Sidebar } from "@/components/rack/Sidebar";
import { ElevationView } from "@/components/rack/ElevationView";
import { FloorPlanView } from "@/components/rack/FloorPlanView";
import { BomView } from "@/components/rack/BomView";
import { DigitizerView } from "@/components/rack/DigitizerView";
import { Sheet } from "@/components/ui/sheet";
import { TABS, type TabId } from "@/lib/rack/types";
import { useRackStore } from "@/lib/rack/store";
import { cn } from "@/lib/utils";
import type { ConfigGroup, Facility } from "@/lib/rack/types";

const ThreeView = lazy(() =>
  import("@/components/rack/ThreeView").then((m) => ({ default: m.ThreeView })),
);

const TAB_ICONS: Record<TabId, typeof Compass> = {
  elevation: Compass,
  floorplan: Map,
  "3d": Box,
  bom: Calculator,
  ocr: Sparkles,
};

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
  const tab = useRackStore((s) => s.activeTab);

  useEffect(() => {
    void Promise.resolve(useRackStore.persist.rehydrate()).then(() => {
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
          <Sidebar />
        </aside>
        <main className="flex min-h-0 min-w-0 flex-1 flex-col">
          <TabBar />
          {tab === "elevation" ? <ElevationView /> : null}
          {tab === "floorplan" ? <FloorPlanView /> : null}
          {tab === "3d" ? (
            <Suspense fallback={<ThreeFallback />}>
              <ThreeView />
            </Suspense>
          ) : null}
          {tab === "bom" ? <BomView /> : null}
          {tab === "ocr" ? <DigitizerView /> : null}
        </main>
      </div>
      <Sheet open={specsOpen} onOpenChange={setSpecsOpen} title="Configuration specs">
        <Sidebar />
      </Sheet>
      <Toaster theme="dark" position="bottom-right" richColors={false} />
    </div>
  );
}
