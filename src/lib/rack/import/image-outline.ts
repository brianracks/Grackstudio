import type { SrcPoint } from "./types.ts";

/**
 * Largest rectangle suggested by the strongest horizontal and vertical edges.
 * Returns four corners in pixel space, or null when the picture has no clear outline.
 */
/** Put transparent pixels on white so black ink is not treated as the whole page. */
export function compositeOnWhite(rgba: Uint8ClampedArray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    const alpha = rgba[i + 3] / 255;
    out[i] = Math.round(rgba[i] * alpha + 255 * (1 - alpha));
    out[i + 1] = Math.round(rgba[i + 1] * alpha + 255 * (1 - alpha));
    out[i + 2] = Math.round(rgba[i + 2] * alpha + 255 * (1 - alpha));
    out[i + 3] = 255;
  }
  return out;
}

export function suggestOutline(
  width: number,
  height: number,
  rgba: Uint8ClampedArray,
): SrcPoint[] | null {
  if (width < 8 || height < 8 || rgba.length < width * height * 4) return null;
  const flat = compositeOnWhite(rgba);
  const gray = new Float32Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const offset = i * 4;
    gray[i] = flat[offset] * 0.3 + flat[offset + 1] * 0.59 + flat[offset + 2] * 0.11;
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
export interface GuideSegment {
  a: SrcPoint;
  b: SrcPoint;
}

/** Project a tap onto the nearest wall segment when it is close enough. */
export function snapToGuides(point: SrcPoint, guides: GuideSegment[], tolerance: number): SrcPoint {
  let best: SrcPoint | null = null;
  let bestDist = tolerance;
  for (const guide of guides) {
    const dx = guide.b.x - guide.a.x;
    const dy = guide.b.y - guide.a.y;
    const len2 = dx * dx + dy * dy;
    if (len2 < 1) continue;
    const t = Math.max(0, Math.min(1, ((point.x - guide.a.x) * dx + (point.y - guide.a.y) * dy) / len2));
    const x = guide.a.x + t * dx;
    const y = guide.a.y + t * dy;
    const dist = Math.hypot(point.x - x, point.y - y);
    if (dist <= bestDist) {
      bestDist = dist;
      best = { x, y };
    }
  }
  return best ?? point;
}

export function segmentsOfPaths(paths: Array<{ points: SrcPoint[]; closed?: boolean }>): GuideSegment[] {
  const segments: GuideSegment[] = [];
  for (const path of paths) {
    const count = path.closed ? path.points.length : path.points.length - 1;
    for (let i = 0; i < count; i++) {
      segments.push({ a: path.points[i], b: path.points[(i + 1) % path.points.length] });
    }
  }
  return segments;
}

export function detectPlanLines(
  width: number,
  height: number,
  rgba: Uint8ClampedArray,
): SrcPoint[][] {
  if (width < 8 || height < 8 || rgba.length < width * height * 4) return [];
  const flat = compositeOnWhite(rgba);
  const gray = new Float32Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const offset = i * 4;
    gray[i] = flat[offset] * 0.3 + flat[offset + 1] * 0.59 + flat[offset + 2] * 0.11;
  }
  const dark = inkMask(gray, width, height);
  const minSide = Math.min(width, height);
  const minRun = Math.max(10, Math.round(minSide * 0.05));
  const thickness = Math.max(4, Math.round(minSide * 0.02));
  const horizontal = joinGaps(clusterRuns(scanRuns(dark, width, height, true), thickness), Math.round(width * 0.03));
  const vertical = joinGaps(clusterRuns(scanRuns(dark, width, height, false), thickness), Math.round(height * 0.03));
  const longH = snapRunEnds(
    horizontal.filter((run) => run.end - run.start >= minRun),
    vertical,
    thickness,
  );
  const longV = snapRunEnds(
    vertical.filter((run) => run.end - run.start >= minRun),
    horizontal,
    thickness,
  );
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
    if (onHorizontalBorder(run, paths[0], thickness)) continue;
    paths.push([
      { x: run.start, y: run.fixed },
      { x: run.end, y: run.fixed },
    ]);
  }
  for (const run of longV) {
    if (onVerticalBorder(run, paths[0], thickness)) continue;
    paths.push([
      { x: run.fixed, y: run.start },
      { x: run.fixed, y: run.end },
    ]);
  }
  return paths;
}

function inkMask(gray: Float32Array, width: number, height: number): Uint8Array {
  const stride = width + 1;
  const integral = new Float64Array(stride * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += gray[y * width + x];
      integral[(y + 1) * stride + x + 1] = integral[y * stride + x + 1] + row;
    }
  }
  const radius = 8;
  const dark = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(height - 1, y + radius);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width - 1, x + radius);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum =
        integral[(y1 + 1) * stride + (x1 + 1)] -
        integral[y0 * stride + (x1 + 1)] -
        integral[(y1 + 1) * stride + x0] +
        integral[y0 * stride + x0];
      const mean = sum / area;
      const value = gray[y * width + x];
      if (value < 78 || value < mean - 30) dark[y * width + x] = 1;
    }
  }
  return dark;
}

function onHorizontalBorder(run: InkRun, outline: SrcPoint[] | undefined, tolerance: number): boolean {
  if (!outline) return false;
  return Math.abs(run.fixed - outline[0].y) <= tolerance || Math.abs(run.fixed - outline[2].y) <= tolerance;
}

function onVerticalBorder(run: InkRun, outline: SrcPoint[] | undefined, tolerance: number): boolean {
  if (!outline) return false;
  return Math.abs(run.fixed - outline[0].x) <= tolerance || Math.abs(run.fixed - outline[1].x) <= tolerance;
}

function snapRunEnds(runs: InkRun[], crossing: InkRun[], tolerance: number): InkRun[] {
  return runs.map((run) => {
    let start = run.start;
    let end = run.end;
    for (const other of crossing) {
      if (Math.abs(other.fixed - start) <= tolerance) start = other.fixed;
      if (Math.abs(other.fixed - end) <= tolerance) end = other.fixed;
    }
    return { ...run, start, end };
  });
}

function joinGaps(runs: InkRun[], maxGap: number): InkRun[] {
  const sorted = [...runs].sort((a, b) => a.fixed - b.fixed || a.start - b.start);
  const joined: InkRun[] = [];
  for (const run of sorted) {
    const prev = joined[joined.length - 1];
    if (
      prev &&
      Math.abs(prev.fixed - run.fixed) <= 2 &&
      run.start <= prev.end + maxGap &&
      run.end >= prev.start
    ) {
      prev.end = Math.max(prev.end, run.end);
      prev.start = Math.min(prev.start, run.start);
      prev.fixed = Math.round((prev.fixed + run.fixed) / 2);
    } else {
      joined.push({ ...run });
    }
  }
  return joined;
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
  return clusters
    .map((group) => {
      const start = Math.min(...group.map((run) => run.start));
      const end = Math.max(...group.map((run) => run.end));
      const spread = Math.max(...group.map((run) => run.fixed)) - Math.min(...group.map((run) => run.fixed));
      return {
        fixed: Math.round(group.reduce((sum, run) => sum + run.fixed, 0) / group.length),
        start,
        end,
        spread,
      };
    })
    .filter((run) => run.spread <= Math.max(gap, (run.end - run.start) * 0.35))
    .map(({ fixed, start, end }) => ({ fixed, start, end }));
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
