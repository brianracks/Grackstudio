import { simplifyPerimeter } from "./perimeter.ts";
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

/**
 * The closed outer wall of a scanned plan, in pixel space.
 * Interior lines, racks, and a border drawn around the sheet are ignored.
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
  const radius = Math.max(1, Math.round(Math.min(width, height) * 0.012));
  const closed = closeMask(dark, width, height, radius);
  const outline = buildingOutline(closed, width, height);
  return outline ? [outline] : [];
}

/** Seal small gaps in the ink, then keep the outline of the largest enclosed building. */
function buildingOutline(ink: Uint8Array, width: number, height: number): SrcPoint[] | null {
  const first = outlineOfMask(ink, width, height);
  if (!first) return null;
  if (!hugsImageEdge(first, width, height)) return simplifyPerimeter(first, 1.25);
  const peeled = peelEdgeBand(ink, width, height, Math.max(2, Math.round(Math.min(width, height) * 0.04)));
  const second = outlineOfMask(peeled, width, height);
  if (second && polygonPixelArea(second) > polygonPixelArea(first) * 0.08 && !hugsImageEdge(second, width, height)) {
    return simplifyPerimeter(second, 1.25);
  }
  return simplifyPerimeter(first, 1.25);
}

function outlineOfMask(ink: Uint8Array, width: number, height: number): SrcPoint[] | null {
  const exterior = floodExterior(ink, width, height);
  const solid = new Uint8Array(width * height);
  let enclosed = 0;
  for (let i = 0; i < solid.length; i++) {
    if (exterior[i]) continue;
    solid[i] = 1;
    if (!ink[i]) enclosed += 1;
  }
  const minRoom = Math.max(16, Math.round(width * height * 0.01));
  if (enclosed < minRoom) return null;
  // Opening drops dimension lines and other hairs stuck to the outside of the building.
  const component = largestComponent(openMask(solid, width, height, 1), width, height);
  if (!component) return null;
  return traceComponent(component, width, height);
}

function hugsImageEdge(points: SrcPoint[], width: number, height: number): boolean {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  const marginX = width * 0.05;
  const marginY = height * 0.05;
  return minX <= marginX && minY <= marginY && maxX >= width - 1 - marginX && maxY >= height - 1 - marginY;
}

function polygonPixelArea(points: SrcPoint[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const next = points[(i + 1) % points.length];
    sum += points[i].x * next.y - next.x * points[i].y;
  }
  return Math.abs(sum) / 2;
}

function peelEdgeBand(ink: Uint8Array, width: number, height: number, band: number): Uint8Array {
  const next = ink.slice();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x < band || y < band || x >= width - band || y >= height - band) next[y * width + x] = 0;
    }
  }
  return next;
}

function closeMask(ink: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  return erodeMask(dilateMask(ink, width, height, radius), width, height, radius);
}

function openMask(ink: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  return dilateMask(erodeMask(ink, width, height, radius), width, height, radius);
}

function dilateMask(ink: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const next = new Uint8Array(ink.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let on = 0;
      for (let dy = -radius; dy <= radius && !on; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) continue;
        for (let dx = -radius; dx <= radius; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= width) continue;
          if (ink[yy * width + xx]) {
            on = 1;
            break;
          }
        }
      }
      next[y * width + x] = on;
    }
  }
  return next;
}

function erodeMask(ink: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const next = new Uint8Array(ink.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let on = 1;
      for (let dy = -radius; dy <= radius && on; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) {
          on = 0;
          break;
        }
        for (let dx = -radius; dx <= radius; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= width || !ink[yy * width + xx]) {
            on = 0;
            break;
          }
        }
      }
      next[y * width + x] = on;
    }
  }
  return next;
}

function floodExterior(ink: Uint8Array, width: number, height: number): Uint8Array {
  const exterior = new Uint8Array(width * height);
  const queue: number[] = [];
  const push = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const index = y * width + x;
    if (ink[index] || exterior[index]) return;
    exterior[index] = 1;
    queue.push(index);
  };
  for (let x = 0; x < width; x++) {
    push(x, 0);
    push(x, height - 1);
  }
  for (let y = 0; y < height; y++) {
    push(0, y);
    push(width - 1, y);
  }
  for (let head = 0; head < queue.length; head++) {
    const index = queue[head];
    const x = index % width;
    const y = (index - x) / width;
    push(x + 1, y);
    push(x - 1, y);
    push(x, y + 1);
    push(x, y - 1);
  }
  return exterior;
}

function largestComponent(solid: Uint8Array, width: number, height: number): Uint8Array | null {
  const seen = new Uint8Array(solid.length);
  let best: Uint8Array | null = null;
  let bestCount = 0;
  const queue: number[] = [];
  for (let start = 0; start < solid.length; start++) {
    if (!solid[start] || seen[start]) continue;
    const component = new Uint8Array(solid.length);
    let count = 0;
    queue.length = 0;
    queue.push(start);
    seen[start] = 1;
    for (let head = 0; head < queue.length; head++) {
      const index = queue[head];
      component[index] = 1;
      count += 1;
      const x = index % width;
      const y = (index - x) / width;
      const neighbors = [index + 1, index - 1, index + width, index - width];
      for (const next of neighbors) {
        if (next < 0 || next >= solid.length || seen[next] || !solid[next]) continue;
        const nx = next % width;
        const ny = (next - nx) / width;
        if (Math.abs(nx - x) + Math.abs(ny - y) !== 1) continue;
        seen[next] = 1;
        queue.push(next);
      }
    }
    if (count > bestCount) {
      bestCount = count;
      best = component;
    }
  }
  return best;
}

const MOORE: Array<[number, number]> = [
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
];

function traceComponent(component: Uint8Array, width: number, height: number): SrcPoint[] | null {
  let start = -1;
  for (let i = 0; i < component.length; i++) {
    if (!component[i]) continue;
    const x = i % width;
    const y = (i - x) / width;
    if (x === 0 || !component[i - 1]) {
      start = i;
      break;
    }
  }
  if (start < 0) return null;
  const sx = start % width;
  const sy = (start - sx) / width;
  const points: SrcPoint[] = [];
  let x = sx;
  let y = sy;
  let dir = 0;
  const limit = width * height;
  for (let step = 0; step < limit; step++) {
    if (points.length === 0 || points[points.length - 1].x !== x || points[points.length - 1].y !== y) {
      points.push({ x, y });
    }
    let moved = false;
    for (let turn = 0; turn < 8; turn++) {
      const look = (dir + 6 + turn) % 8;
      const nx = x + MOORE[look][0];
      const ny = y + MOORE[look][1];
      if (nx < 0 || ny < 0 || nx >= width || ny >= height || !component[ny * width + nx]) continue;
      x = nx;
      y = ny;
      dir = look;
      moved = true;
      break;
    }
    if (!moved) break;
    if (x === sx && y === sy && points.length > 4) break;
  }
  return points.length >= 4 ? points : null;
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
