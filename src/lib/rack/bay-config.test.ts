import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { beamSpecTotals, mutateBayLevels, patchBays, resolveBay, rowLengthIn, sanitizeBayOverrides } from "./bay-config.ts";
import { computeBom } from "./bom.ts";
import { DEMO_GROUPS } from "./defaults.ts";
import { groupPalletPositions, hydrateGroup, rowFootprint } from "./geometry.ts";
import type { ConfigGroup } from "./types.ts";

function group(patch: Partial<ConfigGroup> = {}): ConfigGroup {
  return {
    ...structuredClone(DEMO_GROUPS[0]),
    numRows: 1,
    baysPerRow: 2,
    rowMultiplicity: 1,
    isDoubleRow: false,
    beamLength: 96,
    beamLevels: [
      { height: 48, faceHeight: '4"', pinType: "4P", description: "Level 1" },
      { height: 96, faceHeight: '4"', pinType: "4P", description: "Level 2" },
    ],
    ...patch,
  };
}

describe("per-bay configuration", () => {
  it("old designs without overrides resolve to group defaults", () => {
    const g = group();
    assert.equal(g.bayOverrides, undefined);
    const bay = resolveBay(g, 0, 1);
    assert.equal(bay.beamLength, 96);
    assert.equal(bay.beamLevels.length, 2);
    assert.equal(bay.overridden, false);
    assert.equal(hydrateGroup(g, 0).bayOverrides, undefined);
  });

  it("bay overrides are independent of neighboring bays and other rows", () => {
    const g = group({
      numRows: 2,
      bayOverrides: {
        "0:0": {
          beamLength: 144,
          beamLevels: [{ height: 60, faceHeight: '6"', pinType: "4P", description: "L1" }],
        },
      },
    });
    assert.equal(resolveBay(g, 0, 0).beamLength, 144);
    assert.equal(resolveBay(g, 0, 0).beamLevels[0].height, 60);
    assert.equal(resolveBay(g, 0, 1).beamLength, 96);
    assert.equal(resolveBay(g, 0, 1).beamLevels.length, 2);
    assert.equal(resolveBay(g, 1, 0).beamLength, 96);
    assert.equal(rowLengthIn(g, 0), 240);
    assert.equal(rowLengthIn(g, 1), 192);
    assert.equal(rowFootprint(g, 0).lengthFt, 20);
    assert.equal(rowFootprint(g, 1).lengthFt, 16);
  });

  it("sanitize drops out-of-range and junk overrides", () => {
    const clean = sanitizeBayOverrides(
      group({
        bayOverrides: {
          "0:0": { beamLength: 120 },
          "0:9": { beamLength: 120 },
          "5:0": { beamLength: 120 },
          "0:1": { beamLength: 9999, beamLevels: [{ height: 999, faceHeight: "bogus", pinType: "", description: "" }] },
          junk: { beamLength: 96 },
        } as ConfigGroup["bayOverrides"],
      }),
    );
    assert.deepEqual(Object.keys(clean ?? {}).sort(), ["0:0", "0:1"]);
    assert.equal(clean?.["0:1"].beamLength, undefined);
    assert.equal(clean?.["0:1"].beamLevels?.[0].faceHeight, '5"');
    assert.ok((clean?.["0:1"].beamLevels?.[0].height ?? 0) <= 96);
  });

  it("beam spec totals group by length x face with exact counts", () => {
    // Bay 1: 96" x 4" face, 3 levels. Bay 2: 144" x 6" face, 2 levels.
    const g = group({
      bayOverrides: {
        "0:0": {
          beamLength: 96,
          beamLevels: [36, 72, 96].map((height) => ({
            height,
            faceHeight: '4"',
            pinType: "4P",
            description: "",
          })),
        },
        "0:1": {
          beamLength: 144,
          beamLevels: [48, 96].map((height) => ({
            height,
            faceHeight: '6"',
            pinType: "4P",
            description: "",
          })),
        },
      },
    });
    assert.deepEqual(beamSpecTotals(g, 1), [
      { beamLength: 96, faceHeight: '4"', qty: 6 },
      { beamLength: 144, faceHeight: '6"', qty: 4 },
    ]);
    // Double row doubles every beam.
    assert.deepEqual(
      beamSpecTotals(g, 2).map((spec) => spec.qty),
      [12, 8],
    );
  });

  it("BOM emits one beam line per spec with spec part numbers", () => {
    const g = group({
      bayOverrides: {
        "0:1": {
          beamLength: 144,
          beamLevels: [{ height: 96, faceHeight: '6"', pinType: "4P", description: "" }],
        },
      },
    });
    const { lines } = computeBom([g]);
    const beams = lines.filter((line) => line.type === "Step Beam");
    assert.equal(beams.length, 2);
    const standard = beams.find((line) => line.description.startsWith('96"'));
    const long = beams.find((line) => line.description.startsWith('144"'));
    assert.equal(standard?.qty, 4); // bay 1: 2 levels x 2 beams
    assert.equal(standard?.partNo, "BM-96-40");
    assert.equal(long?.qty, 2); // bay 2: 1 level x 2 beams
    assert.equal(long?.partNo, "BM-144-60");
    assert.ok((long?.unitPrice ?? 0) > (standard?.unitPrice ?? 0));
  });

  it("pallet positions follow per-bay length and levels", () => {
    const g = group({
      bayOverrides: {
        "0:1": {
          beamLength: 144,
          beamLevels: [{ height: 96, faceHeight: '6"', pinType: "4P", description: "" }],
        },
      },
    });
    // Bay 1: 2 pallets x (2 levels + floor) = 6. Bay 2: 3 x (1 + floor) = 6.
    assert.equal(groupPalletPositions(g), 12);
  });

  it("apply-to-row ON patches length and face on every bay; OFF only the selected bay", () => {
    const base = group({ baysPerRow: 4 });
    const rowPatched = { ...base, bayOverrides: patchBays(base, 0, 1, { beamLength: 144, faceHeight: '6"' }, "row") };
    for (let b = 0; b < 4; b++) {
      assert.equal(resolveBay(rowPatched, 0, b).beamLength, 144);
      assert.ok(resolveBay(rowPatched, 0, b).beamLevels.every((l) => l.faceHeight === '6"'));
    }
    // BOM follows: 4 bays x 2 levels x 2 beams = 16 of 144x6, none of 96x4.
    assert.deepEqual(beamSpecTotals(rowPatched, 1), [{ beamLength: 144, faceHeight: '6"', qty: 16 }]);

    const bayPatched = { ...base, bayOverrides: patchBays(base, 0, 1, { beamLength: 144 }, "bay") };
    assert.equal(resolveBay(bayPatched, 0, 1).beamLength, 144);
    assert.equal(resolveBay(bayPatched, 0, 0).beamLength, 96);
    assert.equal(resolveBay(bayPatched, 0, 2).beamLength, 96);
  });

  it("apply-to-row ON adds/removes/nudges levels on every bay; OFF only the selected bay", () => {
    const base = group({ baysPerRow: 3 });
    const added = {
      ...base,
      bayOverrides: mutateBayLevels(base, 0, 0, "row", (levels) => [
        ...levels,
        { height: 144, faceHeight: '4"', pinType: "4P", description: "Level 3" },
      ]),
    };
    for (let b = 0; b < 3; b++) assert.equal(resolveBay(added, 0, b).beamLevels.length, 3);

    const nudged = {
      ...added,
      bayOverrides: mutateBayLevels(added, 0, 2, "row", (levels) =>
        levels.map((l, i) => (i === 0 ? { ...l, height: l.height + 2 } : l)),
      ),
    };
    for (let b = 0; b < 3; b++) assert.equal(resolveBay(nudged, 0, b).beamLevels[0].height, 50);

    const removed = {
      ...nudged,
      bayOverrides: mutateBayLevels(nudged, 0, 1, "row", (levels) => levels.filter((_, i) => i !== 2)),
    };
    for (let b = 0; b < 3; b++) assert.equal(resolveBay(removed, 0, b).beamLevels.length, 2);

    const single = {
      ...base,
      bayOverrides: mutateBayLevels(base, 0, 1, "bay", (levels) => [
        ...levels,
        { height: 144, faceHeight: '4"', pinType: "4P", description: "Level 3" },
      ]),
    };
    assert.equal(resolveBay(single, 0, 1).beamLevels.length, 3);
    assert.equal(resolveBay(single, 0, 0).beamLevels.length, 2);
    assert.equal(resolveBay(single, 0, 2).beamLevels.length, 2);
  });
});
