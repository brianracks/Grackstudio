import type { SrcPoint } from "./types.ts";

/**
 * Largest rectangle suggested by the strongest horizontal and vertical edges.
 * Returns four corners in pixel space, or null when the picture has no clear outline.
 */
export function suggestOutline(
  width: number,
  height: number,
  rgba: Uint8ClampedArray,
): SrcPoint[] | null {
  if (width < 8 || height < 8 || rgba.length < width * height * 4) return null;
  const gray = new Float32Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const offset = i * 4;
    gray[i] = rgba[offset] * 0.3 + rgba[offset + 1] * 0.59 + rgba[offset + 2] * 0.11;
  }
  const row = new Float32Array(height);
  const col = new Float32Array(width);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const gx = Math.abs(gray[y * width + x + 1] - gray[y * width + x - 1]);
      const gy = Math.abs(gray[(y + 1) * width + x] - gray[(y - 1) * width + x]);
      row[y] += gy;
      col[x] += gx;
    }
  }
  const yPeaks = topPeaks(row, Math.max(2, Math.round(height * 0.04)));
  const xPeaks = topPeaks(col, Math.max(2, Math.round(width * 0.04)));
  if (yPeaks.length < 2 || xPeaks.length < 2) return null;
  const y1 = Math.min(yPeaks[0], yPeaks[1]);
  const y2 = Math.max(yPeaks[0], yPeaks[1]);
  const x1 = Math.min(xPeaks[0], xPeaks[1]);
  const x2 = Math.max(xPeaks[0], xPeaks[1]);
  if (x2 - x1 < width * 0.08 || y2 - y1 < height * 0.08) return null;
  const rowPeak = Math.max(row[yPeaks[0]], row[yPeaks[1]]);
  const colPeak = Math.max(col[xPeaks[0]], col[xPeaks[1]]);
  if (rowPeak < width * 8 || colPeak < height * 8) return null;
  return [
    { x: x1, y: y1 },
    { x: x2, y: y1 },
    { x: x2, y: y2 },
    { x: x1, y: y2 },
  ];
}

function topPeaks(score: Float32Array, gap: number): number[] {
  const used = Float32Array.from(score);
  const peaks: number[] = [];
  for (let n = 0; n < 2; n++) {
    let best = -1;
    let bestValue = 0;
    for (let i = 1; i < used.length - 1; i++) {
      if (used[i] > bestValue) {
        bestValue = used[i];
        best = i;
      }
    }
    if (best < 0) break;
    peaks.push(best);
    const from = Math.max(0, best - gap);
    const to = Math.min(used.length - 1, best + gap);
    for (let i = from; i <= to; i++) used[i] = 0;
  }
  return peaks;
}
