import { Plus, Trash2 } from "lucide-react";
import { computeBom } from "@/lib/rack/bom";
import { fenceLayout } from "@/lib/rack/chain-link";
import { formatPlanLength, planSegmentLengths } from "@/lib/rack/plan-draw";
import { getRowMultiplicity, groupPalletPositions } from "@/lib/rack/geometry";
import { useRackStore } from "@/lib/rack/store";
import type { Facility, PartKey } from "@/lib/rack/types";

const GROUP_KEYS: PartKey[] = [
  "upright",
  "beam",
  "wireDeck",
  "rowSpacer",
  "anchor",
  "safetyPin",
  "columnProtector",
  "endProtector",
];

function isGroupKey(key: string): key is PartKey {
  return GROUP_KEYS.includes(key as PartKey);
}

export function BomView() {
  const facility = useRackStore((s) => s.facility);
  const groups = useRackStore((s) => s.groups);
  const safety = useRackStore((s) => s.safetyElements);
  const manualLines = useRackStore((s) => s.manualBomLines);
  const updatePartNumber = useRackStore((s) => s.updatePartNumber);
  const updateUnitPrice = useRackStore((s) => s.updateUnitPrice);
  const addManualBomLine = useRackStore((s) => s.addManualBomLine);
  const updateManualBomLine = useRackStore((s) => s.updateManualBomLine);
  const removeManualBomLine = useRackStore((s) => s.removeManualBomLine);
  const visible = groups.filter((g) => g.visibleInFloorPlan !== false);
  const { lines, grandTotal } = computeBom(groups, safety, manualLines, facility.chainLinkFences ?? []);
  const generated = lines.filter((line) => line.partKey !== "custom");

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6 custom-scroll">
      <div className="mx-auto w-full max-w-5xl space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border pb-4">
          <div>
            <h2 className="text-xl font-semibold tracking-tight">Component quantities</h2>
            <p className="mt-1 text-sm text-muted">
              Bill of materials for visible groups plus safety barriers
            </p>
          </div>
          <div className="text-right">
            <span className="block text-xs text-muted">Estimated total</span>
            <span className="font-mono text-2xl font-semibold tabular-nums text-accent">
              ${grandTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
          </div>
        </div>

        <WallLengths facility={facility} />
        {/* Phone: stacked cards, no sideways scroll. Desktop keeps the table. */}
        <ul className="space-y-3 sm:hidden">
          {generated.map((line) => {
            const editable = isGroupKey(line.partKey) && line.groupId !== "SAFETY";
            return (
              <li
                key={`card-${line.groupId}-${line.partKey}-${line.description}`}
                className="rounded-xl border border-border bg-surface p-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold text-accent">
                      {line.type}{" "}
                      <span className="font-normal text-muted">({line.groupId})</span>
                    </p>
                    <p className="mt-0.5 text-xs text-muted">{line.description}</p>
                  </div>
                  <p className="shrink-0 font-mono text-base font-semibold tabular-nums text-accent">
                    ${line.lineTotal.toFixed(2)}
                  </p>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-sm tabular-nums">
                  <span className="font-semibold">{line.qty.toLocaleString()}</span>
                  <span className="text-muted">×</span>
                  {editable ? (
                    <input
                      aria-label={`Unit price for ${line.type}`}
                      type="number"
                      step={0.25}
                      inputMode="decimal"
                      value={line.unitPrice}
                      onChange={(e) =>
                        updateUnitPrice(
                          line.groupId,
                          line.partKey as PartKey,
                          Number.parseFloat(e.target.value) || 0,
                        )
                      }
                      className="h-11 w-24 rounded-md border border-border bg-background px-2 text-right font-mono text-sm text-accent"
                    />
                  ) : (
                    <span>${line.unitPrice.toFixed(2)}</span>
                  )}
                  {line.weightLb != null ? (
                    <span className="text-xs text-muted">· {line.weightLb.toFixed(1)} lb steel</span>
                  ) : null}
                </div>
                <div className="mt-2">
                  {editable ? (
                    <input
                      aria-label={`Part number for ${line.type}`}
                      value={line.partNo}
                      onChange={(e) =>
                        updatePartNumber(line.groupId, line.partKey as PartKey, e.target.value)
                      }
                      className="h-11 w-full rounded-md border border-border bg-background px-3 font-mono text-sm"
                    />
                  ) : (
                    <span className="font-mono text-xs text-muted">{line.partNo}</span>
                  )}
                </div>
              </li>
            );
          })}
          {generated.length === 0 ? (
            <li className="rounded-xl border border-border bg-surface p-8 text-center text-sm text-muted">
              Turn on at least one group in the floor plan to build a BOM.
            </li>
          ) : (
            <li className="flex items-center justify-between rounded-xl border border-border bg-surface-elevated p-3">
              <span className="text-sm font-semibold">Estimated total</span>
              <span className="font-mono text-lg font-semibold tabular-nums text-accent">
                ${grandTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </li>
          )}
        </ul>
        <div className="hidden overflow-hidden rounded-xl border border-border bg-surface sm:block">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-surface-elevated text-muted">
                <tr>
                  <th className="p-3 font-medium">Component</th>
                  <th className="p-3 font-medium">Description</th>
                  <th className="p-3 font-medium">Part number</th>
                  <th className="p-3 text-center font-medium">Qty</th>
                  <th className="p-3 text-right font-medium">Steel</th>
                  <th className="p-3 text-right font-medium">Unit</th>
                  <th className="p-3 text-right font-medium">Total</th>
                </tr>
              </thead>
              <tbody>
                {generated.map((line) => {
                  const editable = isGroupKey(line.partKey) && line.groupId !== "SAFETY";
                  return (
                    <tr key={`${line.groupId}-${line.partKey}-${line.description}`} className="border-b border-border/70">
                      <td className="p-3 font-semibold text-accent">
                        {line.type}{" "}
                        <span className="font-normal text-muted">({line.groupId})</span>
                      </td>
                      <td className="p-3 text-muted">{line.description}</td>
                      <td className="p-3">
                        {editable ? (
                          <input
                            value={line.partNo}
                            onChange={(e) =>
                              updatePartNumber(line.groupId, line.partKey as PartKey, e.target.value)
                            }
                            className="h-8 w-36 rounded-md border border-border bg-background px-2 font-mono text-xs"
                          />
                        ) : (
                          <span className="font-mono">{line.partNo}</span>
                        )}
                      </td>
                      <td className="p-3 text-center font-mono font-semibold tabular-nums">
                        {line.qty.toLocaleString()}
                      </td>
                      <td className="p-3 text-right font-mono tabular-nums text-muted">
                        {line.weightLb == null ? "—" : `${line.weightLb.toFixed(1)} lb`}
                      </td>
                      <td className="p-3 text-right">
                        {editable ? (
                          <input
                            type="number"
                            step={0.25}
                            value={line.unitPrice}
                            onChange={(e) =>
                              updateUnitPrice(
                                line.groupId,
                                line.partKey as PartKey,
                                Number.parseFloat(e.target.value) || 0,
                              )
                            }
                            className="h-8 w-20 rounded-md border border-border bg-background px-2 text-right font-mono text-xs text-accent"
                          />
                        ) : (
                          <span className="font-mono tabular-nums">${line.unitPrice.toFixed(2)}</span>
                        )}
                      </td>
                      <td className="p-3 text-right font-mono font-semibold tabular-nums text-accent">
                        ${line.lineTotal.toFixed(2)}
                      </td>
                    </tr>
                  );
                })}
                {generated.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-muted">
                      Turn on at least one group in the floor plan to build a BOM.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </div>

        <section className="space-y-3">
          <div className="flex items-end justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold">Additional items</h3>
              <p className="mt-1 text-xs text-muted">
                Parts that are not drawn on the design
              </p>
            </div>
          </div>
          <ul className="space-y-3">
            {manualLines.map((line) => {
              const qty = line.qty > 0 ? line.qty : 1;
              const total = qty * (Number.isFinite(line.unitPrice) ? line.unitPrice : 0);
              return (
                <li
                  key={line.id}
                  className="rounded-xl border border-border bg-surface p-3"
                >
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1 space-y-2">
                      <input
                        aria-label="Additional item description"
                        value={line.description}
                        onChange={(e) =>
                          updateManualBomLine(line.id, { description: e.target.value })
                        }
                        className="h-11 w-full rounded-md border border-border bg-background px-3 text-sm"
                      />
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        <input
                          aria-label="Additional item part number"
                          value={line.partNo}
                          placeholder="Part number"
                          onChange={(e) =>
                            updateManualBomLine(line.id, { partNo: e.target.value })
                          }
                          className="h-11 rounded-md border border-border bg-background px-3 font-mono text-sm"
                        />
                        <input
                          aria-label="Additional item quantity"
                          type="number"
                          min={1}
                          step={1}
                          inputMode="numeric"
                          value={line.qty}
                          onChange={(e) =>
                            updateManualBomLine(line.id, {
                              qty: Number.parseFloat(e.target.value),
                            })
                          }
                          className="h-11 rounded-md border border-border bg-background px-3 text-right font-mono text-sm"
                        />
                        <input
                          aria-label="Additional item unit price"
                          type="number"
                          min={0}
                          step={0.25}
                          inputMode="decimal"
                          value={line.unitPrice}
                          onChange={(e) =>
                            updateManualBomLine(line.id, {
                              unitPrice: Number.parseFloat(e.target.value),
                            })
                          }
                          className="h-11 rounded-md border border-border bg-background px-3 text-right font-mono text-sm text-accent"
                        />
                        <div className="flex h-11 items-center justify-end font-mono text-sm font-semibold tabular-nums text-accent">
                          ${total.toFixed(2)}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      aria-label="Remove additional item"
                      onClick={() => removeManualBomLine(line.id)}
                      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-border text-muted hover:bg-surface-elevated hover:text-foreground"
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
          <button
            type="button"
            onClick={addManualBomLine}
            className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-surface text-sm font-semibold text-accent hover:bg-surface-elevated"
          >
            <Plus className="size-4" />
            Add line
          </button>
        </section>

        <div className="grid gap-3 sm:grid-cols-2">
          {visible.map((group) => {
            const faces = getRowMultiplicity(group);
            const typeLabel =
              faces === 1 ? "single" : faces === 2 ? "double" : faces === 3 ? "triple" : "quad";
            return (
              <div
                key={group.id}
                className="rounded-xl border border-border bg-surface p-4"
              >
                <div className="mb-2 flex items-center justify-between border-b border-border pb-2">
                  <span className="font-semibold text-accent">
                    {group.id} · {group.name}
                  </span>
                  <span className="font-mono text-xs text-muted">{group.manufacturer}</span>
                </div>
                <dl className="grid grid-cols-2 gap-2 text-xs text-muted">
                  <div>
                    Rows{" "}
                    <span className="font-semibold text-foreground">
                      {group.numRows} ({typeLabel})
                    </span>
                  </div>
                  <div>
                    Bays{" "}
                    <span className="font-semibold text-foreground">
                      {group.baysPerRow * group.numRows * faces}
                    </span>
                  </div>
                  <div>
                    Positions{" "}
                    <span className="font-semibold text-foreground tabular-nums">
                      {groupPalletPositions(group).toLocaleString()}
                    </span>
                  </div>
                  <div>
                    Frame{" "}
                    <span className="font-semibold text-foreground">
                      {group.uprightHeight}" × {group.uprightDepth}"
                    </span>
                  </div>
                </dl>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function WallLengths({ facility }: { facility: Facility }) {
  const exterior =
    facility.outline && facility.outline.length >= 3
      ? facility.outline
      : [
          { xFt: 0, yFt: 0 },
          { xFt: facility.widthFt, yFt: 0 },
          { xFt: facility.widthFt, yFt: facility.lengthFt },
          { xFt: 0, yFt: facility.lengthFt },
        ];
  const interiors = facility.interiorWalls ?? [];
  return (
    <section className="rounded-xl border border-border bg-surface p-4">
      <h3 className="text-sm font-semibold">Walls</h3>
      <ul className="mt-2 space-y-1 text-sm text-muted">
        <li>Exterior {planSegmentLengths(exterior, true).map(formatPlanLength).join(" · ")}</li>
        {interiors.length === 0
          ? <li>No interior walls</li>
          : interiors.map((wall, index) => (
              <li key={wall.id}>
                Interior {index + 1}{" "}
                {planSegmentLengths(wall.points, false).map(formatPlanLength).join(" · ")}
              </li>
            ))}
        {(facility.chainLinkFences ?? []).map((fence, index) => {
          const layout = fenceLayout(fence.points, fence.gates ?? []);
          return (
            <li key={fence.id}>
              Chain-link fence {index + 1} · {fence.heightFt}' H ·{" "}
              {planSegmentLengths(fence.points, false).map(formatPlanLength).join(" · ")} ·{" "}
              {layout.terminalPosts} terminal + {layout.linePosts} line posts (max 10' on
              center)
              {layout.gateCount > 0
                ? ` · ${layout.gateCount} gate${layout.gateCount > 1 ? "s" : ""} + ${layout.gatePosts} gate posts`
                : ""}{" "}
              · {layout.topRailPieces}× 21' top rail
            </li>
          );
        })}
      </ul>
    </section>
  );
}
