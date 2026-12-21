/**
 * Count rack rows and bays from a layout drawing's raster, on-device.
 *
 * CAD rack plans draw each row face as a colored "ladder": two long side
 * lines (frame depth apart) crossed by rung lines at every frame, with a
 * type letter (A, B, ...) printed inside each bay cell. This detector
 * reads that geometry directly from pixels, so it works the same for a
 * rasterized PDF page and an uploaded image, and does not depend on OCR:
 *
 *   1. Saturated-color mask; long straight line segments from the column
 *      projection (side lines repeat at one modal spacing = cell width).
 *   2. Candidate faces = adjacent line pairs one cell-width apart, scored
 *      by their rung lines (modal rung spacing = bay pitch).
 *   3. Bays per face from the rung chain, trimmed where hand-drawn
 *      annotation strokes extend a face past the last lettered cell.
 *   4. Type letter per face from the dark glyph inside each cell,
 *      clustered by bitmap shape; OCR/PDF single-letter words, when
 *      supplied, name the clusters, otherwise an A/B shape check does.
 *   5. Adjacent faces a flue-gap apart pair into double rows; faces an
 *      aisle apart stay single.
 *
 * Rows may run vertically or horizontally; both orientations are tried
 * and the better-scoring one wins. Everything is a proposal for the
 * review screen — counts are editable there and never auto-applied.
 * Black-and-white sheets and perspective photos will not match the
 * colored-ladder pattern; detection then returns null and the review
 * screen falls back to manual row entry.
 */

export interface PlanRowEntry {
  /** True for a back-to-back double row (two faces), false for single. */
  double: boolean;
  /** Bays along one face of the row. */
  bays: number;
  /** How many identical rows of this shape. */
  count: number;
}

export interface DetectedTypeRows {
  /** "Type A" when the cell letter was read, else "Type 1", "Type 2", ... */
  label: string;
  rows: PlanRowEntry[];
  /** Total bay faces for this type (double rows count both faces). */
  bayFaces: number;
  /** Faces whose type letter was actually read in a cell. */
  labeledFaces: number;
  faces: number;
}

export interface PlanRowsDetection {
  types: DetectedTypeRows[];
  /** Row faces found (a double row contributes two). */
  faces: number;
  /** Bay faces across all types. */
  bayFaces: number;
  orientation: "vertical" | "horizontal";
  confidence: "high" | "medium" | "low";
  notes: string[];
  /** Pixel placement of every detected row (one per physical row). */
  placements: PlanRowPlacement[];
  /** Bay pitch in source raster pixels (along a row). */
  pitchPx: number;
  /** Frame depth across a face in source raster pixels. */
  faceWidthPx: number;
}

export interface PlanRowPlacement {
  /** "Type A", "Type B", ... */
  label: string;
  double: boolean;
  bays: number;
  /** Bounding box in source raster pixels (top-left origin). */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RasterPixels {
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
}

/** A positioned word in raster pixel coordinates (PDF text scaled, or OCR). */
export interface PixelText {
  x: number;
  y: number;
  text: string;
}

interface LineSegment {
  /** Center across the run direction (x for vertical rows). */
  center: number;
  start: number;
  end: number;
  weight: number;
}

interface Glyph {
  x: number;
  y: number;
  w: number;
  h: number;
  bitmap: Uint8Array; // 14x14 normalized ink
}

interface Face {
  /** Across-axis bounds (the two side lines). */
  a0: number;
  a1: number;
  /** Along-axis extent of the counted bays. */
  top: number;
  bottom: number;
  bays: number;
  glyphs: Glyph[];
  /** Which counted cells contained a type letter. */
  cellLettered: boolean[];
  score: number;
  typeIndex: number; // glyph cluster index, -1 unknown
}

const BITMAP = 14;

function buildMasks(pixels: RasterPixels): { colored: Uint8Array; dark: Uint8Array } {
  const { data, width, height } = pixels;
  const colored = new Uint8Array(width * height);
  const dark = new Uint8Array(width * height);
  for (let i = 0, p = 0; p < width * height; i += 4, p++) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    if (max - min > 70 && max > 100) colored[p] = 1;
    if (max < 110) dark[p] = 1;
  }
  return { colored, dark };
}

function transpose(mask: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      out[x * height + y] = mask[y * width + x];
    }
  }
  return out;
}

/** Most common value (within tolerance) with its support count. */
function modalValue(
  values: number[],
  accept: (v: number) => boolean,
  tolerance: number,
): { value: number; support: number } | null {
  let best: { value: number; support: number } | null = null;
  for (const v of values) {
    if (!accept(v)) continue;
    let support = 0;
    for (const other of values) {
      if (Math.abs(other - v) <= tolerance * v) support++;
    }
    if (!best || support > best.support) best = { value: v, support };
  }
  return best;
}

