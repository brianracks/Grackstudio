import type { BayOverride, BeamLevel, ConfigGroup } from "./types.ts";
import { FACE_HEIGHTS } from "./types.ts";

/**
 * Per-row, per-bay beam configuration.
 *
 * The group carries defaults (beamLength + beamLevels) that every bay uses
 * unless `bayOverrides["row:bay"]` overrides them. Editing a bay in the
 * elevation view materializes that bay's override; neighboring bays and
 * other rows keep following the defaults until they are edited too.
 */

export interface ResolvedBay {
  beamLength: number;
  beamLevels: BeamLevel[];
  overridden: boolean;
}

export function bayKey(rowIndex: number, bayIndex: number): string {
  return `${rowIndex}:${bayIndex}`;
}

function cloneLevels(levels: BeamLevel[] | undefined): BeamLevel[] {
  return (levels ?? []).map((lvl) => ({ ...lvl }));
}

export function resolveBay(group: ConfigGroup, rowIndex: number, bayIndex: number): ResolvedBay {
  const override = group.bayOverrides?.[bayKey(rowIndex, bayIndex)];
  return {
    beamLength: override?.beamLength ?? group.beamLength,
    beamLevels: cloneLevels(override?.beamLevels ?? group.beamLevels),
    overridden: Boolean(override && (override.beamLength !== undefined || override.beamLevels)),
  };
}

/** Beam length (inches) of every bay in one row, left to right. */
export function rowBayLengths(group: ConfigGroup, rowIndex: number): number[] {
  const bays = Math.max(1, Math.round(group.baysPerRow) || 1);
  return Array.from({ length: bays }, (_, b) => resolveBay(group, rowIndex, b).beamLength);
}

/** Total row length in inches from the actual per-bay beam lengths. */
export function rowLengthIn(group: ConfigGroup, rowIndex: number): number {
  return rowBayLengths(group, rowIndex).reduce((sum, len) => sum + len, 0);
}

function sanitizeLevels(raw: unknown, uprightHeight: number): BeamLevel[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const levels: BeamLevel[] = [];
  for (const entry of raw.slice(0, 8)) {
    if (!entry || typeof entry !== "object") continue;
    const lvl = entry as Partial<BeamLevel>;
    const height = Number(lvl.height);
    if (!Number.isFinite(height)) continue;
    const faceHeight =
      typeof lvl.faceHeight === "string" && FACE_HEIGHTS.includes(lvl.faceHeight)
        ? lvl.faceHeight
        : '5"';
    levels.push({
      height: Math.max(12, Math.min(Math.max(12, uprightHeight), Math.round(height / 2) * 2)),
      faceHeight,
      pinType: typeof lvl.pinType === "string" && lvl.pinType ? lvl.pinType : "4P",
      description: typeof lvl.description === "string" ? lvl.description : "",
    });
  }
  if (levels.length === 0) return undefined;
  levels.sort((a, b) => a.height - b.height);
  return levels;
}

/**
 * Drop overrides that point outside the current row/bay counts or carry
 * junk values. Returns undefined when nothing valid remains, so old
 * designs stay byte-identical.
 */
export function sanitizeBayOverrides(
  group: Pick<ConfigGroup, "numRows" | "baysPerRow" | "uprightHeight" | "bayOverrides">,
): Record<string, BayOverride> | undefined {
  const raw = group.bayOverrides;
  if (!raw || typeof raw !== "object") return undefined;
  const rows = Math.max(1, Math.round(group.numRows) || 1);
  const bays = Math.max(1, Math.round(group.baysPerRow) || 1);
  const next: Record<string, BayOverride> = {};
  for (const [key, value] of Object.entries(raw)) {
    const match = /^(\d+):(\d+)$/.exec(key);
    if (!match || !value || typeof value !== "object") continue;
    const row = Number(match[1]);
    const bay = Number(match[2]);
    if (row >= rows || bay >= bays) continue;
    const override: BayOverride = {};
    const len = Number(value.beamLength);
    if (Number.isFinite(len) && len >= 24 && len <= 240) override.beamLength = Math.round(len);
    const levels = sanitizeLevels(value.beamLevels, group.uprightHeight);
    if (levels) override.beamLevels = levels;
    if (override.beamLength !== undefined || override.beamLevels) next[key] = override;
  }
  return Object.keys(next).length > 0 ? next : undefined;
}

