import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { palletLoads } from "./pallet-loads.ts";

describe("pallet loads", () => {
  it("puts a load on the top beam even when that beam is at the frame top", () => {
    const loads = palletLoads([48, 96]);
    assert.equal(loads.length, 3);
    const top = loads[2];
    assert.ok(top.yBottom > 96);
    assert.ok(top.cargoH > 20);
    const middle = loads[1];
    assert.ok(Math.abs(top.cargoH - middle.cargoH) < 1);
  });

  it("still loads the only beam when it is the top of the frame", () => {
    const loads = palletLoads([96]);
    assert.equal(loads.length, 2);
    assert.ok(loads[1].yBottom > 96);
  });

  it("uses the highest beam as the top even if the list is unsorted", () => {
    const loads = palletLoads([96, 48]);
    assert.equal(loads.length, 3);
    assert.ok(loads[2].yBottom > 96);
  });
});