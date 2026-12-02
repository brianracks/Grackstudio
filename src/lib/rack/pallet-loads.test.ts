import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PALLET_HEIGHT_IN, palletLoads } from "./pallet-loads.ts";

const face = 4;

describe("pallet loads", () => {
  it("seats the pallet on the beam top, including the beam at the frame top", () => {
    const loads = palletLoads([
      { height: 48, faceH: face },
      { height: 96, faceH: face },
    ]);
    assert.equal(loads.length, 3);
    assert.equal(loads[0].seatY, 0);
    assert.equal(loads[1].seatY, 48 + face / 2);
    assert.equal(loads[2].seatY, 96 + face / 2);
    assert.ok(loads[2].cargoH > 20);
    const middleTop = loads[1].seatY + PALLET_HEIGHT_IN + loads[1].cargoH;
    assert.ok(middleTop < 96 - face / 2);
  });

  it("still loads the only beam when it is the top of the frame", () => {
    const loads = palletLoads([{ height: 96, faceH: face }]);
    assert.equal(loads.length, 2);
    assert.equal(loads[1].seatY, 96 + face / 2);
  });

  it("uses the highest beam as the top even if the list is unsorted", () => {
    const loads = palletLoads([
      { height: 96, faceH: face },
      { height: 48, faceH: face },
    ]);
    assert.equal(loads.length, 3);
    assert.equal(loads[2].seatY, 96 + face / 2);
  });
});
