import type { SrcText } from "./types.ts";

/**
 * Read words from a photo/drawing in the browser, on-device.
 *
 * CAD layout drawings defeat a single default OCR pass: dimension labels
 * ("14.1' End Gap", "20'-0\"") are tiny relative to the sheet, colored lines
 * sit on a grid, and text is scattered rather than in paragraphs. So this
 * runs several passes and merges the words:
 *   1. upscaled grayscale + contrast stretch, sparse-text mode (drawings)
 *   2. upscaled Otsu-binarized, sparse-text mode (grid/color noise removed)
 *   3. original image, automatic segmentation (spec-sheet paragraphs)
 * Extra passes only run while results are thin. Word coordinates are mapped
 * back to original image pixels so callers can match dimension text to
 * traced lines.
 */

export interface OcrWord {
  text: string;
  x: number;
  y: number;
  confidence: number;
}

/** Otsu threshold from a 256-bin grayscale histogram. Pure; unit-tested. */
export function otsuThreshold(histogram: ArrayLike<number>): number {
  const total = Array.from(histogram).reduce((sum, count) => sum + count, 0);
  if (total === 0) return 128;
  let sumAll = 0;
  for (let i = 0; i < 256; i++) sumAll += i * (histogram[i] ?? 0);
  let sumBackground = 0;
  let weightBackground = 0;
  let bestVariance = -1;
  let best = 128;
  for (let i = 0; i < 256; i++) {
    weightBackground += histogram[i] ?? 0;
    if (weightBackground === 0) continue;
    const weightForeground = total - weightBackground;
    if (weightForeground === 0) break;
    sumBackground += i * (histogram[i] ?? 0);
    const meanBackground = sumBackground / weightBackground;
    const meanForeground = (sumAll - sumBackground) / weightForeground;
    const variance =
      weightBackground * weightForeground * (meanBackground - meanForeground) ** 2;
    if (variance > bestVariance) {
      bestVariance = variance;
      best = i;
    }
  }
  return best;
}

/**
 * Merge word lists from multiple OCR passes. Duplicates (same text near the
 * same spot) keep the highest-confidence copy. Pure; unit-tested.
 */
export function mergeOcrWords(passes: OcrWord[][], radius = 24): OcrWord[] {
  const merged: OcrWord[] = [];
  for (const pass of passes) {
    for (const word of pass) {
      const text = word.text.trim();
      if (!text) continue;
      const duplicate = merged.findIndex(
        (existing) =>
          existing.text.toLowerCase() === text.toLowerCase() &&
          Math.hypot(existing.x - word.x, existing.y - word.y) <= radius,
      );
      if (duplicate === -1) {
        merged.push({ ...word, text });
      } else if (word.confidence > merged[duplicate].confidence) {
        merged[duplicate] = { ...word, text };
      }
    }
  }
  return merged;
}

/** Scale so OCR sees ~2400px wide (small labels), capped for phone RAM/time. */
export function ocrScaleFactor(width: number, height: number): number {
  if (!(width > 0) || !(height > 0)) return 1;
  const target = 2400 / width;
  const cap = 3200 / Math.max(width, height);
  return Math.max(0.5, Math.min(Math.max(target, 1), Math.max(cap, 0.5), 3));
}

interface PreparedImage {
  dataUrl: string;
  /** Multiply prepared-image coordinates by this to get original pixels. */
  toOriginal: number;
}

async function loadImage(dataUrl: string): Promise<HTMLImageElement | null> {
  const image = new Image();
  image.src = dataUrl;
  try {
    await image.decode();
    return image;
  } catch {
    return null;
  }
}

/** Grayscale + contrast-stretched variant, plus an Otsu-binarized variant. */
function preprocessVariants(image: HTMLImageElement): PreparedImage[] {
  const scale = ocrScaleFactor(image.width, image.height);
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return [];
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(image, 0, 0, width, height);
  const pixels = ctx.getImageData(0, 0, width, height);
  const data = pixels.data;
  const gray = new Uint8ClampedArray(width * height);
  const histogram = new Array<number>(256).fill(0);
  let low = 255;
  let high = 0;
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const value = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
    gray[p] = value;
    histogram[value]++;
    if (value < low) low = value;
    if (value > high) high = value;
  }
  const threshold = otsuThreshold(histogram);
  const range = Math.max(1, high - low);
  const variants: PreparedImage[] = [];
  for (const mode of ["contrast", "binary"] as const) {
    const out = ctx.createImageData(width, height);
    const outData = out.data;
    for (let p = 0, i = 0; p < gray.length; p++, i += 4) {
      const value =
        mode === "binary"
          ? gray[p] <= threshold
            ? 0
            : 255
          : Math.round(((gray[p] - low) / range) * 255);
      outData[i] = value;
      outData[i + 1] = value;
      outData[i + 2] = value;
      outData[i + 3] = 255;
    }
    ctx.putImageData(out, 0, 0);
    variants.push({ dataUrl: canvas.toDataURL("image/png"), toOriginal: 1 / scale });
  }
  return variants;
}

