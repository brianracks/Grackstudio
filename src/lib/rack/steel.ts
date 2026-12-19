import type { ConfigGroup, PartKey, PriceAnchor, PriceCatalog } from "./types";

/**
 * Tunable steel estimates for teardrop uprights and step beams.
 * Prices scale from `anchors` at `reference`, which is the A1 starter
 * (96" x 42" frame, 96" profile-40 beam, 42" x 46" deck, 12" spacer).
 * Those anchor dollars match DEFAULT_UNIT_PRICES, so A1 totals stay put.
 *
 * Profile codes are face height in tenths of an inch: 40 = 4.0", 55 = 5.5".
 * One BOM beam is one step beam. The line quantity already counts the
 * front and rear face of each level.
 */
export const STEEL_WEIGHTS = {
  columnLbPerFt: 2.3,
  braceLbPerFt: 1,
  beamLbPerFtAt4InFace: 4.2,
  deckLbPerSqFt: 1.4,
  spacerLbPerFt: 2.4,
  /** Heavy guard-rail tube. The $62 catalog price is one 10 ft rail. */
  railLbPerFt: 3.5,
  /** Guard-rail post tube. Post prices stay fixed; this is only the displayed weight. */
  postLbPerFt: 4.5,
  reference: {
    uprightHeight: 96,
    uprightDepth: 42,
    beamLength: 96,
    beamFaceInches: 4,
    deckDepth: 42,
    deckWidth: 46,
    spacerLength: 12,
    railLengthFt: 10,
  },
  anchors: {
    upright: 185,
    beam: 48.5,
    wireDeck: 22,
    rowSpacer: 8.5,
    rail: 62,
  },
} as const;

export const SIZED_PART_KEYS = ["upright", "beam", "wireDeck", "rowSpacer"] as const;
export type SizedPartKey = (typeof SIZED_PART_KEYS)[number];

const CATALOG_MATCH_CENTS = 0.005;

export function isSizedPart(key: string): key is SizedPartKey {
  return (SIZED_PART_KEYS as readonly string[]).includes(key);
}

export function roundCents(amount: number): number {
  return Math.round(amount * 100) / 100;
}

/** One guard-rail piece. $62 stays the price of the 10 ft rail. */
export function guardRailUnitPrice(lengthFt: number): number {
  return roundCents(
    (STEEL_WEIGHTS.anchors.rail * lengthFt) / STEEL_WEIGHTS.reference.railLengthFt,
  );
}

export function guardRailWeightLb(lengthFt: number): number {
  return STEEL_WEIGHTS.railLbPerFt * lengthFt;
}

export function guardPostWeightLb(heightIn: number): number {
  return STEEL_WEIGHTS.postLbPerFt * (heightIn / 12);
}

function inches(value: number, fallback: number): number {
  if (!Number.isFinite(value) || value <= 0) return fallback;
  return value;
}

/** Same panel count the elevation drawing uses. */
export function bracePanelCount(heightIn: number): number {
  return Math.max(2, Math.round(heightIn / 48));
}

export function uprightWeightLb(heightIn: number, depthIn: number): number {
  const ref = STEEL_WEIGHTS.reference;
  const height = inches(heightIn, ref.uprightHeight);
  const depth = inches(depthIn, ref.uprightDepth);
  const heightFt = height / 12;
  const depthFt = depth / 12;
  const columns = 2 * STEEL_WEIGHTS.columnLbPerFt * heightFt;
  const panels = bracePanelCount(height);
  const panelFt = heightFt / panels;
  const diagonalFt = Math.hypot(depthFt, panelFt);
  const horizontals = 2 + (panels - 1);
  const braceFt = horizontals * depthFt + panels * diagonalFt;
  return columns + STEEL_WEIGHTS.braceLbPerFt * braceFt;
}

export function beamFaceInches(partNo: string | undefined): number | null {
  const match = /^BM-\d+-(\d+)$/.exec((partNo ?? "").trim());
  if (!match) return null;
  const code = Number(match[1]);
  if (code < 20 || code > 80) return null;
  return code / 10;
}

export function beamWeightLb(lengthIn: number, faceInches: number): number {
  const ref = STEEL_WEIGHTS.reference;
  const length = inches(lengthIn, ref.beamLength);
  const face = inches(faceInches, ref.beamFaceInches);
  const lbPerFt = STEEL_WEIGHTS.beamLbPerFtAt4InFace * (face / ref.beamFaceInches);
  return lbPerFt * (length / 12);
}

export function deckWidthInches(partNo: string | undefined): number | null {
  const text = (partNo ?? "").trim();
  const separated = /^WD-(\d+)-(\d+)-[A-Za-z0-9]+$/.exec(text);
  const catalog = separated ? null : /^WD-(\d{2})(\d{2,3})-[A-Za-z0-9]+$/.exec(text);
  const width = separated ? Number(separated[2]) : catalog ? Number(catalog[2]) : NaN;
  if (!Number.isFinite(width) || width < 12 || width > 120) return null;
  return width;
}

export function deckWeightLb(depthIn: number, widthIn: number): number {
  const ref = STEEL_WEIGHTS.reference;
  const depth = inches(depthIn, ref.deckDepth);
  const width = inches(widthIn, ref.deckWidth);
  return STEEL_WEIGHTS.deckLbPerSqFt * (depth / 12) * (width / 12);
}

