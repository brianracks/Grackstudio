import type { ConfigGroup, PalletCapacity, RowLayout, RowMultiplicity } from "./types";
import { GROUP_COLORS } from "./types";

export function palletsPerBay(beamLength: number): number {
  return beamLength >= 144 ? 3 : 2;
}

export function getRowMultiplicity(group: ConfigGroup): RowMultiplicity {
  if (group.rowMultiplicity) {
    return Math.max(1, Math.min(4, group.rowMultiplicity)) as RowMultiplicity;
  }
  return group.isDoubleRow ? 2 : 1;
}

export function rowFootprint(group: ConfigGroup): { lengthFt: number; depthFt: number } {
  const lengthFt = (group.baysPerRow * group.beamLength) / 12;
  const frameDepthFt = group.uprightDepth / 12;
  const flueFt = (group.rowSpacerLength || 12) / 12;
  const mult = getRowMultiplicity(group);
  const depthFt = mult * frameDepthFt + (mult - 1) * flueFt;
  return { lengthFt, depthFt };
}

export function groupPalletPositions(group: ConfigGroup): number {
  const perBay = palletsPerBay(group.beamLength);
  const totalLevels = group.beamLevels.length + 1;
  const totalRows = group.numRows * getRowMultiplicity(group);
  return totalRows * group.baysPerRow * perBay * totalLevels;
}

export function calculateCapacity(
  groups: ConfigGroup[],
  activeGroupId: string,
): PalletCapacity {
  let activeGroup = 0;
  let visibleTotal = 0;
  let allTotal = 0;
  for (const group of groups) {
    const n = groupPalletPositions(group);
    allTotal += n;
    if (group.id === activeGroupId) activeGroup = n;
    if (group.visibleInFloorPlan !== false) visibleTotal += n;
  }
  return { activeGroup, visibleTotal, allTotal };
}

export function ensureRowLayouts(
  groups: ConfigGroup[],
  aisleWFt: number,
): ConfigGroup[] {
  return groups.map((group, groupIdx) => {
    const { depthFt } = rowFootprint(group);
    const startYFt = 15 + groupIdx * 28;
    const existing = group.rowLayouts ?? [];
    const next: RowLayout[] = [];
    for (let r = 0; r < group.numRows; r++) {
      const prev = existing[r];
      if (prev) {
        next.push({ ...prev, id: prev.id || `R${r + 1}` });
      } else {
        next.push({
          id: `R${r + 1}`,
          xFt: 15,
          yFt: startYFt + r * (depthFt + aisleWFt),
          rotation: 0,
        });
      }
    }
    return { ...group, rowLayouts: next };
  });
}

export function nextGroupId(groups: ConfigGroup[]): string {
  let max = 0;
  for (const g of groups) {
    const n = Number.parseInt(g.id.replace(/\D/g, ""), 10);
    if (Number.isFinite(n)) max = Math.max(max, n);
  }
  return `G${max + 1}`;
}

export function colorForIndex(index: number): string {
  return GROUP_COLORS[index % GROUP_COLORS.length] ?? GROUP_COLORS[0];
}

export function hydrateGroup(raw: ConfigGroup, index: number): ConfigGroup {
  const multiplicity: RowMultiplicity = raw.rowMultiplicity
    ? (Math.max(1, Math.min(4, raw.rowMultiplicity)) as RowMultiplicity)
    : raw.isDoubleRow
      ? 2
      : 1;
  return {
    ...raw,
    colorAccent: raw.colorAccent || colorForIndex(index),
    visibleInFloorPlan: raw.visibleInFloorPlan !== false,
    rowMultiplicity: multiplicity,
    isDoubleRow: multiplicity >= 2,
    hasColumnProtectors: raw.hasColumnProtectors === true,
    hasEndProtectors: raw.hasEndProtectors === true,
    partNumbers: {
      upright: raw.partNumbers?.upright ?? "UP-192-42",
      beam: raw.partNumbers?.beam ?? "BM-144-55",
      wireDeck: raw.partNumbers?.wireDeck ?? "WD-4246-FL",
      rowSpacer: raw.partNumbers?.rowSpacer ?? "RS-12-HD",
      anchor: raw.partNumbers?.anchor ?? "ANC-12-4",
      safetyPin: raw.partNumbers?.safetyPin ?? "PIN-U-LOCK",
      columnProtector: raw.partNumbers?.columnProtector ?? "CP-12-BOOT",
      endProtector: raw.partNumbers?.endProtector ?? "EAP-42",
    },
    unitPrices: {
      upright: raw.unitPrices?.upright ?? 185,
      beam: raw.unitPrices?.beam ?? 48.5,
      wireDeck: raw.unitPrices?.wireDeck ?? 22,
      rowSpacer: raw.unitPrices?.rowSpacer ?? 8.5,
      anchor: raw.unitPrices?.anchor ?? 3.25,
      safetyPin: raw.unitPrices?.safetyPin ?? 0.75,
      columnProtector: raw.unitPrices?.columnProtector ?? 28,
      endProtector: raw.unitPrices?.endProtector ?? 185,
    },
  };
}
