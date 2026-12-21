import type { RasterPixels } from "./plan-rows.ts";

/**
 * Find the building footprint on a layout drawing's raster.
 *
 * Walls are the only low-chroma dark lines that enclose the racks: the
 * colored rack ladders, dimension text and title block are ignored by the
 * wall mask. The mask is dilated a few pixels so door and exit gaps close,
 * then the interior is flood-filled from the racks. Its bounding box plus
 * any clear step in the wall edge (an L-shaped building) becomes the
 * footprint in raster pixels — the caller turns that into feet once a
 * scale is known.
 */

export interface PlanFootprintPoint {
  x: number;
  y: number;
}

export interface PlanFootprint {
  left: number;
  top: number;
  right: number;
  bottom: number;
  /** Rectilinear exterior outline in raster pixels (clockwise), or null for a plain rectangle. */
  outline: PlanFootprintPoint[] | null;
}

function dilateWithIntegral(
  wall: Uint8Array,
  width: number,
  height: number,
  radius: number,
): Uint8Array {
  const sum = new Int32Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    const base = (y + 1) * (width + 1);
    const prev = y * (width + 1);
    for (let x = 0; x < width; x++) {
      row += wall[y * width + x];
      sum[base + x + 1] = sum[prev + x + 1] + row;
    }
  }
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(height, y + radius + 1);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width, x + radius + 1);
      const total =
        sum[y1 * (width + 1) + x1] -
        sum[y0 * (width + 1) + x1] -
        sum[y1 * (width + 1) + x0] +
        sum[y0 * (width + 1) + x0];
      if (total > 0) out[y * width + x] = 1;
    }
  }
  return out;
}

