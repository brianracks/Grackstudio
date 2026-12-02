import type { BomLine, ManualBomLine } from "./types";

export function newManualBomLine(): ManualBomLine {
  const id =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `extra-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return {
    id,
    description: "Additional item",
    partNo: "",
    unitPrice: 0,
    qty: 1,
  };
}

export function sanitizeManualBomLines(raw: unknown): ManualBomLine[] {
  if (!Array.isArray(raw)) return [];
  const lines: ManualBomLine[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as Partial<ManualBomLine>;
    if (typeof row.id !== "string" || row.id.trim() === "") continue;
    const qty = Number(row.qty);
    const unitPrice = Number(row.unitPrice);
    lines.push({
      id: row.id,
      description: typeof row.description === "string" ? row.description : "",
      partNo: typeof row.partNo === "string" ? row.partNo : "",
      unitPrice: Number.isFinite(unitPrice) ? unitPrice : 0,
      qty: Number.isFinite(qty) && qty > 0 ? Math.max(1, Math.round(qty)) : 1,
    });
  }
  return lines;
}

export function manualLineToBom(line: ManualBomLine): BomLine {
  const qty = line.qty > 0 ? line.qty : 1;
  const unitPrice = Number.isFinite(line.unitPrice) ? line.unitPrice : 0;
  return {
    groupId: "EXTRA",
    groupName: "Additional",
    type: "Additional",
    description: line.description.trim() || "Additional item",
    partKey: "custom",
    partNo: line.partNo,
    qty,
    unitPrice,
    weightLb: null,
    lineTotal: qty * unitPrice,
  };
}
