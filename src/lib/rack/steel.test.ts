import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  alignUnitPrices,
  beamWeightLb,
  guardRailUnitPrice,
  guardRailWeightLb,
  referenceWeightLb,
  roundCents,
  setPriceAnchor,
  uprightWeightLb,
} from "./steel.ts";
import type { ConfigGroup, PartCatalog, PriceCatalog } from "./types.ts";

const prices: PriceCatalog = {
  upright: 185,
  beam: 48.5,
  wireDeck: 22,
  rowSpacer: 8.5,
  anchor: 3.25,
  safetyPin: 0.75,
  columnProtector: 28,
  endProtector: 185,
};

const parts: PartCatalog = {
  upright: "UP-96-42",
  beam: "BM-96-40",
  wireDeck: "WD-4246-FL",
  rowSpacer: "RS-12-HD",
  anchor: "ANC-12-4",
  safetyPin: "PIN-U-LOCK",
  columnProtector: "CP-12-BOOT",
  endProtector: "EAP-42",
};

function group(overrides: Partial<ConfigGroup> = {}): ConfigGroup {
  return {
    id: "A1",
    name: "A1",
    manufacturer: "UMH",
    visibleInFloorPlan: true,
    colorAccent: "#2d8a4e",
    numRows: 2,
    baysPerRow: 2,
    isDoubleRow: false,
    rowMultiplicity: 1,
    rowSpacerLength: 12,
    uprightHeight: 96,
    uprightDepth: 42,
    basePlate: '5"x8" (4 holes)',
    uprightColor: "#1b6b38",
    beamLength: 96,
    beamCapacity: 5000,
    beamColor: "#e65100",
    deckingType: "Wire Decking",
    hasColumnProtectors: true,
    hasEndProtectors: false,
    rowLayouts: [],
    beamLevels: [],
    partNumbers: { ...parts },
    unitPrices: { ...prices },
    ...overrides,
  };
}

describe("steel prices", () => {
  it("keeps the 10 ft guard rail at $62 and scales shorter rails", () => {
    assert.equal(guardRailUnitPrice(10), 62);
    assert.equal(guardRailUnitPrice(8), 49.6);
    assert.equal(guardRailUnitPrice(5), 31);
    assert.equal(guardRailUnitPrice(2), 12.4);
    assert.equal(guardRailWeightLb(10), 35);
  });

  it("keeps the A1 catalog prices at the reference sizes", () => {
    const priced = alignUnitPrices(group());
    assert.equal(priced.unitPrices.upright, 185);
    assert.equal(priced.unitPrices.beam, 48.5);
    assert.equal(priced.unitPrices.wireDeck, 22);
    assert.equal(priced.unitPrices.rowSpacer, 8.5);
    assert.equal(priced.unitPrices.anchor, 3.25);
    assert.equal(priced.unitPrices.endProtector, 185);
  });

  it("prices a 72 inch profile-40 beam from the 96 inch anchor", () => {
    const priced = alignUnitPrices(group({ beamLength: 72 }));
    assert.equal(priced.unitPrices.beam, 36.38);
    assert.ok(beamWeightLb(72, 4) < beamWeightLb(96, 4));
  });

  it("scales a heavier beam profile and a shallower deck and a longer spacer", () => {
    const heavier = alignUnitPrices(
      group({ partNumbers: { ...parts, beam: "BM-96-55" } }),
    );
    assert.equal(heavier.unitPrices.beam, 66.69);
    const shallow = alignUnitPrices(group({ uprightDepth: 24 }));
    assert.equal(shallow.unitPrices.wireDeck, 12.57);
    assert.equal(shallow.unitPrices.upright < 185, true);
    const flue = alignUnitPrices(group({ rowSpacerLength: 18 }));
    assert.equal(flue.unitPrices.rowSpacer, 12.75);
  });

  it("scales a 120 by 24 upright from the 96 by 42 anchor", () => {
    const next = group({ uprightHeight: 120, uprightDepth: 24 });
    const priced = alignUnitPrices(next);
    const expected = roundCents(
      (185 * uprightWeightLb(120, 24)) / referenceWeightLb("upright"),
    );
    assert.equal(priced.unitPrices.upright, expected);
    assert.equal(priced.unitPrices.beam, 48.5);
  });

  it("treats an edited price as the anchor at that size", () => {
    const current = group({ beamLength: 72 });
    const edited = setPriceAnchor(current, "beam", 48.5);
    assert.equal(edited.unitPrices.beam, 48.5);
    const longer = alignUnitPrices(
      group({
        beamLength: 96,
        unitPrices: edited.unitPrices,
        priceAnchors: edited.priceAnchors,
      }),
    );
    assert.equal(longer.unitPrices.beam, 64.67);
  });

  it("keeps a custom saved price at its saved size, and still loads a catalog price", () => {
    const custom = alignUnitPrices(
      group({ beamLength: 72, unitPrices: { ...prices, beam: 61 } }),
    );
    assert.equal(custom.unitPrices.beam, 61);
    assert.equal(custom.unitPrices.upright, 185);
    const legacy = alignUnitPrices(group({ beamLength: 72, uprightDepth: 36 }));
    assert.equal(legacy.unitPrices.beam, 36.38);
    assert.equal(legacy.unitPrices.anchor, 3.25);
  });
});
