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

interface InkRun {
  fixed: number;
  start: number;
  end: number;
}

/**
 * Long straight ink runs, as wall paths in pixel space.
 * A clear outer rectangle is one closed wall. Extra runs stay open walls.
 */
export function detectPlanLines(
  width: number,
  height: number,
  rgba: Uint8ClampedArray,
): SrcPoint[][] {
  if (width < 8 || height < 8 || rgba.length < width * height * 4) return [];
  const dark = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const offset = i * 4;
    const gray = rgba[offset] * 0.3 + rgba[offset + 1] * 0.59 + rgba[offset + 2] * 0.11;
    dark[i] = gray < 96 ? 1 : 0;
  }
  const minRun = Math.max(8, Math.round(Math.min(width, height) * 0.08));
  const horizontal = clusterRuns(scanRuns(dark, width, height, true), 2);
  const vertical = clusterRuns(scanRuns(dark, width, height, false), 2);
  const longH = horizontal.filter((run) => run.end - run.start >= minRun);
  const longV = vertical.filter((run) => run.end - run.start >= minRun);
  const paths: SrcPoint[][] = [];
  if (longH.length >= 2 && longV.length >= 2) {
    const top = Math.min(...longH.map((run) => run.fixed));
    const bottom = Math.max(...longH.map((run) => run.fixed));
    const left = Math.min(...longV.map((run) => run.fixed));
    const right = Math.max(...longV.map((run) => run.fixed));
    if (right - left >= minRun && bottom - top >= minRun) {
      paths.push([
        { x: left, y: top },
        { x: right, y: top },
        { x: right, y: bottom },
        { x: left, y: bottom },
      ]);
    }
  }
  for (const run of longH) {
    const onBorder =
      paths[0] &&
      (Math.abs(run.fixed - paths[0][0].y) <= 2 || Math.abs(run.fixed - paths[0][2].y) <= 2);
    if (onBorder) continue;
    paths.push([
      { x: run.start, y: run.fixed },
      { x: run.end, y: run.fixed },
    ]);
  }
  for (const run of longV) {
    const onBorder =
      paths[0] &&
      (Math.abs(run.fixed - paths[0][0].x) <= 2 || Math.abs(run.fixed - paths[0][1].x) <= 2);
    if (onBorder) continue;
    paths.push([
      { x: run.fixed, y: run.start },
      { x: run.fixed, y: run.end },
    ]);
  }
  return paths;
}

function scanRuns(dark: Uint8Array, width: number, height: number, horizontal: boolean): InkRun[] {
  const runs: InkRun[] = [];
  const outer = horizontal ? height : width;
  const inner = horizontal ? width : height;
  for (let fixed = 0; fixed < outer; fixed++) {
    let start = -1;
    for (let moving = 0; moving <= inner; moving++) {
      const x = horizontal ? moving : fixed;
      const y = horizontal ? fixed : moving;
      const on = moving < inner && dark[y * width + x] === 1;
      if (on && start < 0) start = moving;
      if (!on && start >= 0) {
        if (moving - start >= 4) runs.push({ fixed, start, end: moving - 1 });
        start = -1;
      }
    }
  }
  return runs;
}

function clusterRuns(runs: InkRun[], gap: number): InkRun[] {
  const sorted = [...runs].sort((a, b) => a.fixed - b.fixed || a.start - b.start);
  const clusters: InkRun[][] = [];
  for (const run of sorted) {
    const cluster = clusters.find((group) => {
      const last = group[group.length - 1];
      return Math.abs(run.fixed - last.fixed) <= gap && run.start <= last.end + gap && run.end >= last.start - gap;
    });
    if (cluster) cluster.push(run);
    else clusters.push([run]);
  }
  return clusters.map((group) => ({
    fixed: Math.round(group.reduce((sum, run) => sum + run.fixed, 0) / group.length),
    start: Math.min(...group.map((run) => run.start)),
    end: Math.max(...group.map((run) => run.end)),
  }));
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
