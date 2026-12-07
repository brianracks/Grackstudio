import { Plus } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { FieldLabel, Input, NativeSelect } from "@/components/ui/input";
import { MAN_DOOR_OPTIONS, nextFeatureLabel } from "@/lib/rack/building-features";
import { useRackStore } from "@/lib/rack/store";
import type { ManDoorSize } from "@/lib/rack/types";

export function BuildingFeaturesSection() {
  const addBuildingFeature = useRackStore((s) => s.addBuildingFeature);
  const [dockFt, setDockFt] = useState("9");
  const [dockLabel, setDockLabel] = useState("DOOR 1");
  const [manDoor, setManDoor] = useState<ManDoorSize>("3-0-single");
  const [manLabel, setManLabel] = useState("EXIT");
  const [columnIn, setColumnIn] = useState("12");
  const [panelFt, setPanelFt] = useState("2.5");
  const [panelLabel, setPanelLabel] = useState("PANEL");
  const [riserLabel, setRiserLabel] = useState("RISER");

  function add(
    kind: "dock_door" | "man_door" | "column" | "elec_panel" | "fire_riser",
    draft: { label?: string; size?: number; manDoor?: ManDoorSize },
  ) {
    addBuildingFeature({ kind, ...draft });
    const features = useRackStore.getState().buildingFeatures;
    if (kind === "dock_door") setDockLabel(nextFeatureLabel(features, "dock_door"));
    if (kind === "man_door") setManLabel(nextFeatureLabel(features, "man_door"));
    if (kind === "elec_panel") setPanelLabel(nextFeatureLabel(features, "elec_panel"));
    if (kind === "fire_riser") setRiserLabel(nextFeatureLabel(features, "fire_riser"));
    useRackStore.getState().setTab("floorplan");
  }

  return (
    <section className="space-y-3 rounded-xl border border-sky-500/30 bg-surface-elevated p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-sky-400">
          Building Features
        </h3>
        <span className="rounded-md border border-sky-400/50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-sky-300">
          Not quoted
        </span>
      </div>
      <p className="text-xs leading-relaxed text-muted">
        Drawn and measured, never counted into the bill of materials. Rack can sit over a column —
        the clearance callouts tell you what fits.
      </p>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <FieldLabel>Dock Door (ft)</FieldLabel>
          <Input
            className="h-11"
            inputMode="decimal"
            aria-label="Dock Door (ft)"
            value={dockFt}
            onChange={(e) => setDockFt(e.target.value)}
          />
        </div>
        <div>
          <FieldLabel>Label</FieldLabel>
          <Input
            className="h-11"
            aria-label="Dock door label"
            value={dockLabel}
            onChange={(e) => setDockLabel(e.target.value)}
          />
        </div>
      </div>
      <Button
        type="button"
        size="lg"
        className="w-full bg-sky-600 text-white hover:bg-sky-500"
        onClick={() =>
          add("dock_door", { label: dockLabel, size: Number(dockFt) })
        }
      >
        <Plus className="size-4" /> Add Dock Door
      </Button>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <FieldLabel>Man Door</FieldLabel>
          <NativeSelect
            className="h-11"
            aria-label="Man Door"
            value={manDoor}
            onChange={(e) => setManDoor(e.target.value as ManDoorSize)}
          >
            {MAN_DOOR_OPTIONS.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div>
          <FieldLabel>Label</FieldLabel>
          <Input
            className="h-11"
            aria-label="Man door label"
            value={manLabel}
            onChange={(e) => setManLabel(e.target.value)}
          />
        </div>
      </div>
      <Button
        type="button"
        size="lg"
        className="w-full bg-sky-600 text-white hover:bg-sky-500"
        onClick={() => add("man_door", { label: manLabel, manDoor })}
      >
        <Plus className="size-4" /> Add Man Door
      </Button>

      <div>
        <FieldLabel>Building Column (in square)</FieldLabel>
        <Input
          className="h-11"
          inputMode="decimal"
          aria-label="Building Column (in square)"
          value={columnIn}
          onChange={(e) => setColumnIn(e.target.value)}
        />
      </div>
      <Button
        type="button"
        size="lg"
        className="w-full bg-sky-600 text-white hover:bg-sky-500"
        onClick={() => add("column", { size: Number(columnIn) })}
      >
        <Plus className="size-4" /> Add Building Column
      </Button>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <FieldLabel>Elec. Panel (ft)</FieldLabel>
          <Input
            className="h-11"
            inputMode="decimal"
            aria-label="Elec. Panel (ft)"
            value={panelFt}
            onChange={(e) => setPanelFt(e.target.value)}
          />
        </div>
        <div>
          <FieldLabel>Label</FieldLabel>
          <Input
            className="h-11"
            aria-label="Electrical panel label"
            value={panelLabel}
            onChange={(e) => setPanelLabel(e.target.value)}
          />
        </div>
      </div>
      <Button
        type="button"
        size="lg"
        className="w-full bg-sky-600 text-white hover:bg-sky-500"
        onClick={() => add("elec_panel", { label: panelLabel, size: Number(panelFt) })}
      >
        <Plus className="size-4" /> Add Electrical Panel
      </Button>

      <div>
        <FieldLabel>Fire Riser / Valve label</FieldLabel>
        <Input
          className="h-11"
          aria-label="Fire Riser / Valve label"
          value={riserLabel}
          onChange={(e) => setRiserLabel(e.target.value)}
        />
      </div>
      <Button
        type="button"
        size="lg"
        className="w-full bg-sky-600 text-white hover:bg-sky-500"
        onClick={() => add("fire_riser", { label: riserLabel })}
      >
        <Plus className="size-4" /> Add Fire Riser
      </Button>
    </section>
  );
}