/**
 * Long straight segments running along the y axis: column-projection
 * clusters (thin, tall) split into their vertical runs, so a plan line
 * and an elevation line sharing an x column stay separate segments.
 */
function lineSegments(colored: Uint8Array, width: number, height: number): LineSegment[] {
  const profile = new Float64Array(width);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) if (colored[row + x]) profile[x]++;
  }
  const threshold = Math.max(30, 0.05 * height);
  // No gap bridging: contiguous above-threshold columns only. Bridging
  // would fuse a plan line with a nearby elevation line into one cluster
  // whose center sits between the two; split line edges are re-merged
  // later by center distance.
  const mergeGap = 0;
  const maxClusterWidth = Math.max(10, 0.004 * width);
  const segments: LineSegment[] = [];

  let x = 0;
  while (x < width) {
    if (profile[x] <= threshold) {
      x++;
      continue;
    }
    let end = x;
    let gap = 0;
    for (let i = x + 1; i < width; i++) {
      if (profile[i] > threshold) {
        end = i;
        gap = 0;
      } else if (++gap > mergeGap) {
        break;
      }
    }
    if (end - x + 1 <= maxClusterWidth) {
      // Weighted center + vertical runs of the union of cluster columns.
      let weight = 0;
      let weighted = 0;
      for (let i = x; i <= end; i++) {
        weight += profile[i];
        weighted += i * profile[i];
      }
      const center = weighted / weight;
      let runStart = -1;
      let lastInk = -1;
      const bridge = Math.max(4, Math.round(0.002 * height));
      for (let y = 0; y <= height; y++) {
        let ink = false;
        if (y < height) {
          const row = y * width;
          for (let i = x; i <= end; i++) {
            if (colored[row + i]) {
              ink = true;
              break;
            }
          }
        }
        if (ink) {
          if (runStart < 0) runStart = y;
          lastInk = y;
        } else if (runStart >= 0 && y - lastInk > bridge) {
          if (lastInk - runStart + 1 >= threshold * 0.8) {
            segments.push({ center, start: runStart, end: lastInk, weight });
          }
          runStart = -1;
        }
      }
    }
    x = end + mergeGap + 1;
  }
  return segments;
}

/** Merge segment centers that are the two edges of one drawn line. */
function mergeLineEdges(segments: LineSegment[], cellWidth: number): LineSegment[] {
  const sorted = [...segments].sort((a, b) => a.center - b.center || a.start - b.start);
  const merged: LineSegment[] = [];
  for (const segment of sorted) {
    const prev = merged[merged.length - 1];
    if (prev) {
      const overlap =
        Math.min(prev.end, segment.end) - Math.max(prev.start, segment.start);
      const shorter = Math.min(prev.end - prev.start, segment.end - segment.start);
      if (segment.center - prev.center < 0.2 * cellWidth && overlap > 0.5 * shorter) {
        const weight = prev.weight + segment.weight;
        prev.center = (prev.center * prev.weight + segment.center * segment.weight) / weight;
        prev.weight = weight;
        prev.start = Math.min(prev.start, segment.start);
        prev.end = Math.max(prev.end, segment.end);
        continue;
      }
    }
    merged.push({ ...segment });
  }
  return merged;
}

/** Rung lines across one face strip: rows mostly covered by colored ink. */
function faceRungs(
  colored: Uint8Array,
  width: number,
  height: number,
  a0: number,
  a1: number,
): number[] {
  const x0 = Math.max(0, Math.round(a0));
  const x1 = Math.min(width - 1, Math.round(a1));
  const stripWidth = x1 - x0 + 1;
  const mergeGap = Math.max(5, 0.005 * Math.max(width, height));
  const rungs: number[] = [];
  let runStart = -1;
  let lastInk = -1;
  for (let y = 0; y <= height; y++) {
    let ink = false;
    if (y < height) {
      const row = y * width;
      let count = 0;
      for (let x = x0; x <= x1; x++) if (colored[row + x]) count++;
      ink = count > 0.65 * stripWidth;
    }
    if (ink) {
      if (runStart < 0) runStart = y;
      lastInk = y;
    } else if (runStart >= 0 && y - lastInk > mergeGap) {
      rungs.push((runStart + lastInk) / 2);
      runStart = -1;
    }
  }
  return rungs;
}

