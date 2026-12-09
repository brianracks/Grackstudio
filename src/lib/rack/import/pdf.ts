import { getDocument, GlobalWorkerOptions, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import { decodeLayoutKeyword } from "./pdf-meta.ts";
import type { DrawingSource, ProjectSource, SrcPath, SrcPoint, SrcText } from "./types.ts";
import { parseDimensionInches, parsePaperScale } from "./units.ts";

const MOVE = 0;
const LINE = 1;
const CURVE = 2;
const QUAD = 3;
const CLOSE = 4;

type Matrix = [number, number, number, number, number, number];

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

function multiply(left: Matrix, right: Matrix): Matrix {
  return [
    left[0] * right[0] + left[2] * right[1],
    left[1] * right[0] + left[3] * right[1],
    left[0] * right[2] + left[2] * right[3],
    left[1] * right[2] + left[3] * right[3],
    left[0] * right[4] + left[2] * right[5] + left[4],
    left[1] * right[4] + left[3] * right[5] + left[5],
  ];
}

function applyMatrix(matrix: Matrix, x: number, y: number): SrcPoint {
  return {
    x: matrix[0] * x + matrix[2] * y + matrix[4],
    y: matrix[1] * x + matrix[3] * y + matrix[5],
  };
}

function pathChunks(arg: unknown): number[][] {
  if (ArrayBuffer.isView(arg)) return [Array.from(arg as unknown as ArrayLike<number>)];
  if (!Array.isArray(arg) || arg.length === 0) return [];
  if (typeof arg[0] === "number") return [arg as number[]];
  return arg.flatMap((item) => pathChunks(item));
}

function decodeDrawOps(data: number[], matrix: Matrix): SrcPath[] {
  const paths: SrcPath[] = [];
  let current: SrcPoint[] = [];
  let closed = false;
  const flush = () => {
    if (current.length >= 2) {
      paths.push({ layer: "", points: current, closed });
    }
    current = [];
    closed = false;
  };
  let index = 0;
  while (index < data.length) {
    const op = data[index++];
    if (op === MOVE) {
      flush();
      const x = data[index++];
      const y = data[index++];
      if (x == null || y == null) break;
      current = [applyMatrix(matrix, x, y)];
    } else if (op === LINE) {
      const x = data[index++];
      const y = data[index++];
      if (x == null || y == null) break;
      current.push(applyMatrix(matrix, x, y));
    } else if (op === CURVE) {
      index += 4;
      const x = data[index++];
      const y = data[index++];
      if (x == null || y == null) break;
      current.push(applyMatrix(matrix, x, y));
    } else if (op === QUAD) {
      index += 2;
      const x = data[index++];
      const y = data[index++];
      if (x == null || y == null) break;
      current.push(applyMatrix(matrix, x, y));
    } else if (op === CLOSE) {
      closed = true;
      flush();
    } else {
      break;
    }
  }
  flush();
  return paths;
}

interface PageExtract {
  paths: SrcPath[];
  texts: SrcText[];
  imagePaints: number;
  length: number;
}

async function extractPage(page: PdfPage): Promise<PageExtract> {
  const operatorList = await page.getOperatorList();
  const textContent = await page.getTextContent();
  const stack: Matrix[] = [];
  let matrix: Matrix = IDENTITY;
  const paths: SrcPath[] = [];
  let imagePaints = 0;
  for (let i = 0; i < operatorList.fnArray.length; i++) {
    const fn = operatorList.fnArray[i];
    const args = operatorList.argsArray[i] as unknown[] | null;
    if (fn === OPS.save) stack.push(matrix);
    else if (fn === OPS.restore) matrix = stack.pop() ?? IDENTITY;
    else if (fn === OPS.transform && args) {
      const next = args.slice(0, 6).map((value) => Number(value)) as Matrix;
      if (next.length === 6 && next.every((value) => Number.isFinite(value))) {
        matrix = multiply(next, matrix);
      }
    } else if (fn === OPS.constructPath && args) {
      for (const chunk of pathChunks(args[1])) {
        paths.push(...decodeDrawOps(chunk, matrix));
      }
    } else if (fn === OPS.rectangle && args && args.length >= 4) {
      const x = Number(args[0]);
      const y = Number(args[1]);
      const w = Number(args[2]);
      const h = Number(args[3]);
      paths.push({
        layer: "",
        closed: true,
        points: [
          applyMatrix(matrix, x, y),
          applyMatrix(matrix, x + w, y),
          applyMatrix(matrix, x + w, y + h),
          applyMatrix(matrix, x, y + h),
        ],
      });
    } else if (
      fn === OPS.paintImageXObject ||
      fn === OPS.paintInlineImageXObject ||
      fn === OPS.paintImageXObjectRepeat
    ) {
      imagePaints += 1;
    }
  }
  const texts: SrcText[] = [];
  for (const entry of textContent.items) {
    if (!entry || typeof entry !== "object" || !("str" in entry)) continue;
    const item = entry as { str?: unknown; transform?: unknown; width?: unknown };
    const text = typeof item.str === "string" ? item.str.trim() : "";
    if (!text) continue;
    const transform = Array.isArray(item.transform) ? item.transform : [1, 0, 0, 1, 0, 0];
    texts.push({
      x: Number(transform[4] ?? 0) + (Number(item.width) || 0) / 2,
      y: Number(transform[5] ?? 0),
      text,
      layer: "",
    });
  }
  let length = 0;
  for (const path of paths) {
    for (let i = 1; i < path.points.length; i++) {
      length += Math.hypot(
        path.points[i].x - path.points[i - 1].x,
        path.points[i].y - path.points[i - 1].y,
      );
    }
  }
  return { paths, texts, imagePaints, length };
}

interface PdfPage {
  getOperatorList: () => Promise<{ fnArray: ArrayLike<number>; argsArray: unknown[] }>;
  getTextContent: () => Promise<{ items: unknown[] }>;
  getViewport: (params: { scale: number }) => { width: number; height: number };
  render: (params: {
    canvasContext?: CanvasRenderingContext2D;
    canvas?: HTMLCanvasElement;
    viewport: { width: number; height: number };
  }) => { promise: Promise<void> };
}

function scaleFromDimensions(paths: SrcPath[], texts: SrcText[]): number | null {
  const segments: Array<{ a: SrcPoint; b: SrcPoint; length: number; mx: number; my: number }> = [];
  for (const path of paths) {
    const count = path.closed ? path.points.length : path.points.length - 1;
    for (let i = 0; i < count; i++) {
      const a = path.points[i];
      const b = path.points[(i + 1) % path.points.length];
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      if (length < 24) continue;
      segments.push({ a, b, length, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 });
    }
  }
  const ratios: number[] = [];
  for (const text of texts) {
    if (/beam|frame|level|elev/i.test(text.text)) continue;
    const inches = parseDimensionInches(text.text);
    if (inches == null || inches < 24) continue;
    let best: { length: number; score: number } | null = null;
    for (const segment of segments) {
      const along = Math.hypot(text.x - segment.mx, text.y - segment.my);
      if (along > segment.length * 0.75) continue;
      const score = along;
      if (!best || score < best.score) best = { length: segment.length, score };
    }
    if (!best || best.score > 36) continue;
    ratios.push(inches / 12 / best.length);
  }
  if (ratios.length === 0) return null;
  ratios.sort((a, b) => a - b);
  const median = ratios[Math.floor(ratios.length / 2)];
  const agreeing = ratios.filter((ratio) => Math.abs(ratio - median) / median < 0.08);
  if (agreeing.length < 1 || !(median > 0)) return null;
  return median;
}

export async function parsePdfBytes(
  data: Uint8Array,
  fileName: string,
): Promise<{ ok: true; source: DrawingSource | ProjectSource } | { ok: false; error: string }> {
  if (!GlobalWorkerOptions.workerSrc) {
    return { ok: false, error: "PDF import is not ready. Try the file again." };
  }
  let pdf: Awaited<ReturnType<typeof getDocument>["promise"]>;
  try {
    pdf = await getDocument({
      data,
      disableFontFace: true,
      useSystemFonts: true,
    }).promise;
  } catch {
    return { ok: false, error: "That PDF could not be opened." };
  }

  try {
    const metadata = await pdf.getMetadata();
    const info = metadata.info as { Keywords?: string | string[] };
    const keywords = info?.Keywords;
    const keywordText = Array.isArray(keywords) ? keywords.join(" ") : keywords;
    const payload = decodeLayoutKeyword(keywordText);
    if (payload) {
      return { ok: true, source: { kind: "project", fileName, payload } };
    }
  } catch {
    // Fall through to the vectors on the page.
  }

  let best: PageExtract | null = null;
  let bestPage = 1;
  const warnings: string[] = [];
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
    const extracted = await extractPage((await pdf.getPage(pageNumber)) as unknown as PdfPage);
    if (!best || extracted.length > best.length) {
      best = extracted;
      bestPage = pageNumber;
    }
  }
  if (!best || (best.paths.length === 0 && best.texts.length === 0 && best.imagePaints === 0)) {
    return { ok: false, error: "That PDF has no lines, text, or images to import." };
  }

  const note =
    best.texts.map((text) => parsePaperScale(text.text)).find((scale) => scale != null) ?? null;
  const measured = note ? null : scaleFromDimensions(best.paths, best.texts);
  const feetPerUnit = note?.feetPerPoint ?? measured ?? 10 / 72;
  const needsScale = !note && measured == null;
  if (needsScale) {
    warnings.push(
      "No scale note or matching dimensions were found. The preview assumes 1 inch on the page equals 10 feet. Correct it before applying.",
    );
  }
  if (best.imagePaints > 0 && best.length < 40) {
    warnings.push(
      "This page looks scanned. Calibrate two points and trace the walls. Outline detection is only a suggestion.",
    );
    const image = await renderPageImage(pdf, bestPage);
    if (image) {
      return {
        ok: true,
        source: {
          kind: "image",
          fileName,
          unitName: "pixels",
          feetPerUnit: 0,
          yUp: false,
          paths: [],
          texts: [],
          warnings,
          needsScale: true,
          scaleNote: null,
          image,
        },
      };
    }
  }
  if (pdf.numPages > 1) warnings.push(`Read the drawing on page ${bestPage}.`);

  return {
    ok: true,
    source: {
      kind: "pdf",
      fileName,
      unitName: "PDF points",
      feetPerUnit,
      yUp: true,
      paths: best.paths,
      texts: best.texts,
      warnings,
      needsScale,
      scaleNote: note ? note.note : measured ? "Matched to dimension text" : null,
    },
  };
}

async function renderPageImage(
  pdf: { getPage: (n: number) => Promise<unknown> },
  pageNumber: number,
): Promise<DrawingSource["image"]> {
  if (typeof document === "undefined") return undefined;
  const page = (await pdf.getPage(pageNumber)) as PdfPage;
  const viewport = page.getViewport({ scale: 1.5 });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  await page.render({ canvasContext: context, viewport }).promise;
  return {
    dataUrl: canvas.toDataURL("image/jpeg", 0.85),
    widthPx: canvas.width,
    heightPx: canvas.height,
  };
}

export function setPdfWorkerSrc(src: string) {
  GlobalWorkerOptions.workerSrc = src;
}
