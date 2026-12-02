import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  guardRailPartNo,
  guardRailPieces,
  guardRailSpec,
  normalizeRailLength,
  normalizeSectionCount,
} from "./guard-rail.ts";

describe("guard rails", () => {
  it("keeps a saved 10 ft, 1-section run on the old price", () => {
    const spec = guardRailSpec({
      type: "guard_rail_single",
      sectionLengthFt: 10,
      numSections: 1,
    });
    assert.equal(spec.lengthFt, 10);
    assert.equal(spec.sections, 1);
    assert.equal(spec.posts, 2);
    assert.equal(spec.rails, 1);
    assert.equal(spec.partNo, "GR-10");
  });

  it("shares the middle post across a multi-section run", () => {
    const single = guardRailPieces("guard_rail_single", 4);
    assert.deepEqual(single, { posts: 5, rails: 4 });
    const doubled = guardRailPieces("guard_rail_double", 4);
    assert.deepEqual(doubled, { posts: 5, rails: 8 });
  });

  it("numbers a rail from its length", () => {
    assert.equal(guardRailPartNo(8), "GR-8");
    assert.equal(guardRailPartNo(2), "GR-2");
    assert.equal(guardRailPartNo(10), "GR-10");
  });

  it("defaults a missing saved length and section count", () => {
    assert.equal(normalizeRailLength(undefined), 10);
    assert.equal(normalizeSectionCount(undefined), 1);
    assert.equal(normalizeRailLength(12), 10);
    assert.equal(normalizeSectionCount(0), 1);
  });
});
