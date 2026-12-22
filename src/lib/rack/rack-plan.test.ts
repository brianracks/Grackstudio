import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEMO_GROUPS } from "./defaults.ts";
import { rackRunPlan, rotateRowsTogether } from "./rack-plan.ts";
import type { ConfigGroup, PlanPoint } from "./types.ts";

function group(overrides: Partial<ConfigGroup> = {}): ConfigGroup {
  return {
    ...DEMO_GROUPS[0],
    id: "A1",
    baysPerRow: 2,
    beamLength: 96,
    uprightDepth: 42,
    uprightHeight: 192,
    numRows: 1,
    rowMultiplicity: 1,
    isDoubleRow: false,
    hasEndProtectors: false,
    hasColumnProtectors: false,
    rowLayouts: [{ id: "R1", xFt: 10, yFt: 20, rotation: 0 }],
    ...overrides,
  };
}

function near(a: PlanPoint, b: PlanPoint, tolerance = 1e-6) {
  assert.ok(
    Math.hypot(a.xFt - b.xFt, a.yFt - b.yFt) <= tolerance,
    `expected (${b.xFt}, ${b.yFt}), got (${a.xFt}, ${a.yFt})`,
  );
}

describe("rack run plan", () => {
  it("tiles bays of a straight run and shares the divider", () => {
    const run = rackRunPlan(group(), { id: "R1", xFt: 10, yFt: 20, rotation: 0 });
    assert.equal(run.bays.length, 2);
    assert.equal(run.bays[0].label, "A1-R1-B1");
    assert.equal(run.bays[1].label, "A1-R1-B2");
    near(run.bays[0].corners[0], { xFt: 10, yFt: 20 });
    near(run.bays[0].corners[1], { xFt: 18, yFt: 20 });
    near(run.bays[0].corners[2], { xFt: 18, yFt: 23.5 });
    near(run.bays[0].corners[3], { xFt: 10, yFt: 23.5 });
    near(run.bays[0].center, { xFt: 14, yFt: 21.75 });
    const shared = run.bays[0].corners.filter((point) =>
      run.bays[1].corners.some(
        (other) => Math.hypot(point.xFt - other.xFt, point.yFt - other.yFt) < 1e-6,
      ),
    );
    assert.equal(shared.length, 2);
  });

  it("rotates the whole run around its center so bays stay connected", () => {
    const row = { id: "R1", xFt: 10, yFt: 20, rotation: 45 };
    const run = rackRunPlan(group(), row);
    const shared = run.bays[0].corners.filter((point) =>
      run.bays[1].corners.some(
        (other) => Math.hypot(point.xFt - other.xFt, point.yFt - other.yFt) < 1e-6,
      ),
    );
    assert.equal(shared.length, 2);
    const edgeX = run.bays[0].corners[1].xFt - run.bays[0].corners[0].xFt;
    const edgeY = run.bays[0].corners[1].yFt - run.bays[0].corners[0].yFt;
    assert.ok(Math.abs(edgeX) > 0.5 && Math.abs(edgeY) > 0.5);
    assert.ok(Math.abs(run.bays[0].labelAngleRad - Math.PI / 4) < 1e-6);
  });
});

describe("rotate rows together", () => {
  const pair = () =>
    group({
      numRows: 2,
      rowLayouts: [
        { id: "R1", xFt: 0, yFt: 0, rotation: 0 },
        { id: "R2", xFt: 0, yFt: 10, rotation: 0 },
      ],
    });

  function centers(rows: { xFt: number; yFt: number }[]) {
    return rows.map((row) => ({ xFt: row.xFt + 8, yFt: row.yFt + 1.75 }));
  }

  it("leaves a single row to spin on its own center", () => {
    assert.equal(rotateRowsTogether([group()], [{ groupIndex: 0, rowIndex: 0 }], 90), null);
  });

  it("turns a block 90° around one center and keeps the aisle", () => {
    const before = pair();
    const after = rotateRowsTogether(
      [before],
      [
        { groupIndex: 0, rowIndex: 0 },
        { groupIndex: 0, rowIndex: 1 },
      ],
      90,
    );
    assert.ok(after);
    const rows = after[0].rowLayouts;
    assert.equal(rows[0].rotation, 90);
    assert.equal(rows[1].rotation, 90);
    near({ xFt: rows[0].xFt, yFt: rows[0].yFt }, { xFt: 5, yFt: 5 });
    near({ xFt: rows[1].xFt, yFt: rows[1].yFt }, { xFt: -5, yFt: 5 });
    const [a, b] = centers(rows);
    const gap = Math.hypot(a.xFt - b.xFt, a.yFt - b.yFt) - 3.5;
    assert.ok(Math.abs(gap - 6.5) < 1e-6);
  });
});
