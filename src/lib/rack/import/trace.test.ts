import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { describe, it } from "node:test";
import { computeBom } from "../bom.ts";
import { DEMO_GROUPS } from "../defaults.ts";
import { applySpecsToGroups, parseSpecSheet } from "./documents.ts";
import { classifyFloorPlanUpload, sniffImageKind } from "./file-kind.ts";
import { compositeOnWhite, detectPlanLines, snapToGuides } from "./image-outline.ts";
import { scaleFromNearbyDimensions, lockMeasuredWalls } from "./measure.ts";
import { parseRackSpec } from "./specs.ts";
import type { InterpretedPlan } from "./types.ts";

function scene(
  width: number,
  height: number,
  draw: (
    paint: (x: number, y: number, rgba: [number, number, number, number]) => void,
    fill: (rgba: [number, number, number, number]) => void,
  ) => void,
): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4);
  rgba.fill(255);
  const paint = (x: number, y: number, color: [number, number, number, number]) => {
    const offset = (y * width + x) * 4;
    rgba.set(color, offset);
  };
  const fill = (color: [number, number, number, number]) => {
    for (let i = 0; i < rgba.length; i += 4) rgba.set(color, i);
  };
  draw(paint, fill);
  return rgba;
}

function encodePng(width: number, height: number, rgba: Uint8ClampedArray): Uint8Array {
  const raw = new Uint8Array((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  }
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const signature = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const parts = [signature, pngChunk("IHDR", ihdr), pngChunk("IDAT", deflateSync(raw)), pngChunk("IEND", new Uint8Array())];
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const png = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    png.set(part, offset);
    offset += part.length;
  }
  return png;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out[4] = type.charCodeAt(0);
  out[5] = type.charCodeAt(1);
  out[6] = type.charCodeAt(2);
  out[7] = type.charCodeAt(3);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function crc32(buf: Uint8Array): number {
  let crc = ~0;
  for (const byte of buf) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc >>> 0;
}

function solid(width: number, height: number, color: [number, number, number, number]) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < rgba.length; i += 4) rgba.set(color, i);
  return rgba;
}

function webpHeader(): Uint8Array {
  const bytes = new Uint8Array(16);
  bytes.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50], 0);
  return bytes;
}

function near(actual: number, expected: number, tolerance = 0.05) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `expected ${expected} ± ${tolerance}, got ${actual}`,
  );
}

describe("automatic wall measurements", () => {
  it("sets the scale from a dimension written next to a line", () => {
    const feetPerUnit = scaleFromNearbyDimensions(
      [{ layer: "WALL", closed: false, points: [{ x: 0, y: 0 }, { x: 100, y: 0 }] }],
      [{ x: 50, y: 2, text: "10'-0\"", layer: "DIM" }],
    );
    assert.ok(feetPerUnit);
    near(feetPerUnit ?? 0, 0.1);
  });

  it("stretches a wall edge to the dimension printed beside it", () => {
    const plan: InterpretedPlan = {
      walls: [
        {
          id: "wall-1",
          role: "interior",
          closed: false,
          points: [
            { x: 0, y: 0 },
            { x: 90, y: 0 },
          ],
          lengthsFt: [9],
        },
      ],
      racks: [],
      warnings: [],
      feetPerUnit: 0.1,
      yUp: false,
      widthFt: 9,
      lengthFt: 1,
    };
    const locked = lockMeasuredWalls(plan, [{ x: 45, y: 1, text: "10'-0\"", layer: "DIM" }]);
    near(locked.walls[0].lengthsFt[0], 10);
    near(locked.walls[0].points[1].x, 100);
  });

  it("traces only the outer rectangle, not the interior wall", () => {
    const width = 100;
    const height = 80;
    const rgba = new Uint8ClampedArray(width * height * 4);
    rgba.fill(255);
    const paint = (x: number, y: number) => {
      const offset = (y * width + x) * 4;
      rgba[offset] = 0;
      rgba[offset + 1] = 0;
      rgba[offset + 2] = 0;
      rgba[offset + 3] = 255;
    };
    for (let x = 10; x <= 70; x++) {
      paint(x, 12);
      paint(x, 51);
      paint(x, 32);
    }
    for (let y = 12; y <= 51; y++) {
      paint(10, y);
      paint(70, y);
    }
    const lines = detectPlanLines(width, height, rgba);
    assert.equal(lines.length, 1);
    assert.ok(lines[0].length >= 4);
    const ys = lines[0].map((point) => point.y);
    assert.ok(Math.min(...ys) < 20);
    assert.ok(Math.max(...ys) > 40);
    assert.ok(lines[0].every((point) => Math.abs(point.y - 32) > 4 || point.x < 16 || point.x > 64));
  });
});