/** Dark connected components inside the face strips (the type letters). */
function stripGlyphs(
  dark: Uint8Array,
  width: number,
  height: number,
  strips: Array<{ a0: number; a1: number }>,
  cellWidth: number,
): Map<number, Glyph[]> {
  const inStrip = new Int32Array(width).fill(-1);
  strips.forEach((strip, index) => {
    const x0 = Math.max(0, Math.floor(strip.a0));
    const x1 = Math.min(width - 1, Math.ceil(strip.a1));
    for (let x = x0; x <= x1; x++) if (inStrip[x] === -1) inStrip[x] = index;
  });
  const visited = new Uint8Array(width * height);
  const byStrip = new Map<number, Glyph[]>();
  const stack: number[] = [];

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const stripIndex = inStrip[x];
      if (stripIndex < 0) continue;
      const start = y * width + x;
      if (!dark[start] || visited[start]) continue;
      // Flood fill one component, tracking its bounding box.
      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      stack.length = 0;
      stack.push(start);
      visited[start] = 1;
      while (stack.length > 0) {
        const p = stack.pop() as number;
        const px = p % width;
        const py = (p - px) / width;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = px + dx;
            const ny = py + dy;
            if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
            if (inStrip[nx] !== stripIndex) continue;
            const np = ny * width + nx;
            if (dark[np] && !visited[np]) {
              visited[np] = 1;
              stack.push(np);
            }
          }
        }
      }
      const w = maxX - minX + 1;
      const h = maxY - minY + 1;
      const strip = strips[stripIndex];
      const centerX = (strip.a0 + strip.a1) / 2;
      if (w < 0.3 * cellWidth || w > 0.85 * cellWidth) continue;
      if (h < 0.35 * w || h > 1.3 * w) continue;
      if (Math.abs(minX + w / 2 - centerX) > 0.28 * cellWidth) continue;
      const bitmap = new Uint8Array(BITMAP * BITMAP);
      for (let by = 0; by < BITMAP; by++) {
        const y0 = minY + Math.floor((by * h) / BITMAP);
        const y1 = Math.max(y0 + 1, minY + Math.floor(((by + 1) * h) / BITMAP));
        for (let bx = 0; bx < BITMAP; bx++) {
          const x0 = minX + Math.floor((bx * w) / BITMAP);
          const x1 = Math.max(x0 + 1, minX + Math.floor(((bx + 1) * w) / BITMAP));
          let ink = 0;
          let total = 0;
          for (let yy = y0; yy < y1 && yy <= maxY; yy++) {
            for (let xx = x0; xx < x1 && xx <= maxX; xx++) {
              total++;
              if (dark[yy * width + xx]) ink++;
            }
          }
          bitmap[by * BITMAP + bx] = total > 0 && ink / total > 0.25 ? 1 : 0;
        }
      }
      const list = byStrip.get(stripIndex) ?? [];
      list.push({ x: minX, y: minY, w, h, bitmap });
      byStrip.set(stripIndex, list);
    }
  }
  for (const list of byStrip.values()) list.sort((a, b) => a.y - b.y);
  return byStrip;
}

interface OrientationResult {
  faces: Face[];
  cellWidth: number;
  pitch: number;
  missingLetters: number;
  totalCells: number;
  letteredCells: number;
}

