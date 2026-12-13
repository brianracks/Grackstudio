import { ChoiceStepper, FieldLabel } from "@/components/ui/input";
import {
  FENCE_HEIGHT_OPTIONS,
  GATE_WIDTH_OPTIONS,
  fenceLayout,
  normalizeFenceHeight,
  normalizeGateWidth,
  resolvedGates,
} from "@/lib/rack/chain-link";
import { formatPlanLength } from "@/lib/rack/plan-draw";
import { useRackStore } from "@/lib/rack/store";

/**
 * Height, gates + post summary for the selected chain-link fence (config
 * specs). Gate width is edited here; gate position is dragged on the plan.
 */
export function ChainLinkFields({
  fenceId,
  segment = 0,
  gateId,
}: {
  fenceId: string;
  segment?: number;
  gateId?: string;
}) {
  const fence = useRackStore((s) =>
    (s.facility.chainLinkFences ?? []).find((entry) => entry.id === fenceId),
  );
  const patchChainLinkFence = useRackStore((s) => s.patchChainLinkFence);
  const addChainLinkGate = useRackStore((s) => s.addChainLinkGate);
  const patchChainLinkGate = useRackStore((s) => s.patchChainLinkGate);
  const removeChainLinkGate = useRackStore((s) => s.removeChainLinkGate);
  if (!fence) return null;
  const layout = fenceLayout(fence.points, fence.gates ?? []);
  const gates = resolvedGates(fence);
  const addSegment = Math.min(Math.max(segment, 0), Math.max(fence.points.length - 2, 0));
  return (
    <div className="grid w-full gap-2">
      <div className="min-w-0">
        <FieldLabel>Fence height</FieldLabel>
        <ChoiceStepper
          label="chain-link fence height"
          value={normalizeFenceHeight(fence.heightFt)}
          options={FENCE_HEIGHT_OPTIONS.map((ft) => ({ value: ft, label: `${ft}' H` }))}
          onValue={(heightFt) => patchChainLinkFence(fenceId, { heightFt })}
        />
      </div>
      <div className="grid gap-1.5">
        <FieldLabel>Gates</FieldLabel>
        {gates.map((gate, index) => (
          <div
            key={gate.gate.id}
            className={`grid gap-1 rounded-md border px-2 py-1.5 ${
              gate.gate.id === gateId ? "border-accent" : "border-border"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold">
                Gate {index + 1} · {gate.widthFt}'{gate.widthFt >= 10 ? " double" : ""} swing
              </span>
              <button
                type="button"
                onClick={() => removeChainLinkGate(fenceId, gate.gate.id)}
                className="inline-flex h-8 items-center rounded-md border border-danger/40 bg-danger/15 px-2 text-xs font-semibold text-danger"
              >
                Remove
              </button>
            </div>
            <ChoiceStepper
              label={`gate ${index + 1} width`}
              value={normalizeGateWidth(gate.gate.widthFt)}
              options={GATE_WIDTH_OPTIONS.map((ft) => ({ value: ft, label: `${ft}'` }))}
              onValue={(widthFt) => patchChainLinkGate(fenceId, gate.gate.id, { widthFt })}
            />
          </div>
        ))}
        <button
          type="button"
          onClick={() => addChainLinkGate(fenceId, addSegment)}
          className="inline-flex h-11 items-center justify-center rounded-md border border-teal-700/50 bg-surface px-3 text-sm font-semibold text-teal-700"
        >
          + Add gate
        </button>
        <p className="text-[11px] text-muted">
          Gate lands mid-segment; drag it along the fence on the floor plan.
        </p>
      </div>
      <p className="text-xs text-muted">
        {formatPlanLength(layout.lengthFt)} run · {layout.terminalPosts} terminal +{" "}
        {layout.linePosts} line posts (max 10' on center)
        {layout.gateCount > 0 ? ` · ${layout.gatePosts} gate posts` : ""} ·{" "}
        {layout.topRailPieces}× 21' top rail
      </p>
    </div>
  );
}