const WHITELIST =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'\".,-/()xX: ";

/**
 * Read all words from an image. Returns texts in original-image pixel
 * coordinates. `warning` is set only when no words at all could be read.
 */
export async function recognizePlanText(
  dataUrl: string,
): Promise<{ texts: SrcText[]; warning: string | null }> {
  if (typeof window === "undefined") return { texts: [], warning: null };
  try {
    const tesseract = await import("tesseract.js");
    const worker = await tesseract.createWorker("eng");
    try {
      const image = await loadImage(dataUrl);
      const variants = image ? preprocessVariants(image) : [];
      const passes: OcrWord[][] = [];

      const runPass = async (
        source: string,
        toOriginal: number,
        psm: string,
      ): Promise<void> => {
        await worker.setParameters({
          tessedit_pageseg_mode: psm as never,
          tessedit_char_whitelist: WHITELIST,
          preserve_interword_spaces: "1",
        });
        // tesseract.js v7 returns only plain text by default; words with
        // positions/confidence live in the blocks output. Reading
        // result.data.words (the old code) always yielded an empty list.
        const result = await worker.recognize(source, {}, { blocks: true, text: true });
        type OcrBox = { x0: number; y0: number; x1: number; y1: number };
        type OcrRawWord = { text?: string; confidence?: number; bbox?: OcrBox };
        const blocks =
          (
            result.data as {
              blocks?: Array<{
                paragraphs?: Array<{ lines?: Array<{ words?: OcrRawWord[] }> }>;
              }>;
            }
          ).blocks ?? [];
        const words: OcrRawWord[] = blocks.flatMap((block) =>
          (block.paragraphs ?? []).flatMap((paragraph) =>
            (paragraph.lines ?? []).flatMap((line) => line.words ?? []),
          ),
        );
        const pass: OcrWord[] = [];
        for (const word of words) {
          const text = word.text?.trim();
          if (!text) continue;
          const confidence = word.confidence ?? 0;
          // Scale notes ("1/8\"1'") are sometimes read with zero
          // confidence; keep numeric-only tokens so a drawing's own
          // scale is not thrown away.
          const numeric = /^[\d\s/."'”’=\-]+$/.test(text);
          if (confidence < 10 && !numeric) continue;
          const box = word.bbox;
          pass.push({
            text,
            x: (((box?.x0 ?? 0) + (box?.x1 ?? 0)) / 2) * toOriginal,
            y: (((box?.y0 ?? 0) + (box?.y1 ?? 0)) / 2) * toOriginal,
            confidence,
          });
        }
        passes.push(pass);
      };

      for (const variant of variants) {
        await runPass(variant.dataUrl, variant.toOriginal, tesseract.PSM.SPARSE_TEXT);
        if (mergeOcrWords(passes).length >= 12) break;
      }
      if (mergeOcrWords(passes).length < 12) {
        await runPass(dataUrl, 1, tesseract.PSM.AUTO);
      }

      const merged = mergeOcrWords(passes);
      const texts: SrcText[] = merged.map((word) => ({
        x: word.x,
        y: word.y,
        text: word.text,
        layer: "OCR",
      }));
      if (texts.length === 0) {
        return {
          texts: [],
          warning:
            "No measurement text could be read from this image. Try the original PDF/PNG at full size (not a screenshot), cropped to the drawing — or set the scale by hand from two points.",
        };
      }
      return { texts, warning: null };
    } finally {
      await worker.terminate();
    }
  } catch {
    return {
      texts: [],
      warning:
        "Measurement text could not be read from this image. Try the original PDF/PNG at full size, or set the scale by hand from two points.",
    };
  }
}
