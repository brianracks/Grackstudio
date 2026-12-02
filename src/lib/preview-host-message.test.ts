import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parsePreviewHostMessage } from "./preview-host-message.ts";

const base = {
  channel: "grok-preview-bridge",
  version: 1,
};

describe("parsePreviewHostMessage", () => {
  it("accepts hello and ignores extra keys", () => {
    assert.deepEqual(parsePreviewHostMessage({ ...base, type: "hello", extra: true }), {
      type: "hello",
    });
  });

  it("accepts navigate, history, and connector-token-ready", () => {
    assert.deepEqual(parsePreviewHostMessage({ ...base, type: "navigate", path: "/plans" }), {
      type: "navigate",
      path: "/plans",
    });
    assert.deepEqual(parsePreviewHostMessage({ ...base, type: "history", delta: -1 }), {
      type: "history",
      delta: -1,
    });
    assert.deepEqual(parsePreviewHostMessage({ ...base, type: "history", delta: 1 }), {
      type: "history",
      delta: 1,
    });
    assert.deepEqual(parsePreviewHostMessage({ ...base, type: "connector-token-ready" }), {
      type: "connector-token-ready",
    });
  });

  it("rejects malformed envelopes and out-of-range fields", () => {
    assert.equal(parsePreviewHostMessage(null), null);
    assert.equal(parsePreviewHostMessage([]), null);
    assert.equal(parsePreviewHostMessage("hello"), null);
    assert.equal(parsePreviewHostMessage({ ...base, channel: "other", type: "hello" }), null);
    assert.equal(parsePreviewHostMessage({ ...base, version: 2, type: "hello" }), null);
    assert.equal(parsePreviewHostMessage({ ...base, version: 1.5, type: "hello" }), null);
    assert.equal(parsePreviewHostMessage({ ...base, version: 0, type: "hello" }), null);
    assert.equal(parsePreviewHostMessage({ ...base, type: "" }), null);
    assert.equal(parsePreviewHostMessage({ ...base, type: "navigate", path: "" }), null);
    assert.equal(parsePreviewHostMessage({ ...base, type: "navigate" }), null);
    assert.equal(parsePreviewHostMessage({ ...base, type: "history", delta: 0 }), null);
    assert.equal(parsePreviewHostMessage({ ...base, type: "history", delta: "-1" }), null);
    assert.equal(parsePreviewHostMessage({ ...base, type: "ping" }), null);
  });
});
