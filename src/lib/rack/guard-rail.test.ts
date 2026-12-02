import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  guardRailPath,
  guardRailPieces,
  guardRailSpec,
  guardRailPartNo,
  normalizeRailLength,
  normalizeSectionCount,
  normalizeTurns,
  turnChoices,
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

  it("does not add a second post at a corner", () => {
    const straight = guardRailPieces("guard_rail_single", 4);
    const bent = guardRailSpec({
      type: "guard_rail_single",
      sectionLengthFt: 10,
      numSections: 4,
      turns: [
        { afterSection: 2, deltaDeg: -90 },
        { afterSection: 4, deltaDeg: 90 },
      ],
    });
    assert.deepEqual(straight, { posts: 5, rails: 4 });
    assert.equal(bent.posts, straight.posts);
    assert.equal(bent.rails, straight.rails);
  });

  it("turns the next sections 90 degrees up on the plan", () => {
    assert.equal(turnChoices(0).primary.label, "90° Up");
    assert.equal(turnChoices(0).primary.deltaDeg, -90);
    assert.equal(turnChoices(0).secondary.label, "90° Down");
    assert.equal(turnChoices(90).primary.label, "90° Left");
    const path = guardRailPath({
      xFt: 0,
      yFt: 0,
      rotation: 0,
      sectionLengthFt: 10,
      numSections: 3,
      turns: [
        { afterSection: 1, deltaDeg: -90 },
        { afterSection: 2, deltaDeg: -90 },
      ],
    });
    assert.equal(path.posts.length, 4);
    assert.ok(Math.abs(path.posts[1].xFt - 10) < 0.01);
    assert.ok(Math.abs(path.posts[2].yFt - (0.75 - 10)) < 0.01);
    assert.ok(Math.abs(path.posts[3].xFt - 0) < 0.01);
  });

  it("drops a turn once the section count falls below it and keeps a saved rail with none", () => {
    assert.deepEqual(normalizeTurns(undefined, 4), []);
    assert.deepEqual(
      normalizeTurns(
        [
          { afterSection: 2, deltaDeg: -90 },
          { afterSection: 4, deltaDeg: 90 },
        ],
        3,
      ),
      [{ afterSection: 2, deltaDeg: -90 }],
    );
    assert.deepEqual(normalizeTurns([{ afterSection: 3, deltaDeg: 90 }], 3), [
      { afterSection: 3, deltaDeg: 90 },
    ]);
  });

  it("defaults a missing saved length and section count", () => {
    assert.equal(normalizeRailLength(undefined), 10);
    assert.equal(normalizeSectionCount(undefined), 1);
    assert.equal(normalizeRailLength(12), 10);
    assert.equal(normalizeSectionCount(0), 1);
  });
});