/** Detect faces assuming rows run vertically (faces are columns). */
function detectVertical(
  colored: Uint8Array,
  dark: Uint8Array,
  width: number,
  height: number,
): OrientationResult | null {
  const segments = lineSegments(colored, width, height);
  if (segments.length < 4) return null;
  const centers = [...new Set(segments.map((s) => Math.round(s.center * 2) / 2))].sort(
    (a, b) => a - b,
  );
  const gaps: number[] = [];
  for (let i = 0; i + 1 < centers.length; i++) gaps.push(centers[i + 1] - centers[i]);
  const modal = modalValue(gaps, (g) => g >= 10 && g <= 0.08 * width, 0.12);
  if (!modal || modal.support < 2) return null;
  const cellWidth = modal.value;

  const lines = mergeLineEdges(segments, cellWidth).sort(
    (a, b) => a.center - b.center || a.start - b.start,
  );

  // Candidate faces: line centers one cell-width apart whose vertical
  // extents overlap (an elevation line in the flue gap does not pair).
  // Centers are deduplicated first — a plan line and an elevation line
  // can share an x column — and pairs may skip up to two intervening
  // centers (annotation strokes, title-block lines) so one stray line
  // does not break every face after it. Near-duplicate candidates keep
  // only the pair closest to the modal cell width.
  interface Candidate {
    a0: number;
    a1: number;
    rungs: number[];
  }
  const uniqueCenters: number[] = [];
  for (const line of lines) {
    const prev = uniqueCenters[uniqueCenters.length - 1];
    if (prev === undefined || line.center - prev > 0.15 * cellWidth) {
      uniqueCenters.push(line.center);
    }
  }
  const segmentsNear = (center: number) =>
    lines.filter((line) => Math.abs(line.center - center) <= 0.15 * cellWidth);
  const rawCandidates: Candidate[] = [];
  for (let i = 0; i < uniqueCenters.length; i++) {
    for (let j = i + 1; j <= Math.min(i + 3, uniqueCenters.length - 1); j++) {
      const gap = uniqueCenters[j] - uniqueCenters[i];
      if (Math.abs(gap - cellWidth) > 0.18 * cellWidth) continue;
      let overlaps = false;
      for (const left of segmentsNear(uniqueCenters[i])) {
        for (const right of segmentsNear(uniqueCenters[j])) {
          const overlap =
            Math.min(left.end, right.end) - Math.max(left.start, right.start);
          const shorter = Math.min(left.end - left.start, right.end - right.start);
          if (overlap > 0.6 * shorter) overlaps = true;
        }
      }
      if (!overlaps) continue;
      rawCandidates.push({
        a0: uniqueCenters[i],
        a1: uniqueCenters[j],
        rungs: faceRungs(colored, width, height, uniqueCenters[i], uniqueCenters[j]),
      });
    }
  }
  const candidates: Candidate[] = [];
  for (const candidate of [...rawCandidates].sort(
    (a, b) =>
      Math.abs(a.a1 - a.a0 - cellWidth) - Math.abs(b.a1 - b.a0 - cellWidth),
  )) {
    const duplicate = candidates.some(
      (other) =>
        Math.abs(other.a0 - candidate.a0) < 0.25 * cellWidth &&
        Math.abs(other.a1 - candidate.a1) < 0.25 * cellWidth,
    );
    if (!duplicate) candidates.push(candidate);
  }
  candidates.sort((a, b) => a.a0 - b.a0);
  if (candidates.length === 0) return null;

  const spacings: number[] = [];
  for (const candidate of candidates) {
    for (let i = 0; i + 1 < candidate.rungs.length; i++) {
      spacings.push(candidate.rungs[i + 1] - candidate.rungs[i]);
    }
  }
  const pitchModal = modalValue(spacings, (s) => s >= 0.5 * cellWidth, 0.1);
  if (!pitchModal || pitchModal.support < 2) return null;
  const pitch = pitchModal.value;

  const glyphsByStrip = stripGlyphs(dark, width, height, candidates, cellWidth);

  // Rung rows shared by many faces are the plan grid; a face extending
  // past the grid with no letters in the extra cells is annotation ink.
  const gridRows: number[] = [];
  {
    const allRungs = candidates.flatMap((c) => c.rungs).sort((a, b) => a - b);
    const tolerance = 0.08 * pitch;
    let i = 0;
    while (i < allRungs.length) {
      let j = i;
      while (j + 1 < allRungs.length && allRungs[j + 1] - allRungs[i] <= tolerance) j++;
      if (j - i + 1 >= Math.max(4, Math.ceil(0.25 * candidates.length))) {
        gridRows.push(allRungs[Math.floor((i + j) / 2)]);
      }
      i = j + 1;
    }
  }
  const onGrid = (y: number) => gridRows.some((row) => Math.abs(row - y) <= 0.1 * pitch);

  const faces: Face[] = [];
  candidates.forEach((candidate, index) => {
    const glyphs = glyphsByStrip.get(index) ?? [];
    const glyphCenters = glyphs.map((g) => g.y + g.h / 2);
    // Longest rung chain at bay pitch (skipping off-grid annotation
    // rungs), preferring chains whose cells contain letters — that
    // separates the plan ladder from an elevation ladder in the same strip.
    const rungs = candidate.rungs;
    const dp: Array<{ length: number; chain: number[] }> = rungs.map((_, i) => ({
      length: 1,
      chain: [i],
    }));
    for (let i = 0; i < rungs.length; i++) {
      for (let j = 0; j < i; j++) {
        const spacing = rungs[i] - rungs[j];
        if (spacing >= 0.8 * pitch && spacing <= 1.25 * pitch && dp[j].length + 1 > dp[i].length) {
          dp[i] = { length: dp[j].length + 1, chain: [...dp[j].chain, i] };
        }
      }
    }
    let best: { score: number; chain: number[]; cellGlyphs: Array<Glyph | null> } | null = null;
    for (const entry of dp) {
      if (entry.length < 2) continue;
      const chain = entry.chain.map((i) => rungs[i]);
      const cellGlyphs: Array<Glyph | null> = [];
      for (let k = 0; k + 1 < chain.length; k++) {
        cellGlyphs.push(
          glyphs.find((g) => {
            const cy = g.y + g.h / 2;
            return cy > chain[k] && cy < chain[k + 1];
          }) ?? null,
        );
      }
      const lettered = cellGlyphs.filter(Boolean).length;
      const score = entry.length + lettered;
      if (!best || score > best.score) best = { score, chain, cellGlyphs };
    }
    if (!best) return;
    const rungCells = best.chain.length - 1;
    const letteredCells = best.cellGlyphs.filter(Boolean).length;
    if (rungCells < 2 && letteredCells === 0) return;
    if (best.chain.length < 3 && letteredCells === 0) return;

    let bays = rungCells;
    if (gridRows.length >= 2) {
      // Trim trailing cells that end off-grid with no letter: hand-drawn
      // extensions. Lettered off-grid cells (a longer single row) stay.
      while (
        bays > 1 &&
        !best.cellGlyphs[bays - 1] &&
        !onGrid(best.chain[bays])
      ) {
        bays--;
      }
    } else {
      // No shared grid to judge by: contiguous letters from the first
      // cell that stop well short of the rung count mark the real end.
      const filled = best.cellGlyphs
        .map((g, k) => (g ? k : -1))
        .filter((k) => k >= 0);
      if (
        filled.length > 0 &&
        filled.every((k, i) => k === i) &&
        filled.length < rungCells - 1
      ) {
        bays = filled.length;
      }
    }
    void glyphCenters;
    faces.push({
      a0: candidate.a0,
      a1: candidate.a1,
      top: best.chain[0],
      bottom: best.chain[0] + bays * pitch,
      bays,
      glyphs: best.cellGlyphs.slice(0, bays).filter((g): g is Glyph => g !== null),
      cellLettered: best.cellGlyphs.slice(0, bays).map((g) => g !== null),
      score: best.score,
      typeIndex: -1,
    });
  });

  // Non-overlapping selection: a shifted duplicate candidate sharing a
  // side line with a better-scoring face loses.
  const selected: Face[] = [];
  for (const face of [...faces].sort((a, b) => b.score - a.score)) {
    const clash = selected.some(
      (other) =>
        Math.abs(other.a0 - face.a0) < 0.3 * cellWidth ||
        Math.abs(other.a1 - face.a1) < 0.3 * cellWidth ||
        Math.abs(other.a0 - face.a1) < 0.3 * cellWidth ||
        Math.abs(other.a1 - face.a0) < 0.3 * cellWidth,
    );
    if (!clash) selected.push(face);
  }
  if (selected.length === 0) return null;
  selected.sort((a, b) => a.a0 - b.a0);

  // When the sheet letters nearly every bay cell, a face whose letters
  // stop two or more cells short of its rung chain is carrying
  // annotation ink past the real row end (one missing letter is just a
  // letter the glyph reader missed, and stays counted).
  {
    const total = selected.reduce((sum, f) => sum + f.bays, 0);
    const lettered = selected.reduce(
      (sum, f) => sum + f.cellLettered.filter(Boolean).length,
      0,
    );
    if (total > 0 && lettered / total >= 0.65) {
      for (const face of selected) {
        let trailing = 0;
        while (
          trailing < face.bays &&
          !face.cellLettered[face.bays - 1 - trailing]
        ) {
          trailing++;
        }
        if (trailing >= 2 && face.cellLettered.some(Boolean)) {
          face.bays -= trailing;
          face.bottom = face.top + face.bays * pitch;
          face.cellLettered = face.cellLettered.slice(0, face.bays);
        }
      }
    }
  }

  let totalCells = 0;
  let letteredCells = 0;
  for (const face of selected) {
    totalCells += face.bays;
    letteredCells += Math.min(face.glyphs.length, face.bays);
  }
  return {
    faces: selected,
    cellWidth,
    pitch,
    missingLetters: totalCells - letteredCells,
    totalCells,
    letteredCells,
  };
}

