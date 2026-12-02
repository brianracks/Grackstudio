import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { manualLineToBom, sanitizeManualBomLines } from "./manual-bom.ts";

describe("manual BOM lines", () => {
  it("drops junk and keeps a saved line", () => {
    const lines = sanitizeManualBomLines([
      null,
      { description: "no id" },
      { id: "a", description: "Label", partNo: "X-1", unitPrice: 12.5, qty: 3 },
      { id: "b", qty: 0, unitPrice: "nope" },
    ]);
    assert.deepEqual(lines, [
      { id: "a", description: "Label", partNo: "X-1", unitPrice: 12.5, qty: 3 },
      { id: "b", description: "", partNo: "", unitPrice: 0, qty: 1 },
    ]);
  });

  it("returns an empty list when a saved design has no manual lines", () => {
    assert.deepEqual(sanitizeManualBomLines(undefined), []);
    assert.deepEqual(sanitizeManualBomLines({}), []);
  });

  it("adds the line total from quantity and unit price", () => {
    const line = manualLineToBom({
      id: "a",
      description: "  ",
      partNo: "PIN-1",
      unitPrice: 2.5,
      qty: 4,
    });
    assert.equal(line.description, "Additional item");
    assert.equal(line.partNo, "PIN-1");
    assert.equal(line.partKey, "custom");
    assert.equal(line.lineTotal, 10);
    assert.equal(line.weightLb, null);
  });
});
