import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bomPartNumber, refreshPartNumbers } from "./part-numbers.ts";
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

const catalog: PartCatalog = {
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
    partNumbers: { ...catalog },
    unitPrices: { ...prices },
    ...overrides,
  };
}

describe("sized part numbers", () => {
  const a1 = group();

  it("keeps the A1 starter numbers for a 96 in frame, 42 in depth, and 96 in beam", () => {
    const numbers = refreshPartNumbers(a1);
    assert.equal(numbers.upright, "UP-96-42");
    assert.equal(numbers.beam, "BM-96-40");
    assert.equal(numbers.wireDeck, "WD-4246-FL");
    assert.equal(numbers.rowSpacer, "RS-12-HD");
    assert.equal(numbers.anchor, "ANC-12-4");
    assert.equal(numbers.safetyPin, "PIN-U-LOCK");
    assert.equal(numbers.columnProtector, "CP-12-BOOT");
    assert.equal(numbers.endProtector, "EAP-42");
    assert.equal(a1.unitPrices.beam, 48.5);
    assert.equal(a1.unitPrices.upright, 185);
  });

  it("rewrites a beam length and keeps the profile suffix", () => {
    const next = { ...a1, beamLength: 72 };
    const numbers = refreshPartNumbers(next, a1);
    assert.equal(numbers.beam, "BM-72-40");
    assert.equal(bomPartNumber(next, "beam"), "BM-72-40");
    assert.equal(numbers.upright, "UP-96-42");
  });

  it("keeps a 55 profile from the catalog beam when the length changes", () => {
    const catalog = {
      ...a1,
      beamLength: 144,
      partNumbers: { ...a1.partNumbers, beam: "BM-144-55" },
    };
    const next = { ...catalog, beamLength: 120 };
    assert.equal(refreshPartNumbers(next, catalog).beam, "BM-120-55");
  });

  it("rewrites frame height and depth, and the deck depth, without new prices", () => {
    const next = { ...a1, uprightHeight: 120, uprightDepth: 24 };
    const numbers = refreshPartNumbers(next, a1);
    assert.equal(numbers.upright, "UP-120-24");
    assert.equal(numbers.wireDeck, "WD-2446-FL");
    assert.equal(numbers.beam, "BM-96-40");
    assert.equal(numbers.endProtector, "EAP-42");
    assert.deepEqual(next.unitPrices, a1.unitPrices);
  });

  it("rewrites the row spacer length and keeps the duty suffix", () => {
    const next = { ...a1, rowSpacerLength: 18 };
    assert.equal(refreshPartNumbers(next, a1).rowSpacer, "RS-18-HD");
  });

  it("keeps a hand-edited number until that component's size changes", () => {
    const custom = {
      ...a1,
      partNumbers: { ...a1.partNumbers, beam: "ACME-BEAM", upright: "FRAME-9" },
    };
    assert.equal(refreshPartNumbers(custom).beam, "ACME-BEAM");
    assert.equal(refreshPartNumbers(custom).upright, "FRAME-9");

    const longer = { ...custom, beamLength: 108 };
    assert.equal(refreshPartNumbers(longer, custom).beam, "BM-108-55");
    assert.equal(refreshPartNumbers(longer, custom).upright, "FRAME-9");

    const taller = { ...custom, uprightHeight: 144 };
    assert.equal(refreshPartNumbers(taller, custom).upright, "UP-144-42");
    assert.equal(refreshPartNumbers(taller, custom).beam, "ACME-BEAM");
  });

  it("keeps a hand-edited profile suffix on the next length change", () => {
    const edited = {
      ...a1,
      partNumbers: { ...a1.partNumbers, beam: "BM-96-55" },
    };
    const next = { ...edited, beamLength: 72 };
    assert.equal(refreshPartNumbers(next, edited).beam, "BM-72-55");
  });

  it("corrects a stale size token on load and keeps a custom number", () => {
    const saved = group({
      uprightDepth: 30,
      beamLength: 72,
      rowSpacerLength: 8,
      partNumbers: {
        ...catalog,
        upright: "UP-96-42",
        beam: "SPECIAL",
        wireDeck: "WD-4246-FL",
        rowSpacer: "RS-12-HD",
      },
      unitPrices: { ...prices, beam: 61 },
    });
    const loaded = refreshPartNumbers(saved);
    assert.equal(loaded.upright, "UP-96-30");
    assert.equal(loaded.beam, "SPECIAL");
    assert.equal(loaded.wireDeck, "WD-3046-FL");
    assert.equal(loaded.rowSpacer, "RS-8-HD");
    assert.equal(loaded.anchor, "ANC-12-4");
    assert.equal(saved.unitPrices.beam, 61);
  });
});
