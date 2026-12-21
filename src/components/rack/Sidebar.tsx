import { Boxes, Copy, Layers, Plus, Shield, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ChoiceStepper, FieldLabel, Input, NativeSelect, NumberStepper } from "@/components/ui/input";
import {
  BEAM_LENGTHS,
  DECKING_TYPES,
  FACE_HEIGHTS,
  FLUE_GAPS,
  FRAME_DEPTHS,
  MANUFACTURERS,
  PIN_TYPES,
  ROW_TYPES,
} from "@/lib/rack/types";
import { BuildingFeaturesSection } from "@/components/rack/BuildingFeaturesSection";
import { ChainLinkFields } from "@/components/rack/ChainLinkFields";
import { GuardRailFields } from "@/components/rack/GuardRailFields";
import { evenBeamHeight } from "@/lib/rack/beam-height";
import { calculateCapacity, getRowMultiplicity, groupPalletPositions } from "@/lib/rack/geometry";
import { useActiveGroup, useRackStore } from "@/lib/rack/store";
import { formatInches } from "@/lib/utils";
import type { RowMultiplicity, SafetyType } from "@/lib/rack/types";

export function Sidebar() {
  const groups = useRackStore((s) => s.groups);
  const activeId = useRackStore((s) => s.activeGroupId);
  const setActiveGroupId = useRackStore((s) => s.setActiveGroupId);
  const addGroup = useRackStore((s) => s.addGroup);
  const duplicateActiveGroup = useRackStore((s) => s.duplicateActiveGroup);
  const deleteGroup = useRackStore((s) => s.deleteGroup);
  const patch = useRackStore((s) => s.patchActiveGroup);
  const addBeamLevel = useRackStore((s) => s.addBeamLevel);
  const removeBeamLevel = useRackStore((s) => s.removeBeamLevel);
  const updateBeamLevel = useRackStore((s) => s.updateBeamLevel);
  const nudgeBeamLevel = useRackStore((s) => s.nudgeBeamLevel);
  const addSafetyBarrier = useRackStore((s) => s.addSafetyBarrier);
  const selectedItems = useRackStore((s) => s.selectedItems);
  const safetyElements = useRackStore((s) => s.safetyElements);
  const selectedBeamLevelIdx = useRackStore((s) => s.selectedBeamLevelIdx);
  const setSelectedBeamLevelIdx = useRackStore((s) => s.setSelectedBeamLevelIdx);
  const group = useActiveGroup();
  const capacity = calculateCapacity(groups, activeId);
  const multiplicity = getRowMultiplicity(group);

  function addBarrier(type: SafetyType) {
    addSafetyBarrier(type);
    useRackStore.getState().setTab("floorplan");
  }

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-surface">
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <span className="text-xs font-semibold uppercase tracking-wider text-muted">
          Configuration specs
        </span>
        <span className="rounded-sm border border-accent/30 bg-accent/10 px-2 py-0.5 font-mono text-[10px] text-accent">
          {group.id}
        </span>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 custom-scroll">
        {selectedItems.length > 0 ? (
          <p className="rounded-lg border border-accent/40 bg-accent/10 px-3 py-2 text-sm font-semibold text-accent">
            {selectedItems.length === 1
              ? "1 item selected"
              : `${selectedItems.length} items selected`}
          </p>
        ) : null}
        <section className="rounded-xl border border-accent/30 bg-surface-elevated p-3">
          <div className="mb-2 flex items-center justify-between">
            <FieldLabel className="mb-0 text-accent">Edit group</FieldLabel>
            <div className="flex gap-1">
              <Button size="sm" variant="secondary" onClick={duplicateActiveGroup}>
                <Copy className="size-3" /> Dup
              </Button>
              <Button size="sm" variant="secondary" onClick={addGroup}>
                <Plus className="size-3" /> Add
              </Button>
            </div>
          </div>
          <NativeSelect
            value={activeId}
            onChange={(e) => setActiveGroupId(e.target.value)}
          >
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.id}: {g.name}
              </option>
            ))}
          </NativeSelect>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {groups.map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => setActiveGroupId(g.id)}
                className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2 text-[11px] font-semibold ${
                  g.id === activeId
                    ? "border-accent bg-accent text-accent-foreground"
                    : "border-border bg-background text-muted hover:text-foreground"
                }`}
              >
                <span
                  className="size-1.5 rounded-full"
                  style={{ backgroundColor: g.colorAccent }}
                />
                {g.id}
              </button>
            ))}
          </div>
          <p className="mt-2 text-[11px] leading-snug text-muted">
            Picking a group selects its rows on the floor plan and in 3D.
          </p>
        </section>

        <section className="rounded-xl border border-border bg-surface-elevated p-3">
          <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-accent">
            <Boxes className="size-3.5" /> Pallet positions
          </div>
          <div className="grid grid-cols-2 gap-2 text-center">
            <div className="rounded-lg border border-border bg-background p-2">
              <span className="block text-[10px] text-muted">Active group</span>
              <span className="font-mono text-lg font-semibold tabular-nums text-accent">
                {capacity.activeGroup.toLocaleString()}
              </span>
            </div>
            <div className="rounded-lg border border-border bg-background p-2">
              <span className="block text-[10px] text-muted">On floor plan</span>
              <span className="font-mono text-lg font-semibold tabular-nums text-brand">
                {capacity.visibleTotal.toLocaleString()}
              </span>
            </div>
          </div>
          <ul className="mt-2 space-y-1">
            {groups.map((g) => (
              <li key={g.id} className="flex items-center justify-between text-[11px]">
                <span className="flex items-center gap-1.5">
                  <span className="size-1.5 rounded-full" style={{ backgroundColor: g.colorAccent }} />
                  {g.id}
                </span>
                <span className="font-mono tabular-nums text-muted">
                  {groupPalletPositions(g).toLocaleString()}
                </span>
              </li>
            ))}
          </ul>
        </section>

        <section className="space-y-2 rounded-xl border border-border bg-surface-elevated p-3">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <FieldLabel>Group name</FieldLabel>
              <Input
                value={group.name}
                onChange={(e) => patch({ name: e.target.value })}
              />
            </div>
            <div>
              <FieldLabel>Manufacturer</FieldLabel>
              <NativeSelect
                value={group.manufacturer}
                onChange={(e) =>
                  patch({ manufacturer: e.target.value as typeof group.manufacturer })
                }
              >
                {MANUFACTURERS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </NativeSelect>
            </div>
          </div>
          {groups.length > 1 ? (
            <Button
              variant="ghost"
              size="sm"
              className="text-danger hover:text-danger"
              onClick={() => deleteGroup(group.id)}
            >
              <Trash2 className="size-3" /> Remove group
            </Button>
          ) : null}
        </section>

        <section className="space-y-2 rounded-xl border border-border bg-surface-elevated p-3">
          <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-accent">
            <Layers className="size-3.5" /> Row & bay layout
          </h3>
          <div className="space-y-2">
            <div>
              <FieldLabel>Rows</FieldLabel>
              <NumberStepper
                label="rows"
                min={1}
                max={40}
                step={1}
                value={group.numRows}
                onValue={(numRows) => patch({ numRows: Math.round(numRows) })}
              />
            </div>
            <div>
              <FieldLabel>Bays / row</FieldLabel>
              <NumberStepper
                label="bays per row"
                min={1}
                max={50}
                step={1}
                value={group.baysPerRow}
                onValue={(baysPerRow) => patch({ baysPerRow: Math.round(baysPerRow) })}
              />
            </div>
            <div className="col-span-2">
              <FieldLabel>Row type</FieldLabel>
              <NativeSelect
                value={multiplicity}
                onChange={(e) =>
                  patch({
                    rowMultiplicity: Number.parseInt(e.target.value, 10) as RowMultiplicity,
                  })
                }
              >
                {ROW_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </NativeSelect>
            </div>
          </div>
          <div>
            <FieldLabel>Row spacer / flue</FieldLabel>
            <NativeSelect
              value={group.rowSpacerLength}
              onChange={(e) =>
                patch({ rowSpacerLength: Number.parseFloat(e.target.value) })
              }
            >
              {FLUE_GAPS.map((n) => (
                <option key={n} value={n}>
                  {n}" flue gap{n === 12 ? " (std)" : ""}
                </option>
              ))}
            </NativeSelect>
          </div>
        </section>

        <section className="space-y-2 rounded-xl border border-border bg-surface-elevated p-3">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-accent">
            Upright frame
          </h3>
          <div className="space-y-2">
            <div>
              <FieldLabel>Height (in) · {formatInches(group.uprightHeight)}</FieldLabel>
              <NumberStepper
                label="frame height"
                min={48}
                max={480}
                step={6}
                value={group.uprightHeight}
                onValue={(uprightHeight) =>
                  patch({
                    uprightHeight,
                    beamLevels: group.beamLevels.map((lvl, idx) => {
                      const floor = idx === 0 ? 12 : group.beamLevels[idx - 1].height + 6;
                      const capped = Math.min(uprightHeight, Math.max(floor, lvl.height));
                      return { ...lvl, height: evenBeamHeight(lvl.height, capped, floor, uprightHeight) };
                    }),
                  })
                }
              />
            </div>
            <div>
              <FieldLabel>Frame depth</FieldLabel>
              <ChoiceStepper
                label="frame depth"
                value={group.uprightDepth}
                options={FRAME_DEPTHS}
                onValue={(uprightDepth) => patch({ uprightDepth })}
              />
            </div>
            <div>
              <FieldLabel>Base plate</FieldLabel>
              <Input
                value={group.basePlate}
                onChange={(e) => patch({ basePlate: e.target.value })}
              />
            </div>
            <div>
              <FieldLabel>Column color</FieldLabel>
              <Input
                type="color"
                value={group.uprightColor}
                onChange={(e) => patch({ uprightColor: e.target.value })}
                className="cursor-pointer p-1"
              />
            </div>
          </div>
        </section>

        <section className="space-y-2 rounded-xl border border-border bg-surface-elevated p-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-accent">
              Beams & levels
            </h3>
            <Button
              size="sm"
              onClick={addBeamLevel}
              disabled={group.beamLevels.length >= 8}
            >
              <Plus className="size-3" /> Level ({group.beamLevels.length}/8)
            </Button>
          </div>
          <div className="space-y-2">
            <p className="text-[11px] text-muted">
              Defaults for every bay. Edit a single bay's length, face, and elevations in the
              Elevation view.
            </p>
            <div>
              <FieldLabel>Beam length (default)</FieldLabel>
              <ChoiceStepper
                label="beam length"
                value={group.beamLength}
                options={BEAM_LENGTHS}
                onValue={(beamLength) => patch({ beamLength })}
              />
            </div>
            <div>
              <FieldLabel>Beam color</FieldLabel>
              <Input
                type="color"
                value={group.beamColor}
                onChange={(e) => patch({ beamColor: e.target.value })}
                className="h-11 cursor-pointer p-1"
              />
            </div>
          </div>
          <div className="space-y-2">
            {group.beamLevels.map((lvl, idx) => {
              const prev = idx === 0 ? 12 : group.beamLevels[idx - 1].height + 6;
              const next =
                idx === group.beamLevels.length - 1
                  ? group.uprightHeight
                  : group.beamLevels[idx + 1].height - 6;
              const selected = selectedBeamLevelIdx === idx;
              return (
                <div
                  key={`${idx}-${lvl.description}`}
                  className={`space-y-2 rounded-lg border p-2 ${
                    selected ? "border-accent bg-accent/10" : "border-border bg-background"
                  }`}
                  onClick={() => setSelectedBeamLevelIdx(idx)}
                >
                  <div className="flex items-center justify-between">
                    <FieldLabel className="mb-0">
                      Level {idx + 1} elevation
                    </FieldLabel>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-11 text-danger"
                      onClick={(ev) => {
                        ev.stopPropagation();
                        removeBeamLevel(idx);
                      }}
                      disabled={group.beamLevels.length <= 1}
                      aria-label={`Remove level ${idx + 1}`}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                  <NumberStepper
                    label={`level ${idx + 1} elevation`}
                    min={prev}
                    max={Math.max(prev, next)}
                    step={2}
                    value={lvl.height}
                    suffix="in"
                    onValue={(height) => nudgeBeamLevel(idx, height - lvl.height)}
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <FieldLabel>Face</FieldLabel>
                      <NativeSelect
                        value={lvl.faceHeight}
                        onChange={(e) => updateBeamLevel(idx, "faceHeight", e.target.value)}
                        className="h-11 text-xs"
                      >
                        {FACE_HEIGHTS.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </NativeSelect>
                    </div>
                    <div>
                      <FieldLabel>Pins</FieldLabel>
                      <NativeSelect
                        value={lvl.pinType}
                        onChange={(e) => updateBeamLevel(idx, "pinType", e.target.value)}
                        className="h-11 text-xs"
                      >
                        {PIN_TYPES.map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                      </NativeSelect>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="space-y-2 rounded-xl border border-border bg-surface-elevated p-3">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-accent">
            Capacities & decking
          </h3>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <FieldLabel>Beam pair rating (lbs)</FieldLabel>
              <NumberStepper
                label="beam pair rating"
                min={0}
                max={20000}
                step={250}
                value={group.beamCapacity}
                onValue={(beamCapacity) => patch({ beamCapacity })}
              />
            </div>
            <div>
              <FieldLabel>Decking</FieldLabel>
              <NativeSelect
                value={group.deckingType}
                onChange={(e) =>
                  patch({ deckingType: e.target.value as typeof group.deckingType })
                }
              >
                {DECKING_TYPES.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </NativeSelect>
            </div>
          </div>
        </section>

        <section className="space-y-2 rounded-xl border border-border bg-surface-elevated p-3">
          <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-warn">
            <Shield className="size-3.5" /> Rack protection
          </h3>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={group.hasColumnProtectors}
              onChange={(e) => patch({ hasColumnProtectors: e.target.checked })}
              className="size-4 accent-accent"
            />
            Column base guard boots (12")
          </label>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={group.hasEndProtectors}
              onChange={(e) => patch({ hasEndProtectors: e.target.checked })}
              className="size-4 accent-accent"
            />
            Heavy-duty end-of-aisle protectors
          </label>
          <div className="grid gap-1.5 pt-1">
            <Button variant="secondary" size="sm" onClick={() => addBarrier("guard_rail_single")}>
              <Plus className="size-3" /> Single guard rail
            </Button>
            <Button variant="secondary" size="sm" onClick={() => addBarrier("guard_rail_double")}>
              <Plus className="size-3" /> Double guard rail
            </Button>
            <Button variant="secondary" size="sm" onClick={() => addBarrier("bollard")}>
              <Plus className="size-3" /> Safety bollard
            </Button>
          </div>
          <p className="text-xs text-muted">
            Chain-link fence: use <span className="font-semibold">Draw fence</span> on the floor
            plan, then select it here to set height (4'–12') and add gates. Posts count every 10' max.
          </p>
          {selectedItems.length === 1 && selectedItems[0].type === "fence" ? (
            <ChainLinkFields
              fenceId={selectedItems[0].fenceId}
              segment={selectedItems[0].segment}
            />
          ) : null}
          {selectedItems.length === 1 && selectedItems[0].type === "gate" ? (
            <ChainLinkFields fenceId={selectedItems[0].fenceId} gateId={selectedItems[0].gateId} />
          ) : null}
          {(() => {
            if (selectedItems.length !== 1 || selectedItems[0].type !== "safety") return null;
            const index = selectedItems[0].safetyIndex;
            const el = safetyElements[index];
            if (!el || el.type === "bollard") return null;
            return (
              <GuardRailFields index={index} />
            );
          })()}
        </section>

        <BuildingFeaturesSection />
      </div>
    </div>
  );
}
