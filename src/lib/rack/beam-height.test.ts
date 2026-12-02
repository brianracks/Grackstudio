import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { evenBeamHeight } from "./beam-height.ts";

describe("evenBeamHeight", () => {
  it("snaps the first 2 inch step off an odd elevation toward that direction", () => {
    assert.equal(evenBeamHeight(49, 51, 12, 96), 50);
    assert.equal(evenBeamHeight(49, 47, 12, 96), 48);
    assert.equal(evenBeamHeight(50, 52, 12, 96), 52);
    assert.equal(evenBeamHeight(50, 48, 12, 96), 48);
  });

  it("snaps a typed or dragged value to the nearest even inch", () => {
    assert.equal(evenBeamHeight(40, 55, 12, 96), 56);
    assert.equal(evenBeamHeight(40, 53, 12, 96), 54);
    assert.equal(evenBeamHeight(80, 96.4, 12, 120), 96);
  });

  it("stays even after the clearance and frame-top clamp", () => {
    assert.equal(evenBeamHeight(90, 100, 12, 97), 96);
    assert.equal(evenBeamHeight(40, 50, 55, 96), 56);
    assert.equal(evenBeamHeight(70, 60, 12, 61), 60);
  });
});