/** Cluster cell glyphs by bitmap shape; returns cluster index per glyph. */
function clusterGlyphs(faces: Face[]): Array<{ centroid: Float64Array; glyphs: Glyph[] }> {
  const clusters: Array<{ centroid: Float64Array; glyphs: Glyph[] }> = [];
  for (const face of faces) {
    for (const glyph of face.glyphs) {
      let placed = -1;
      for (let i = 0; i < clusters.length; i++) {
        let distance = 0;
        const centroid = clusters[i].centroid;
        for (let p = 0; p < BITMAP * BITMAP; p++) {
          distance += Math.abs(centroid[p] - glyph.bitmap[p]);
        }
        if (distance <= 45) {
          placed = i;
          break;
        }
      }
      if (placed === -1) {
        clusters.push({
          centroid: Float64Array.from(glyph.bitmap),
          glyphs: [glyph],
        });
        placed = clusters.length - 1;
      } else {
        const cluster = clusters[placed];
        const n = cluster.glyphs.length;
        for (let p = 0; p < BITMAP * BITMAP; p++) {
          cluster.centroid[p] = (cluster.centroid[p] * n + glyph.bitmap[p]) / (n + 1);
        }
        cluster.glyphs.push(glyph);
      }
      glyphCluster.set(glyph, placed);
    }
  }
  // Majority cluster per face.
  for (const face of faces) {
    const counts = new Map<number, number>();
    for (const glyph of face.glyphs) {
      const index = glyphCluster.get(glyph);
      if (index !== undefined) counts.set(index, (counts.get(index) ?? 0) + 1);
    }
    let bestIndex = -1;
    let bestCount = 0;
    for (const [index, count] of counts) {
      if (count > bestCount) {
        bestCount = count;
        bestIndex = index;
      }
    }
    face.typeIndex = bestIndex;
  }
  return clusters;
}

