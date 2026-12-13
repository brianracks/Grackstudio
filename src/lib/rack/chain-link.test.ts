import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  clampGateOffset,
  fenceBomTotals,
  fenceFabricSpans,
  fenceLayout,
  gateBomTotals,
  hitChainLinkGate,
  hitChainLinkSegment,
  normalizeFenceHeight,
  normalizeGateWidth,
  resolvedGates,
  sanitizeChainLinkFences,
} from "./chain-link.ts";
import { deleteWallSegments } from "./plan-draw.ts";
import { computeBom } from "./bom.ts";

const pt = (xFt: number, yFt: number) => ({ xFt, yFt });

describe("chain-link fence posts", () => {
  it("10 ft run: 2 terminal posts, no line posts", () => {
    const layout = fenceLayout([pt(0, 0), pt(10, 0)]);
    assert.equal(layout.lengthFt, 10);
    assert.equal(layout.terminalPosts, 2);
    assert.equal(layout.linePosts, 0);
    assert.equal(layout.posts.length, 2);
  });

  it("25 ft run: 2 terminal + 2 line posts, spans under 10 ft", () => {
    const layout = fenceLayout([pt(0, 0), pt(25, 0)]);
    assert.equal(layout.terminalPosts, 2);
    assert.equal(layout.linePosts, 2);
    const xs = layout.posts.map((p) => p.point.xFt).sort((a, b) => a - b);
    assert.deepEqual(xs.map((x) => Math.round(x * 100) / 100), [0, 8.33, 16.67, 25]);
  });

  it("corner run counts the corner post once", () => {
    // 20 ft east then 20 ft south: 3 terminals (2 ends + corner), 1 line each leg.
    const layout = fenceLayout([pt(0, 0), pt(20, 0), pt(20, 20)]);
    assert.equal(layout.lengthFt, 40);
    assert.equal(layout.terminalPosts, 3);
    assert.equal(layout.linePosts, 2);
    assert.equal(layout.posts.length, 5);
  });

  it("top rail is 21 ft pieces rounded up per run", () => {
    assert.equal(fenceLayout([pt(0, 0), pt(21, 0)]).topRailPieces, 1);
    assert.equal(fenceLayout([pt(0, 0), pt(22, 0)]).topRailPieces, 2);
    assert.equal(fenceLayout([pt(0, 0), pt(42, 0)]).topRailPieces, 2);
  });

  it("height clamps to 4-12 ft", () => {
    assert.equal(normalizeFenceHeight(2), 4);
    assert.equal(normalizeFenceHeight(20), 12);
    assert.equal(normalizeFenceHeight(8), 8);
    assert.equal(normalizeFenceHeight(Number.NaN), 8);
  });

  it("sanitize drops junk and clamps heights", () => {
    const fences = sanitizeChainLinkFences([
      { id: "a", points: [pt(0, 0), pt(10, 0)], heightFt: 99 },
      { id: "", points: [pt(0, 0), pt(10, 0)], heightFt: 6 },
      { id: "b", points: [pt(0, 0)], heightFt: 6 },
      "nope",
    ]);
    assert.equal(fences.length, 1);
    assert.equal(fences[0].heightFt, 12);
  });

  it("hit test finds the nearest segment", () => {
    const fences = [{ id: "f1", points: [pt(0, 0), pt(20, 0), pt(20, 20)], heightFt: 8 }];
    assert.equal(hitChainLinkSegment(pt(10, 0.5), fences, 1)?.segment, 0);
    assert.equal(hitChainLinkSegment(pt(20.5, 10), fences, 1)?.segment, 1);
    assert.equal(hitChainLinkSegment(pt(10, 10), fences, 1), null);
  });
});