export interface BeamSpecTotal {
  beamLength: number;
  faceHeight: string;
  /** Individual step beams (front + rear face of every level). */
  qty: number;
}

/**
 * Exact beam counts grouped by length x face height across every row,
 * bay, and level. `faces` is the row multiplicity (back-to-back count);
 * each level contributes 2 beams per face (front + rear).
 */
export function beamSpecTotals(group: ConfigGroup, faces: number): BeamSpecTotal[] {
  const totals = new Map<string, BeamSpecTotal>();
  const rows = Math.max(1, Math.round(group.numRows) || 1);
  const bays = Math.max(1, Math.round(group.baysPerRow) || 1);
  for (let r = 0; r < rows; r++) {
    for (let b = 0; b < bays; b++) {
      const bay = resolveBay(group, r, b);
      for (const lvl of bay.beamLevels) {
        const key = `${bay.beamLength}|${lvl.faceHeight}`;
        const entry = totals.get(key) ?? {
          beamLength: bay.beamLength,
          faceHeight: lvl.faceHeight,
          qty: 0,
        };
        entry.qty += faces * 2;
        totals.set(key, entry);
      }
    }
  }
  return [...totals.values()].sort(
    (a, b) => a.beamLength - b.beamLength || Number.parseFloat(a.faceHeight) - Number.parseFloat(b.faceHeight),
  );
}

export type BayScope = "bay" | "row";

export interface BayPatch {
  beamLength?: number;
  faceHeight?: string;
}

function targetBays(group: ConfigGroup, bayIndex: number, scope: BayScope): number[] {
  return scope === "row"
    ? Array.from({ length: Math.max(1, Math.round(group.baysPerRow) || 1) }, (_, b) => b)
    : [bayIndex];
}

/** Apply a length/face patch to one bay or every bay in the row. Returns new overrides. */
export function patchBays(
  group: ConfigGroup,
  rowIndex: number,
  bayIndex: number,
  patch: BayPatch,
  scope: BayScope,
): Record<string, BayOverride> | undefined {
  const overrides = { ...(group.bayOverrides ?? {}) };
  for (const b of targetBays(group, bayIndex, scope)) {
    const resolved = resolveBay(group, rowIndex, b);
    const next = { ...(overrides[bayKey(rowIndex, b)] ?? {}) };
    if (patch.beamLength !== undefined) next.beamLength = patch.beamLength;
    if (patch.faceHeight !== undefined) {
      next.beamLevels = resolved.beamLevels.map((lvl) => ({ ...lvl, faceHeight: patch.faceHeight as string }));
    }
    overrides[bayKey(rowIndex, b)] = next;
  }
  return sanitizeBayOverrides({ ...group, bayOverrides: overrides });
}

/**
 * Mutate beam levels of one bay or every bay in the row. `fn` receives each
 * bay's resolved levels; returning undefined leaves that bay unchanged.
 */
export function mutateBayLevels(
  group: ConfigGroup,
  rowIndex: number,
  bayIndex: number,
  scope: BayScope,
  fn: (levels: BeamLevel[], bay: number) => BeamLevel[] | undefined,
): Record<string, BayOverride> | undefined {
  const overrides = { ...(group.bayOverrides ?? {}) };
  let changed = false;
  for (const b of targetBays(group, bayIndex, scope)) {
    const resolved = resolveBay(group, rowIndex, b);
    const levels = fn(resolved.beamLevels, b);
    if (!levels) continue;
    changed = true;
    overrides[bayKey(rowIndex, b)] = { ...(overrides[bayKey(rowIndex, b)] ?? {}), beamLevels: levels };
  }
  if (!changed) return group.bayOverrides;
  return sanitizeBayOverrides({ ...group, bayOverrides: overrides });
}