const glyphCluster = new WeakMap<Glyph, number>();

/** A/B shape check on a cluster centroid; null when not confident. */
function shapeLabel(cluster: { centroid: Float64Array; glyphs: Glyph[] }): string | null {
  const meanW = cluster.glyphs.reduce((sum, g) => sum + g.w, 0) / cluster.glyphs.length;
  const meanH = cluster.glyphs.reduce((sum, g) => sum + g.h, 0) / cluster.glyphs.length;
  const aspect = meanW / meanH;
  let ink = 0;
  let left = 0;
  let topMiddle = 0;
  let midMiddle = 0;
  for (let y = 0; y < BITMAP; y++) {
    for (let x = 0; x < BITMAP; x++) {
      const value = cluster.centroid[y * BITMAP + x] > 0.5 ? 1 : 0;
      ink += value;
      if (x < 3) left += value;
      if (y < 3 && x >= 5 && x < 9) topMiddle += value;
      if (y >= 6 && y < 9 && x >= 5 && x < 9) midMiddle += value;
    }
  }
  if (ink === 0) return null;
  const leftFrac = left / ink;
  const topMiddleFrac = topMiddle / ink;
  const midMiddleFrac = midMiddle / ink;
  // A: apex ink at top-center and a sparse left edge. Width varies by
  // renderer/font (aspect 0.89-1.12 seen), so a narrower A still counts
  // when the apex is clear and there is no center stem (T/Y/X have one,
  // C/D/E/F/G/K have a heavy left edge).
  if (aspect >= 0.98 && topMiddleFrac >= 0.07 && leftFrac <= 0.2) return "A";
  if (
    aspect >= 0.82 &&
    topMiddleFrac >= 0.06 &&
    leftFrac <= 0.15 &&
    midMiddleFrac <= 0.04
  ) {
    return "A";
  }
  // B: narrower, full left stem, and a middle bar (C/D have none).
  if (aspect <= 0.95 && leftFrac >= 0.14 && midMiddleFrac >= 0.04) return "B";
  return null;
}

/**
 * Detect rows/bays by type from a drawing raster. `texts` (optional)
 * are positioned words in raster pixels; single-letter words inside bay
 * cells name the glyph clusters when OCR/PDF text read them.
 */