describe("chain-link fence BOM", () => {
  it("aggregates by height with fabric rounded up", () => {
    const totals = fenceBomTotals([
      { id: "a", points: [pt(0, 0), pt(25, 0)], heightFt: 8 },
      { id: "b", points: [pt(0, 5), pt(10.4, 5)], heightFt: 8 },
      { id: "c", points: [pt(0, 9), pt(10, 9)], heightFt: 6 },
    ]);
    assert.equal(totals.length, 2);
    const eight = totals.find((t) => t.heightFt === 8);
    assert.equal(eight?.fabricLf, 36); // 25 + 10.4 = 35.4 -> 36
    assert.equal(eight?.linePosts, 3); // 25' run: 2, 10.4' run: 1
    assert.equal(eight?.terminalPosts, 4);
    assert.equal(eight?.topRailPieces, 3); // ceil(25/21)=2 + ceil(10.4/21)=1
    const six = totals.find((t) => t.heightFt === 6);
    assert.equal(six?.fabricLf, 10);
    assert.equal(six?.terminalPosts, 2);
  });

  it("computeBom emits fabric, posts, and top rail lines", () => {
    const { lines } = computeBom([], [], [], [
      { id: "a", points: [pt(0, 0), pt(25, 0)], heightFt: 8 },
    ]);
    const byKey = new Map(lines.map((l) => [l.partKey, l]));
    assert.equal(byKey.get("clFabric")?.qty, 25);
    assert.match(byKey.get("clFabric")?.description ?? "", /8' H/);
    assert.equal(byKey.get("clLinePost")?.qty, 2);
    assert.equal(byKey.get("clTerminalPost")?.qty, 2);
    assert.equal(byKey.get("clTopRail")?.qty, 2);
  });
});

describe("chain-link gates", () => {
  const gate = (segment: number, offsetFt: number, widthFt = 6) => ({
    id: `g${segment}-${offsetFt}`,
    segment,
    offsetFt,
    widthFt,
  });

  it("gate posts frame the opening and fabric/top rail deduct the width", () => {
    // 30 ft run, 6 ft gate centered at 15: stretches 12 + 12, each 1 line post.
    const layout = fenceLayout([pt(0, 0), pt(30, 0)], [gate(0, 15)]);
    assert.equal(layout.gateCount, 1);
    assert.equal(layout.gatePosts, 2);
    assert.equal(layout.terminalPosts, 2);
    assert.equal(layout.linePosts, 2);
    assert.equal(layout.fabricLengthFt, 24);
    assert.equal(layout.topRailPieces, 2); // ceil(24/21)
    const gateXs = layout.posts
      .filter((p) => p.kind === "gate")
      .map((p) => p.point.xFt)
      .sort((a, b) => a - b);
    assert.deepEqual(gateXs, [12, 18]);
  });

  it("a line post that would fall in the opening is replaced by gate posts", () => {
    // 20 ft run normally has 1 line post at 10; a centered 6 ft gate removes it.
    const plain = fenceLayout([pt(0, 0), pt(20, 0)]);
    assert.equal(plain.linePosts, 1);
    const withGate = fenceLayout([pt(0, 0), pt(20, 0)], [gate(0, 10)]);
    assert.equal(withGate.linePosts, 0); // stretches 7 + 7 need none
    assert.equal(withGate.gatePosts, 2);
    assert.equal(withGate.fabricLengthFt, 14);
    assert.equal(withGate.topRailPieces, 1);
  });

  it("gate at a corner shares the terminal post", () => {
    const layout = fenceLayout([pt(0, 0), pt(20, 0)], [gate(0, 3)]);
    assert.equal(layout.gatePosts, 1); // only the far side is a new post
    assert.equal(layout.terminalPosts, 2);
  });

  it("width snaps to standard sizes and offset clamps inside the segment", () => {
    assert.equal(normalizeGateWidth(5), 4);
    assert.equal(normalizeGateWidth(7), 6);
    assert.equal(normalizeGateWidth(11), 10);
    assert.equal(normalizeGateWidth(Number.NaN), 6);
    assert.equal(clampGateOffset(-5, 6, 20), 3);
    assert.equal(clampGateOffset(99, 6, 20), 17);
    assert.equal(clampGateOffset(Number.NaN, 6, 20), 10);
    const fence = { id: "f", points: [pt(0, 0), pt(20, 0)], heightFt: 8, gates: [gate(0, 99, 10)] };
    const resolved = resolvedGates(fence)[0];
    assert.equal(resolved.offsetFt, 15);
    assert.equal(resolved.startFt, 10);
    assert.equal(resolved.endFt, 20);
  });

  it("sanitize keeps valid gates, clamps them, drops junk", () => {
    const fences = sanitizeChainLinkFences([
      {
        id: "a",
        points: [pt(0, 0), pt(20, 0)],
        heightFt: 8,
        gates: [
          { id: "g1", segment: 0, offsetFt: 500, widthFt: 7 },
          { id: "g1", segment: 0, offsetFt: 5, widthFt: 4 },
          { id: "g2", segment: 9, offsetFt: 5, widthFt: 4 },
          { id: "", segment: 0, offsetFt: 5, widthFt: 4 },
          "nope",
        ],
      },
    ]);
    assert.equal(fences[0].gates?.length, 1);
    assert.equal(fences[0].gates?.[0].widthFt, 6);
    assert.equal(fences[0].gates?.[0].offsetFt, 17);
  });

  it("hit test finds the gate before the fence segment", () => {
    const fences = [
      { id: "f1", points: [pt(0, 0), pt(30, 0)], heightFt: 8, gates: [gate(0, 15)] },
    ];
    assert.equal(hitChainLinkGate(pt(15, 0.4), fences, 1)?.gateId, "g0-15");
    assert.equal(hitChainLinkGate(pt(2, 0.4), fences, 1), null);
  });

  it("BOM: gate leaf, gate posts, hardware; fabric deducted", () => {
    const fences = [
      { id: "a", points: [pt(0, 0), pt(30, 0)], heightFt: 8, gates: [gate(0, 15, 6)] },
      { id: "b", points: [pt(0, 5), pt(40, 5)], heightFt: 8, gates: [gate(0, 20, 10)] },
    ];
    const totals = fenceBomTotals(fences);
    assert.equal(totals[0].fabricLf, 24 + 30);
    assert.equal(totals[0].gatePosts, 4);
    assert.equal(totals[0].gateCount, 2);
    assert.deepEqual(gateBomTotals(fences), [
      { widthFt: 6, heightFt: 8, count: 1 },
      { widthFt: 10, heightFt: 8, count: 1 },
    ]);
    const { lines } = computeBom([], [], [], fences);
    const byKey = new Map<string, number>();
    for (const line of lines) byKey.set(line.partKey, (byKey.get(line.partKey) ?? 0) + line.qty);
    assert.equal(byKey.get("clGate"), 2);
    assert.equal(byKey.get("clGatePost"), 4);
    assert.equal(byKey.get("clGateHardware"), 2);
    assert.equal(byKey.get("clFabric"), 54);
    const double = lines.find((l) => l.partKey === "clGate" && /double/.test(l.description));
    assert.ok(double);
  });

  it("deleting a fence segment drops its gate and re-indexes later gates", () => {
    const facility = {
      widthFt: 100,
      lengthFt: 100,
      aisleWidthFt: 12,
      chainLinkFences: [
        {
          id: "f1",
          points: [pt(0, 0), pt(20, 0), pt(40, 0), pt(60, 0)],
          heightFt: 8,
          gates: [gate(0, 10), gate(2, 10, 4)],
        },
      ],
    };
    const next = deleteWallSegments(facility, [{ type: "fence", fenceId: "f1", segment: 1 }]);
    const fences = next.chainLinkFences ?? [];
    assert.equal(fences.length, 2);
    assert.equal(fences[0].gates?.length, 1);
    assert.equal(fences[0].gates?.[0].segment, 0);
    assert.equal(fences[1].gates?.length, 1);
    assert.equal(fences[1].gates?.[0].segment, 0); // was segment 2, now first in its chain
    // Deleting the gate itself leaves the fence intact.
    const noGate = deleteWallSegments(facility, [
      { type: "gate", fenceId: "f1", gateId: "g0-10" },
    ]);
    assert.equal(noGate.chainLinkFences?.[0].gates?.length, 1);
    assert.equal(noGate.chainLinkFences?.[0].points.length, 4);
  });
});

describe("chain-link fabric spans (3D)", () => {
  it("no gate: one span per segment, full length", () => {
    const spans = fenceFabricSpans({
      id: "f1",
      points: [pt(0, 0), pt(30, 0), pt(30, 20)],
      heightFt: 8,
    });
    assert.equal(spans.length, 2);
    assert.equal(spans[0].lengthFt, 30);
    assert.equal(spans[1].lengthFt, 20);
  });

  it("gate cuts its opening out of the fabric", () => {
    const spans = fenceFabricSpans({
      id: "f1",
      points: [pt(0, 0), pt(40, 0)],
      heightFt: 8,
      gates: [{ id: "g1", segment: 0, offsetFt: 20, widthFt: 6 }],
    });
    assert.equal(spans.length, 2);
    assert.equal(spans[0].lengthFt, 17);
    assert.equal(spans[1].lengthFt, 17);
    assert.equal(spans[0].b.xFt, 17);
    assert.equal(spans[1].a.xFt, 23);
  });

  it("gate at the run end leaves a single span", () => {
    const spans = fenceFabricSpans({
      id: "f1",
      points: [pt(0, 0), pt(40, 0)],
      heightFt: 8,
      gates: [{ id: "g1", segment: 0, offsetFt: 2, widthFt: 4 }],
    });
    assert.equal(spans.length, 1);
    assert.equal(spans[0].lengthFt, 36);
    assert.equal(spans[0].a.xFt, 4);
  });
});
