import type { SrcText } from "./types.ts";

/**
 * Read words from a photo in the browser. Measurement text is only as good as
 * the picture: faint or handwritten dimensions are often missed.
 */
export async function recognizePlanText(
  dataUrl: string,
): Promise<{ texts: SrcText[]; warning: string | null }> {
  if (typeof window === "undefined") return { texts: [], warning: null };
  try {
    const tesseract = await import("tesseract.js");
    const worker = await tesseract.createWorker("eng");
    try {
      const result = await worker.recognize(dataUrl);
      const words =
        (
          result.data as {
            words?: Array<{ text?: string; bbox?: { x0: number; y0: number; x1: number; y1: number } }>;
          }
        ).words ?? [];
      const texts: SrcText[] = [];
      for (const word of words) {
        const text = word.text?.trim();
        if (!text) continue;
        const box = word.bbox;
        texts.push({
          x: ((box?.x0 ?? 0) + (box?.x1 ?? 0)) / 2,
          y: ((box?.y0 ?? 0) + (box?.y1 ?? 0)) / 2,
          text,
          layer: "OCR",
        });
      }
      if (texts.length === 0) {
        return {
          texts: [],
          warning: "No measurement text could be read from the photo. Set the scale by hand.",
        };
      }
      return { texts, warning: null };
    } finally {
      await worker.terminate();
    }
  } catch {
    return {
      texts: [],
      warning: "Measurement text could not be read from this photo. Set the scale by hand.",
    };
  }
}