export function detectPlanRows(
  pixels: RasterPixels,
  texts: PixelText[] = [],
): PlanRowsDetection | null {
  if (pixels.width < 50 || pixels.height < 50) return null;
  const { colored, dark } = buildMasks(pixels);

  const vertical = detectVertical(colored, dark, pixels.width, pixels.height);
  const horizontal = detectVertical(
    transpose(colored, pixels.width, pixels.height),
    transpose(dark, pixels.width, pixels.height),
    pixels.height,
    pixels.width,
  );
  const scoreOf = (result: OrientationResult | null) =>
    result ? result.faces.reduce((sum, f) => sum + f.bays, 0) + result.faces.length : 0;
  const useHorizontal = scoreOf(horizontal) > scoreOf(vertical);
  const result = useHorizontal ? horizontal : vertical;
  if (!result || result.faces.length === 0) return null;
  const orientation = useHorizontal ? "horizontal" : "vertical";
  const faces = result.faces;

  const clusters = clusterGlyphs(faces);

  // Name clusters: single-letter words inside cells vote first, then the
  // A/B shape check (vertical rows only — rotated letters change shape),
  // then a plain Type N.
  const labelByCluster = new Map<number, string>();
  const votes = new Map<number, Map<string, number>>();
  const faceVotes = new Map<Face, Map<string, number>>();
  for (const text of texts) {
    // OCR reads a cell "B" as "3" often enough to guard: a lone 3
    // inside a bay cell is a type letter, not a number.
    const raw = text.text.trim().toUpperCase();
    const letter = raw === "3" ? "B" : raw;
    if (!/^[A-Z]$/.test(letter)) continue;
    const tx = useHorizontal ? text.y : text.x;
    const ty = useHorizontal ? text.x : text.y;
    for (const face of faces) {
      if (tx < face.a0 || tx > face.a1 || ty < face.top || ty > face.bottom) continue;
      const own = faceVotes.get(face) ?? new Map<string, number>();
      own.set(letter, (own.get(letter) ?? 0) + 1);
      faceVotes.set(face, own);
      if (face.typeIndex < 0) continue;
      const clusterVotes = votes.get(face.typeIndex) ?? new Map<string, number>();
      clusterVotes.set(letter, (clusterVotes.get(letter) ?? 0) + 1);
      votes.set(face.typeIndex, clusterVotes);
    }
  }
  const faceLetter = new Map<Face, string>();
  for (const [face, own] of faceVotes) {
    const [letter] = [...own.entries()].sort((a, b) => b[1] - a[1])[0];
    faceLetter.set(face, letter);
  }
  for (const [index, clusterVotes] of votes) {
    const [letter] = [...clusterVotes.entries()].sort((a, b) => b[1] - a[1])[0];
    labelByCluster.set(index, letter);
  }
  clusters.forEach((cluster, index) => {
    if (labelByCluster.has(index)) return;
    const shaped = useHorizontal ? null : shapeLabel(cluster);
    if (shaped && ![...labelByCluster.values()].includes(shaped)) {
      labelByCluster.set(index, shaped);
    }
  });
  // A cluster that stayed unnamed while a sibling was named A is the
  // next type letter (B), not "Type 3" — sheets letter types in order.
  // Only when nothing was named at all do clusters stay Type 1, 2, ...
  const anyNamed = [...labelByCluster.values()].some((v) => /^[A-Z]$/.test(v));
  let unnamed = 0;
  clusters.forEach((cluster, index) => {
    if (labelByCluster.has(index)) return;
    if (anyNamed) {
      const used = new Set(labelByCluster.values());
      let code = 65;
      while (code <= 90 && used.has(String.fromCharCode(code))) code++;
      if (code <= 90) {
        labelByCluster.set(index, String.fromCharCode(code));
        return;
      }
    }
    unnamed++;
    labelByCluster.set(index, `${unnamed}`);
  });

  // Pair adjacent faces into double rows: flue gap (well under an aisle),
  // same bays, same type, overlapping extent.
  interface RowFace {
    face: Face;
    label: string;
  }
  const rowFaces: RowFace[] = faces.map((face) => ({
    face,
    label:
      face.typeIndex >= 0
        ? `Type ${labelByCluster.get(face.typeIndex)}`
        : faceLetter.has(face)
          ? `Type ${faceLetter.get(face)}`
          : "Type ?",
  }));
  const paired = new Set<number>();
  const entriesByLabel = new Map<string, PlanRowEntry[]>();
  const statsByLabel = new Map<string, { faces: number; labeledFaces: number }>();
  const placements: PlanRowPlacement[] = [];
  const addPlacement = (
    label: string,
    double: boolean,
    bays: number,
    a0: number,
    a1: number,
    top: number,
    bottom: number,
  ) => {
    // Horizontal detection runs on the transposed image, so its across
    // axis is raster y and its along axis is raster x.
    if (useHorizontal) {
      placements.push({
        label,
        double,
        bays,
        x: Math.min(top, bottom),
        y: Math.min(a0, a1),
        width: Math.abs(bottom - top),
        height: Math.abs(a1 - a0),
      });
    } else {
      placements.push({
        label,
        double,
        bays,
        x: Math.min(a0, a1),
        y: Math.min(top, bottom),
        width: Math.abs(a1 - a0),
        height: Math.abs(bottom - top),
      });
    }
  };
  const addEntry = (label: string, entry: PlanRowEntry) => {
    const entries = entriesByLabel.get(label) ?? [];
    const existing = entries.find((e) => e.double === entry.double && e.bays === entry.bays);
    if (existing) existing.count += entry.count;
    else entries.push({ ...entry });
    entriesByLabel.set(label, entries);
  };
  rowFaces.forEach(({ face, label }) => {
    const stats = statsByLabel.get(label) ?? { faces: 0, labeledFaces: 0 };
    stats.faces++;
    if (face.typeIndex >= 0) stats.labeledFaces++;
    statsByLabel.set(label, stats);
  });
  for (let i = 0; i < rowFaces.length; i++) {
    if (paired.has(i)) continue;
    const current = rowFaces[i];
    const next = rowFaces[i + 1];
    let isDouble = false;
    if (next && !paired.has(i + 1)) {
      const gap = next.face.a0 - current.face.a1;
      const overlap =
        Math.min(current.face.bottom, next.face.bottom) -
        Math.max(current.face.top, next.face.top);
      const shorter = Math.min(
        current.face.bottom - current.face.top,
        next.face.bottom - next.face.top,
      );
      isDouble =
        gap < 0.7 * result.cellWidth &&
        Math.abs(next.face.bays - current.face.bays) <= 2 &&
        (next.label === current.label || next.label === "Type ?" || current.label === "Type ?") &&
        overlap > 0.6 * shorter;
    }
    if (isDouble && next) {
      paired.add(i);
      paired.add(i + 1);
      const label = current.label !== "Type ?" ? current.label : next.label;
      // Asymmetric double (7 bays one face, 6 the other): review gets
      // a double entry for the shared bays plus a single entry for the
      // extra bay(s), so bay-face counts stay exact; the placement is
      // still one physical double row at the longer extent.
      const sharedBays = Math.min(current.face.bays, next.face.bays);
      const extraBays = Math.abs(current.face.bays - next.face.bays);
      addEntry(label, { double: true, bays: sharedBays, count: 1 });
      if (extraBays > 0) addEntry(label, { double: false, bays: extraBays, count: 1 });
      addPlacement(
        label,
        true,
        Math.max(current.face.bays, next.face.bays),
        Math.min(current.face.a0, next.face.a0),
        Math.max(current.face.a1, next.face.a1),
        Math.min(current.face.top, next.face.top),
        Math.max(current.face.bottom, next.face.bottom),
      );
      if (next.label !== label) {
        // Move the partner's stats under the shared label.
        const from = statsByLabel.get(next.label);
        const to = statsByLabel.get(label) ?? { faces: 0, labeledFaces: 0 };
        if (from) {
          to.faces += from.faces;
          to.labeledFaces += from.labeledFaces;
          from.faces = 0;
          from.labeledFaces = 0;
        }
        statsByLabel.set(label, to);
      }
    } else {
      paired.add(i);
      addEntry(current.label, { double: false, bays: current.face.bays, count: 1 });
      addPlacement(
        current.label,
        false,
        current.face.bays,
        current.face.a0,
        current.face.a1,
        current.face.top,
        current.face.bottom,
      );
    }
  }

  const types: DetectedTypeRows[] = [...entriesByLabel.entries()]
    .filter(([, rows]) => rows.length > 0)
    .map(([label, rows]) => {
      const sorted = [...rows].sort(
        (a, b) => Number(b.double) - Number(a.double) || b.bays - a.bays,
      );
      const bayFaces = sorted.reduce(
        (sum, row) => sum + row.count * row.bays * (row.double ? 2 : 1),
        0,
      );
      const stats = statsByLabel.get(label) ?? { faces: 0, labeledFaces: 0 };
      return {
        label,
        rows: sorted,
        bayFaces,
        labeledFaces: stats.labeledFaces,
        faces: stats.faces,
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label));

  const bayFaces = types.reduce((sum, type) => sum + type.bayFaces, 0);
  const labeledFaces = types.reduce((sum, type) => sum + type.labeledFaces, 0);
  const notes: string[] = [];
  if (result.missingLetters > 0) {
    notes.push(
      `${result.missingLetters} bay cell${result.missingLetters === 1 ? "" : "s"} had no readable type letter — those bays were counted from the rung lines.`,
    );
  }
  if (labeledFaces < faces.length) {
    notes.push(
      `${faces.length - labeledFaces} row face${faces.length - labeledFaces === 1 ? "" : "s"} had no readable type letter.`,
    );
  }
  // Cross-check against the sheet's own cell letters: if the drawing
  // labels more bay cells of a type than segmentation counted, some
  // cells are hidden (revision clouds, path-of-travel lines) and the
  // count needs a human look in review — never silently undercount.
  const letterTotals = new Map<string, number>();
  const seenLetters = new Set<string>();
  for (const text of texts) {
    const raw = text.text.trim().toUpperCase();
    const letter = raw === "3" ? "B" : raw;
    if (!/^[A-Z]$/.test(letter)) continue;
    const key = `${letter}|${Math.round(text.x / 24)}|${Math.round(text.y / 24)}`;
    if (seenLetters.has(key)) continue;
    seenLetters.add(key);
    letterTotals.set(letter, (letterTotals.get(letter) ?? 0) + 1);
  }
  for (const type of types) {
    const letter = type.label.replace(/^Type\s+/i, "").toUpperCase();
    const labelled = letterTotals.get(letter) ?? 0;
    if (labelled > type.bayFaces && labelled <= type.bayFaces * 1.5) {
      notes.push(
        `The sheet labels ${labelled} ${type.label} bay cells but ${type.bayFaces} were counted — ${labelled - type.bayFaces} may be hidden under revision clouds or lines. Check the ${type.label} row counts below before applying.`,
      );
    }
  }
  if (types.some((type) => /^Type \d+$/.test(type.label))) {
    notes.push("Type letters could not be named from the drawing — rename the types in review.");
  }
  const letterCoverage = result.totalCells > 0 ? result.letteredCells / result.totalCells : 0;
  const confidence: PlanRowsDetection["confidence"] =
    faces.length >= 4 && letterCoverage >= 0.8 && labeledFaces === faces.length
      ? "high"
      : faces.length >= 2 && letterCoverage >= 0.4
        ? "medium"
        : "low";

  return {
    types,
    faces: faces.length,
    bayFaces,
    orientation,
    confidence,
    notes,
    placements,
    pitchPx: result.pitch,
    faceWidthPx: result.cellWidth,
  };
}
