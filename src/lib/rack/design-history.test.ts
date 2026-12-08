import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HISTORY_LIMIT, pushPast, redoStep, undoStep } from "./design-history.ts";

describe("design history", () => {
  it("undoes and redoes one change, and a new edit drops redo", () => {
    const start = { walls: 0 };
    let history = { past: [] as Array<{ walls: number }>, future: [] as Array<{ walls: number }> };
    let current = start;
    history = pushPast(history, current);
    current = { walls: 1 };
    const undone = undoStep(history, current);
    assert.ok(undone);
    assert.deepEqual(undone.current, start);
    assert.equal(undone.history.past.length, 0);
    assert.equal(undone.history.future.length, 1);
    const redone = redoStep(undone.history, undone.current);
    assert.ok(redone);
    assert.deepEqual(redone.current, { walls: 1 });
    const branched = pushPast(undone.history, undone.current);
    assert.equal(branched.future.length, 0);
    assert.equal(undoStep({ past: [], future: [] }, current), null);
    assert.equal(redoStep({ past: [], future: [] }, current), null);
  });

  it("keeps about 100 steps", () => {
    let history = { past: [] as number[], future: [] as number[] };
    for (let i = 0; i < 150; i++) history = pushPast(history, i);
    assert.equal(history.past.length, HISTORY_LIMIT);
    assert.equal(history.past[0], 50);
    assert.equal(history.past[history.past.length - 1], 149);
    assert.equal(history.future.length, 0);
  });
});