export function spacerWeightLb(lengthIn: number): number {
  const length = inches(lengthIn, STEEL_WEIGHTS.reference.spacerLength);
  return STEEL_WEIGHTS.spacerLbPerFt * (length / 12);
}

interface SteelSpecs {
  beamFace: number;
  deckWidth: number;
}

function specsOf(group: Pick<ConfigGroup, "partNumbers">, inherited?: SteelSpecs): SteelSpecs {
  const ref = STEEL_WEIGHTS.reference;
  return {
    beamFace: beamFaceInches(group.partNumbers?.beam) ?? inherited?.beamFace ?? ref.beamFaceInches,
    deckWidth: deckWidthInches(group.partNumbers?.wireDeck) ?? inherited?.deckWidth ?? ref.deckWidth,
  };
}

export function componentWeightLb(
  group: Pick<
    ConfigGroup,
    "uprightHeight" | "uprightDepth" | "beamLength" | "rowSpacerLength" | "partNumbers"
  >,
  key: SizedPartKey,
  inherited?: SteelSpecs,
): number {
  const specs = specsOf(group, inherited);
  switch (key) {
    case "upright":
      return uprightWeightLb(group.uprightHeight, group.uprightDepth);
    case "beam":
      return beamWeightLb(group.beamLength, specs.beamFace);
    case "wireDeck":
      return deckWeightLb(group.uprightDepth, specs.deckWidth);
    case "rowSpacer":
      return spacerWeightLb(group.rowSpacerLength || 12);
  }
}

export function referenceWeightLb(key: SizedPartKey): number {
  const ref = STEEL_WEIGHTS.reference;
  switch (key) {
    case "upright":
      return uprightWeightLb(ref.uprightHeight, ref.uprightDepth);
    case "beam":
      return beamWeightLb(ref.beamLength, ref.beamFaceInches);
    case "wireDeck":
      return deckWeightLb(ref.deckDepth, ref.deckWidth);
    case "rowSpacer":
      return spacerWeightLb(ref.spacerLength);
  }
}

function catalogAnchor(key: SizedPartKey): PriceAnchor {
  return { price: STEEL_WEIGHTS.anchors[key], weightLb: referenceWeightLb(key) };
}

function implicitAnchor(group: ConfigGroup, key: SizedPartKey, specs: SteelSpecs): PriceAnchor {
  const stored = group.unitPrices?.[key];
  const catalogPrice = STEEL_WEIGHTS.anchors[key];
  if (typeof stored !== "number" || Math.abs(stored - catalogPrice) < CATALOG_MATCH_CENTS) {
    return catalogAnchor(key);
  }
  return { price: stored, weightLb: componentWeightLb(group, key, specs) };
}

export function alignUnitPrices(
  group: ConfigGroup,
  prev?: ConfigGroup,
): { unitPrices: PriceCatalog; priceAnchors: Partial<Record<PartKey, PriceAnchor>> } {
  const prevSpecs = specsOf(prev ?? group);
  const nextSpecs = specsOf(group, prevSpecs);
  const anchors: Partial<Record<PartKey, PriceAnchor>> = { ...group.priceAnchors };
  const unitPrices: PriceCatalog = { ...group.unitPrices };

  for (const key of SIZED_PART_KEYS) {
    const nextWeight = componentWeightLb(group, key, nextSpecs);
    let anchor = anchors[key];
    if (!anchor || !(anchor.weightLb > 0)) {
      anchor = implicitAnchor(prev ?? group, key, prevSpecs);
      anchors[key] = anchor;
    }
    unitPrices[key] =
      nextWeight > 0 && anchor.weightLb > 0
        ? roundCents((anchor.price * nextWeight) / anchor.weightLb)
        : anchor.price;
  }

  return { unitPrices, priceAnchors: anchors };
}

export function quoteUnitPrice(group: ConfigGroup, key: PartKey): number {
  if (!isSizedPart(key)) return group.unitPrices?.[key] ?? 0;
  return alignUnitPrices(group).unitPrices[key];
}

export function setPriceAnchor(
  group: ConfigGroup,
  key: PartKey,
  price: number,
): { unitPrices: PriceCatalog; priceAnchors: Partial<Record<PartKey, PriceAnchor>> } {
  const unitPrices = { ...group.unitPrices, [key]: price };
  if (!isSizedPart(key)) return { unitPrices, priceAnchors: group.priceAnchors ?? {} };
  const weightLb = componentWeightLb(group, key);
  return {
    unitPrices,
    priceAnchors: {
      ...group.priceAnchors,
      [key]: { price, weightLb: weightLb > 0 ? weightLb : referenceWeightLb(key) },
    },
  };
}

/**
 * Unit price for one step beam of a specific length x face height.
 * Scales from the group's beam price anchor by steel weight, so the
 * group-default spec keeps its existing price.
 */
export function beamQuoteUnitPrice(
  group: ConfigGroup,
  lengthIn: number,
  faceInches: number,
): number {
  const specs = specsOf(group);
  const anchor = group.priceAnchors?.beam;
  const base =
    anchor && anchor.weightLb > 0
      ? anchor
      : implicitAnchor(group, "beam", specs);
  const weight = beamWeightLb(lengthIn, faceInches);
  return base.weightLb > 0 ? roundCents((base.price * weight) / base.weightLb) : base.price;
}
