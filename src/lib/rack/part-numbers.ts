import type { ConfigGroup, PartCatalog, PartKey } from "./types";

/**
 * Sized BOM part numbers follow the numbers already stored on designs:
 *
 * - Upright frame: `UP-{height}-{depth}` (UP-96-42, UP-192-42). Height, then depth.
 * - Beam: `BM-{length}-{profile}` (BM-96-40, BM-144-55). The profile suffix stays
 *   whatever the design already uses; it is not recomputed from capacity.
 * - Wire deck: `WD-{depth}{width}-{style}` (WD-4246-FL). Depth follows the frame.
 *   Width and style stay on the number (catalog default 46 / FL).
 * - Row spacer: `RS-{flue}-{duty}` (RS-12-HD). Duty stays (catalog default HD).
 *
 * Anchor, safety pin, column protector, and end-of-aisle protector have no
 * size selector. Their catalog numbers are left as entered.
 *
 * A number that matches its pattern is rewritten so the size tokens follow the
 * selected dimensions, including on load. A number that does not match is kept
 * until that component's size changes, then replaced with the pattern.
 */

export const BEAM_PROFILE_DEFAULT = "55";
export const DECK_WIDTH_DEFAULT = "46";
export const DECK_STYLE_DEFAULT = "FL";
export const SPACER_DUTY_DEFAULT = "HD";

type SizedGroup = Pick<
  ConfigGroup,
  "uprightHeight" | "uprightDepth" | "beamLength" | "rowSpacerLength" | "partNumbers"
>;

function wholeInches(value: number): string | null {
  if (!Number.isFinite(value)) return null;
  return String(Math.round(value));
}

export function uprightPartNumber(height: number, depth: number): string {
  return `UP-${Math.round(height)}-${Math.round(depth)}`;
}

export function beamPartNumber(length: number, profile: string): string {
  return `BM-${Math.round(length)}-${profile}`;
}

export function wireDeckPartNumber(depth: number, width: string, style: string): string {
  const d = Math.round(depth);
  if (d >= 10 && d <= 99 && /^\d{2,3}$/.test(width)) return `WD-${d}${width}-${style}`;
  return `WD-${d}-${width}-${style}`;
}

export function rowSpacerPartNumber(length: number, duty: string): string {
  return `RS-${Math.round(length)}-${duty}`;
}

function parseBeam(value: string): { length: number; profile: string } | null {
  const match = /^BM-(\d+)-([A-Za-z0-9]+)$/.exec(value.trim());
  if (!match) return null;
  return { length: Number(match[1]), profile: match[2] };
}

function parseUpright(value: string): { height: number; depth: number } | null {
  const match = /^UP-(\d+)-(\d+)$/.exec(value.trim());
  if (!match) return null;
  return { height: Number(match[1]), depth: Number(match[2]) };
}

function parseDeck(value: string): { depth: number; width: string; style: string } | null {
  const separated = /^WD-(\d+)-(\d+)-([A-Za-z0-9]+)$/.exec(value.trim());
  if (separated) {
    return { depth: Number(separated[1]), width: separated[2], style: separated[3] };
  }
  const catalog = /^WD-(\d{2})(\d{2,3})-([A-Za-z0-9]+)$/.exec(value.trim());
  if (!catalog) return null;
  return { depth: Number(catalog[1]), width: catalog[2], style: catalog[3] };
}

function parseSpacer(value: string): { length: number; duty: string } | null {
  const match = /^RS-(\d+)-([A-Za-z0-9]+)$/.exec(value.trim());
  if (!match) return null;
  return { length: Number(match[1]), duty: match[2] };
}

function resolveUpright(group: SizedGroup, current: string, force: boolean): string {
  const height = wholeInches(group.uprightHeight);
  const depth = wholeInches(group.uprightDepth);
  if (height == null || depth == null) return current;
  const parsed = parseUpright(current);
  if (parsed) return uprightPartNumber(group.uprightHeight, group.uprightDepth);
  if (force) return uprightPartNumber(group.uprightHeight, group.uprightDepth);
  return current;
}

function resolveBeam(group: SizedGroup, current: string, force: boolean): string {
  const length = wholeInches(group.beamLength);
  if (length == null) return current;
  const parsed = parseBeam(current);
  if (parsed) return beamPartNumber(group.beamLength, parsed.profile);
  if (force) return beamPartNumber(group.beamLength, BEAM_PROFILE_DEFAULT);
  return current;
}

function resolveDeck(group: SizedGroup, current: string, force: boolean): string {
  const depth = wholeInches(group.uprightDepth);
  if (depth == null) return current;
  const parsed = parseDeck(current);
  if (parsed) return wireDeckPartNumber(group.uprightDepth, parsed.width, parsed.style);
  if (force) return wireDeckPartNumber(group.uprightDepth, DECK_WIDTH_DEFAULT, DECK_STYLE_DEFAULT);
  return current;
}

function resolveSpacer(group: SizedGroup, current: string, force: boolean): string {
  const length = wholeInches(group.rowSpacerLength || 12);
  if (length == null) return current;
  const parsed = parseSpacer(current);
  if (parsed) return rowSpacerPartNumber(group.rowSpacerLength || 12, parsed.duty);
  if (force) return rowSpacerPartNumber(group.rowSpacerLength || 12, SPACER_DUTY_DEFAULT);
  return current;
}

function sizeChanged(prev: SizedGroup | undefined, next: SizedGroup) {
  if (!prev) {
    return { upright: false, beam: false, wireDeck: false, rowSpacer: false };
  }
  return {
    upright: prev.uprightHeight !== next.uprightHeight || prev.uprightDepth !== next.uprightDepth,
    beam: prev.beamLength !== next.beamLength,
    wireDeck: prev.uprightDepth !== next.uprightDepth,
    rowSpacer: (prev.rowSpacerLength || 12) !== (next.rowSpacerLength || 12),
  };
}

/** Align sized part numbers with the group. Pass `prev` when a size just changed. */
export function refreshPartNumbers(group: SizedGroup, prev?: SizedGroup): PartCatalog {
  const current = group.partNumbers;
  const changed = sizeChanged(prev, group);
  return {
    ...current,
    upright: resolveUpright(group, current?.upright ?? "", changed.upright),
    beam: resolveBeam(group, current?.beam ?? "", changed.beam),
    wireDeck: resolveDeck(group, current?.wireDeck ?? "", changed.wireDeck),
    rowSpacer: resolveSpacer(group, current?.rowSpacer ?? "", changed.rowSpacer),
  };
}

export function bomPartNumber(group: ConfigGroup, key: PartKey): string {
  return refreshPartNumbers(group)[key] ?? "";
}

/** Part number for one beam spec (length x face). Custom numbers stay as entered. */
export function beamSpecPartNumber(
  group: Pick<ConfigGroup, "partNumbers">,
  lengthIn: number,
  faceInches: number,
): string {
  const current = group.partNumbers?.beam ?? "";
  if (!parseBeam(current)) return current;
  return beamPartNumber(lengthIn, String(Math.round(faceInches * 10)));
}