function findSeed(
  blocked: Uint8Array,
  width: number,
  height: number,
  anchor: { x: number; y: number } | null | undefined,
): number | null {
  const sx = Math.max(1, Math.min(width - 2, Math.round(anchor?.x ?? width / 4)));
  const sy = Math.max(1, Math.min(height - 2, Math.round(anchor?.y ?? height / 2)));
  for (let radius = 0; radius < Math.max(width, height) * 0.12; radius += 4) {
    for (let dy = -radius; dy <= radius; dy += 4) {
      for (let dx = -radius; dx <= radius; dx += 4) {
        if (Math.abs(dx) !== radius && Math.abs(dy) !== radius) continue;
        const x = sx + dx;
        const y = sy + dy;
        if (x < 1 || y < 1 || x >= width - 1 || y >= height - 1) continue;
        if (!blocked[y * width + x]) return y * width + x;
      }
    }
  }
  return null;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

interface FloodRegion {
  count: number;
  minX: number; maxX: number; minY: number; maxY: number;
  touchesBorder: boolean;
  rowMin: Int32Array;
  rowMax: Int32Array;
}

function floodRegion(
  blocked: Uint8Array, width: number, height: number, start: number,
  visited: Uint8Array,
): FloodRegion {
  const queue = new Int32Array(width * height);
  let head = 0;
  let tail = 0;
  queue[tail++] = start;
  visited[start] = 1;
  let minX = width, maxX = -1, minY = height, maxY = -1;
  let touchesBorder = false;
  const rowMin = new Int32Array(height).fill(width);
  const rowMax = new Int32Array(height).fill(-1);
  while (head < tail) {
    const px = queue[head++];
    const y = (px / width) | 0;
    const x = px - y * width;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (x < rowMin[y]) rowMin[y] = x;
    if (x > rowMax[y]) rowMax[y] = x;
    if (x === 0 || y === 0 || x === width - 1 || y === height - 1) touchesBorder = true;
    if (x > 0) { const n = px - 1; if (!blocked[n] && !visited[n]) { visited[n] = 1; queue[tail++] = n; } }
    if (x < width - 1) { const n = px + 1; if (!blocked[n] && !visited[n]) { visited[n] = 1; queue[tail++] = n; } }
    if (y > 0) { const n = px - width; if (!blocked[n] && !visited[n]) { visited[n] = 1; queue[tail++] = n; } }
    if (y < height - 1) { const n = px + width; if (!blocked[n] && !visited[n]) { visited[n] = 1; queue[tail++] = n; } }
  }
  return { count: tail, minX, maxX, minY, maxY, touchesBorder, rowMin, rowMax };
}

export function detectPlanFootprint(
  pixels: RasterPixels,
  seed?: { x: number; y: number } | Array<{ x: number; y: number }> | null,
): PlanFootprint | null {
  // Multiple seeds: a demising partition can split the building into
  // compartments (one per rack block). Flood each seeded compartment
  // and union them, or the footprint captures only one block and the
  // other block's rows land at negative floor-plan coordinates.
  const seeds = seed == null ? [null] : Array.isArray(seed) ? seed : [seed];
  const { data, width, height } = pixels;
  if (width < 80 || height < 80) return null;
  const total = width * height;
  const wall = new Uint8Array(total);
  for (let i = 0, p = 0; p < total; i += 4, p++) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const lum = (r + g + b) / 3;
    if (max - min <= 45 && lum < 205) wall[p] = 1;
  }
  const baseRadius = Math.max(3, Math.round(Math.min(width, height) * 0.0025));
  for (let attempt = 0; attempt < 3; attempt++) {
    const radius = baseRadius * (attempt + 1);
    const blocked = dilateWithIntegral(wall, width, height, radius);
    const visited = new Uint8Array(total);
    let minX = width;
    let maxX = -1;
    let minY = height;
    let maxY = -1;
    let tail = 0;
    const rowMin = new Int32Array(height).fill(width);
    const rowMax = new Int32Array(height).fill(-1);
    for (const seedPoint of seeds) {
      const start = findSeed(blocked, width, height, seedPoint);
      if (start == null || visited[start]) continue;
      const region = floodRegion(blocked, width, height, start, visited);
      // A compartment that leaks to the image border (or swallows the
      // sheet) is not the building interior; skip it, keep the rest.
      if (region.touchesBorder || region.count > total * 0.7) continue;
      if (region.count < total * 0.005) continue;
      tail += region.count;
      minX = Math.min(minX, region.minX);
      maxX = Math.max(maxX, region.maxX);
      minY = Math.min(minY, region.minY);
      maxY = Math.max(maxY, region.maxY);
      for (let y = region.minY; y <= region.maxY; y++) {
        if (region.rowMax[y] < 0) continue;
        if (region.rowMin[y] < rowMin[y]) rowMin[y] = region.rowMin[y];
        if (region.rowMax[y] > rowMax[y]) rowMax[y] = region.rowMax[y];
      }
    }
    if (tail === 0 || maxX < 0) continue;
    const pad = radius + 1;
    const left = Math.max(0, minX - pad);
    const right = Math.min(width - 1, maxX + pad);
    const top = Math.max(0, minY - pad);
    const bottom = Math.min(height - 1, maxY + pad);
    if (right - left < width * 0.08 || bottom - top < height * 0.08) continue;

    // Snap the flood-fill box to the actual exterior wall lines. A
    // diagonal clearance path can cut the flood region short of a wall,
    // leaving the box a few pixels inside the drawn wall. The nearest
    // long straight wall line just outside the box is the wall; the
    // dimension line sits much further out.
    const heightPx = bottom - top + 1;
    const widthPx = right - left + 1;
    const verticalCoverage = (x: number): number => {
      let best = 0;
      let run = 0;
      for (let y = top; y <= bottom; y++) {
        if (wall[y * width + x]) {
          run++;
          if (run > best) best = run;
        } else {
          run = 0;
        }
      }
      return best;
    };
    const horizontalCoverage = (y: number): number => {
      let best = 0;
      let run = 0;
      for (let x = left; x <= right; x++) {
        if (wall[y * width + x]) {
          run++;
          if (run > best) best = run;
        } else {
          run = 0;
        }
      }
      return best;
    };
    const snapOut = (
      from: number,
      direction: 1 | -1,
      limit: number,
      test: (coordinate: number) => boolean,
    ): number => {
      for (let d = 0; d <= limit; d++) {
        const coordinate = from + direction * d;
        if (test(coordinate)) return coordinate;
      }
      return from;
    };
    const maxSnapX = Math.round(width * 0.03);
    const maxSnapY = Math.round(height * 0.03);
    const snappedRight = snapOut(right, 1, maxSnapX, (x) => verticalCoverage(x) > heightPx * 0.45);
    const snappedLeft = snapOut(left, -1, maxSnapX, (x) => verticalCoverage(x) > heightPx * 0.45);
    const snappedBottom = snapOut(bottom, 1, maxSnapY, (y) => horizontalCoverage(y) > widthPx * 0.45);
    const snappedTop = snapOut(top, -1, maxSnapY, (y) => horizontalCoverage(y) > widthPx * 0.45);
    // Only accept a snapped edge when it meets a real wall line rather
    // than the edge of the drawing itself; otherwise keep the box.
    const finalLeft = snappedLeft !== left ? snappedLeft : left;
    const finalRight = snappedRight !== right ? snappedRight : right;
    const finalBottom = snappedBottom !== bottom ? snappedBottom : bottom;
    const finalTop = snappedTop !== top ? snappedTop : top;

    // Row extents, smoothed over a small window so text and small
    // openings do not look like a step in the wall.
    const rowLeft = new Int32Array(height).fill(-1);
    const rowRight = new Int32Array(height).fill(-1);
    for (let y = finalTop; y <= finalBottom; y++) {
      if (rowMax[y] < 0) continue;
      rowLeft[y] = Math.max(0, rowMin[y] - pad);
      rowRight[y] = Math.min(width - 1, rowMax[y] + pad);
    }
    const smoothLeft = new Int32Array(height).fill(-1);
    const smoothRight = new Int32Array(height).fill(-1);
    const window = Math.max(2, Math.round((finalBottom - finalTop) * 0.006));
    for (let y = finalTop; y <= finalBottom; y++) {
      const ls: number[] = [];
      const rs: number[] = [];
      for (let k = Math.max(finalTop, y - window); k <= Math.min(finalBottom, y + window); k++) {
        if (rowLeft[k] >= 0) {
          ls.push(rowLeft[k]);
          rs.push(rowRight[k]);
        }
      }
      if (ls.length > 0) {
        smoothLeft[y] = median(ls);
        smoothRight[y] = median(rs);
      }
    }

    // Clean stepped footprint: compare the left/right wall edge in the
    // top fifth against the bottom half. A single clear step is an
    // L-shaped building (most common: a notch cut out of a top corner);
    // anything fuzzier stays a plain rectangle.
    const bandValues = (from: number, to: number) => {
      const l: number[] = [];
      const r: number[] = [];
      for (let y = from; y <= to; y++) {
        if (smoothLeft[y] >= 0) {
          l.push(smoothLeft[y]);
          r.push(smoothRight[y]);
        }
      }
      return { left: l.length ? median(l) : finalLeft, right: r.length ? median(r) : finalRight };
    };
    const heightTotal = finalBottom - finalTop;
    const topBand = bandValues(finalTop, finalTop + Math.round(heightTotal * 0.2));
    const bottomBand = bandValues(finalTop + Math.round(heightTotal * 0.45), finalBottom);
    const widthTotal = finalRight - finalLeft;
    let outline: PlanFootprintPoint[] | null = null;
    const leftStep = Math.abs(topBand.left - bottomBand.left) > widthTotal * 0.15;
    const rightStep = Math.abs(topBand.right - bottomBand.right) > widthTotal * 0.15;
    if (leftStep !== rightStep) {
      // Find where the stepped edge changes from the top value to the bottom value.
      let stepY = finalTop + Math.round(heightTotal * 0.2);
      const values = leftStep ? smoothLeft : smoothRight;
      const from = leftStep ? topBand.left : topBand.right;
      const to = leftStep ? bottomBand.left : bottomBand.right;
      const threshold = (from + to) / 2;
      for (let y = finalTop; y <= finalBottom; y++) {
        if (values[y] < 0) continue;
        const crossed = from > to ? values[y] <= threshold : values[y] >= threshold;
        if (crossed) {
          stepY = y;
          break;
        }
      }
      if (leftStep) {
        const notch = Math.round(topBand.left);
        outline = [
          { x: notch, y: finalTop },
          { x: finalRight, y: finalTop },
          { x: finalRight, y: finalBottom },
          { x: finalLeft, y: finalBottom },
          { x: finalLeft, y: stepY },
          { x: notch, y: stepY },
        ];
      } else {
        const notch = Math.round(topBand.right);
        outline = [
          { x: finalLeft, y: finalTop },
          { x: notch, y: finalTop },
          { x: notch, y: stepY },
          { x: finalRight, y: stepY },
          { x: finalRight, y: finalBottom },
          { x: finalLeft, y: finalBottom },
        ];
      }
    }
    return {
      left: finalLeft,
      top: finalTop,
      right: finalRight,
      bottom: finalBottom,
      outline,
    };
  }
  return null;
}
