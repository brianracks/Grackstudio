import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { extractMeasurements, scaleFromNearbyDimensions } from "./measure.ts";
import { mergeOcrWords, ocrScaleFactor, otsuThreshold } from "./ocr.ts";
import type { SrcPath, SrcText } from "./types.ts";
import { parseDimensionInches } from "./units.ts";

describe("parseDimensionInches drawing formats", () => {
  const cases: Array<[string, number]> = [
    ["14.1'", 169.2],
    ["14.1' End Gap", 169.2],
    ["15.9 ft", 190.8],
    ["20'-0\"", 240],
    ["20' 0\"", 240],
    ["20 ft 6 in", 246],
    ["96\"", 96],
    ["96 in", 96],
    ["8 ft", 96],
    ["10'-6 1/2\"", 126.5],
    ["14.1′", 169.2],
    ["20`-0''", 240],
    ["14,1'", 169.2],
    ['20-0"', 240],
  ];
  for (const [text, inches] of cases) {
    it(`parses ${text}`, () => {
      const parsed = parseDimensionInches(text);
      assert.ok(parsed != null && Math.abs(parsed - inches) < 0.01, `${text} -> ${parsed}`);
    });
  }
  it("ignores bare numbers and labels", () => {
    assert.equal(parseDimensionInches("42"), null);
    assert.equal(parseDimensionInches("End Gap"), null);
  });
});

describe("otsuThreshold", () => {
  it("separates dark text from white paper", () => {
    const histogram = new Array<number>(256).fill(0);
    histogram[20] = 500;
    histogram[240] = 9500;
    const threshold = otsuThreshold(histogram);
    assert.ok(threshold >= 20 && threshold < 240);
  });
  it("handles empty histogram", () => {
    assert.equal(otsuThreshold(new Array<number>(256).fill(0)), 128);
  });
});

describe("mergeOcrWords", () => {
  it("dedupes across passes keeping best confidence", () => {
    const merged = mergeOcrWords([
      [{ text: "14.1'", x: 100, y: 50, confidence: 60 }],
      [
        { text: "14.1'", x: 104, y: 52, confidence: 88 },
        { text: "Gap", x: 160, y: 50, confidence: 70 },
      ],
    ]);
    assert.equal(merged.length, 2);
    assert.equal(merged[0].confidence, 88);
  });
});

describe("ocrScaleFactor", () => {
  it("upscales small images toward 2400px wide", () => {
    assert.ok(Math.abs(ocrScaleFactor(1200, 800) - 2) < 0.01);
  });
  it("caps very large images", () => {
    assert.ok(ocrScaleFactor(6000, 4000) <= 0.54);
  });
});

describe("extractMeasurements", () => {
  it("attaches nearby End Gap label words", () => {
    const texts: SrcText[] = [
      { x: 100, y: 100, text: "14.1'", layer: "OCR" },
      { x: 150, y: 102, text: "End", layer: "OCR" },
      { x: 185, y: 101, text: "Gap", layer: "OCR" },
      { x: 400, y: 300, text: "20'-0\"", layer: "OCR" },
    ];
    const measurements = extractMeasurements(texts);
    assert.equal(measurements.length, 2);
    assert.ok(Math.abs(measurements[0].feet - 14.1) < 0.01);
    assert.equal(measurements[0].label, "End Gap");
    assert.equal(measurements[1].feet, 20);
  });
});

describe("scaleFromNearbyDimensions outlier rejection", () => {
  it("ignores a misread ratio far from the median", () => {
    // Three 100-unit lines labeled 10 ft (0.1 ft/unit) and one misread 90 ft.
    const paths: SrcPath[] = [0, 200, 400, 600].map((y) => ({
      points: [
        { x: 0, y },
        { x: 100, y },
      ],
      closed: false,
      layer: "test",
    }));
    const texts: SrcText[] = [
      { x: 50, y: 4, text: "10'", layer: "OCR" },
      { x: 50, y: 204, text: "10'", layer: "OCR" },
      { x: 50, y: 404, text: "10'", layer: "OCR" },
      { x: 50, y: 604, text: "90'", layer: "OCR" },
    ];
    const scale = scaleFromNearbyDimensions(paths, texts);
    assert.ok(scale != null && Math.abs(scale - 0.1) < 0.001, `scale ${scale}`);
  });
});