describe("png floor plan files", () => {
  it("recognizes a PNG even when the phone leaves the file type blank", () => {
    const png = encodePng(8, 8, solid(8, 8, [255, 255, 255, 255]));
    assert.equal(sniffImageKind(png), "png");
    assert.equal(classifyFloorPlanUpload("image", "", png), "image");
    assert.equal(classifyFloorPlanUpload("plan.PNG", "application/octet-stream", png), "image");
    assert.equal(sniffImageKind(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0])), "jpeg");
    const heic = new Uint8Array(16);
    heic.set([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63], 0);
    assert.equal(sniffImageKind(heic), "heic");
    assert.equal(classifyFloorPlanUpload("IMG_2042.HEIC", "", heic), "image");
    assert.equal(classifyFloorPlanUpload("scan.webp", "", webpHeader()), "image");
  });

  it("traces black, thick, gray, soft, and transparent walls", () => {
    const clean = scene(120, 90, (paint) => {
      for (let x = 15; x <= 100; x++) {
        paint(x, 18, [0, 0, 0, 255]);
        paint(x, 70, [0, 0, 0, 255]);
      }
      for (let y = 18; y <= 70; y++) {
        paint(15, y, [0, 0, 0, 255]);
        paint(100, y, [0, 0, 0, 255]);
      }
    });
    assert.ok(detectPlanLines(120, 90, clean).some((path) => path.length >= 4));

    const thick = scene(120, 90, (paint) => {
      for (let y = 20; y <= 32; y++) {
        for (let x = 10; x <= 100; x++) paint(x, y, [0, 0, 0, 255]);
      }
    });
    assert.equal(detectPlanLines(120, 90, thick).length, 0);

    const gray = scene(120, 90, (paint, fill) => {
      fill([188, 188, 188, 255]);
      for (let x = 12; x <= 100; x++) {
        paint(x, 16, [70, 70, 70, 255]);
        paint(x, 72, [70, 70, 70, 255]);
      }
      for (let y = 16; y <= 72; y++) {
        paint(12, y, [70, 70, 70, 255]);
        paint(100, y, [70, 70, 70, 255]);
      }
    });
    assert.ok(detectPlanLines(120, 90, gray).some((path) => path.length >= 4));

    const soft = scene(120, 90, (paint) => {
      for (let x = 15; x <= 100; x++) {
        paint(x, 17, [180, 180, 180, 255]);
        paint(x, 18, [0, 0, 0, 255]);
        paint(x, 19, [180, 180, 180, 255]);
        paint(x, 70, [0, 0, 0, 255]);
      }
      for (let y = 18; y <= 70; y++) {
        paint(15, y, [0, 0, 0, 255]);
        paint(100, y, [0, 0, 0, 255]);
      }
    });
    assert.ok(detectPlanLines(120, 90, soft).length > 0);

    const transparent = scene(80, 60, (paint) => {
      for (let i = 0; i < 80 * 60; i++) {
        const x = i % 80;
        const y = Math.floor(i / 80);
        paint(x, y, [0, 0, 0, 0]);
      }
      for (let x = 8; x <= 70; x++) {
        paint(x, 10, [0, 0, 0, 255]);
        paint(x, 48, [0, 0, 0, 255]);
      }
      for (let y = 10; y <= 48; y++) {
        paint(8, y, [0, 0, 0, 255]);
        paint(70, y, [0, 0, 0, 255]);
      }
    });
    const flat = compositeOnWhite(transparent);
    assert.equal(flat[3], 255);
    assert.ok(flat[0] > 200);
    assert.ok(detectPlanLines(80, 60, transparent).some((path) => path.length >= 4));

    const snapped = snapToGuides({ x: 12, y: 4 }, [{ a: { x: 0, y: 0 }, b: { x: 40, y: 0 } }], 6);
    near(snapped.y, 0, 0.01);
    near(snapped.x, 12, 0.01);
  });
});

describe("spec sheets", () => {
  it("reads capacities and a spreadsheet row", () => {
    const note = parseRackSpec('96" beam, 5000 lb beam, 42"x192" frame, 15000 lb upright');
    assert.equal(note.beamLengthIn, 96);
    assert.equal(note.beamCapacityLb, 5000);
    assert.equal(note.frameDepthIn, 42);
    assert.equal(note.frameHeightIn, 192);
    assert.equal(note.uprightCapacityLb, 15000);
    const sheet = parseSpecSheet("beam,capacity,elevations\n96,5000,\"60, 120, 180\"");
    assert.equal(sheet.beamLengthIn, 96);
    assert.equal(sheet.beamCapacityLb, 5000);
    assert.deepEqual(sheet.elevationsIn, [60, 120, 180]);
  });

  it("updates the matching rack and the bill of materials", () => {
    const groups = applySpecsToGroups(DEMO_GROUPS, {
      beamLengthIn: 96,
      beamCapacityLb: 6500,
      frameHeightIn: 192,
      uprightCapacityLb: 18000,
      elevationsIn: [48, 96, 144],
    });
    assert.equal(groups[0].beamCapacity, 6500);
    assert.equal(groups[0].uprightCapacityLb, 18000);
    assert.equal(groups[0].uprightHeight, 192);
    assert.deepEqual(
      groups[0].beamLevels.map((level) => level.height),
      [48, 96, 144],
    );
    const bom = computeBom(groups);
    const beam = bom.lines.find((line) => line.type === "Step Beam");
    const upright = bom.lines.find((line) => line.type === "Upright Frame");
    assert.ok(beam?.description.replace(/,/g, "").includes("6500"));
    assert.ok(upright?.description.replace(/,/g, "").includes("18000"));
  });
});
