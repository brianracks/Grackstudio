import { parseDxfText } from "./dxf.ts";
import {
  classifyFloorPlanUpload,
  imageKindFromName,
  imageMime,
  sniffImageKind,
} from "./file-kind.ts";
import type { DrawingSource, ImportSource, ProjectPayload } from "./types.ts";

export function parseProjectJson(
  text: string,
  fileName: string,
): { ok: true; source: ImportSource } | { ok: false; error: string } {
  let data: unknown;
  try {
    data = JSON.parse(text) as unknown;
  } catch {
    return { ok: false, error: "That layout file is not valid JSON." };
  }
  if (!data || typeof data !== "object" || !Array.isArray((data as { groups?: unknown }).groups)) {
    return { ok: false, error: "No rack groups were found in that file." };
  }
  const payload = data as ProjectPayload;
  if (payload.groups.length === 0)
    return { ok: false, error: "No rack groups were found in that file." };
  return { ok: true, source: { kind: "project", fileName, payload } };
}

export async function parseFloorPlanFile(
  file: File,
): Promise<{ ok: true; source: ImportSource } | { ok: false; error: string }> {
  const name = file.name || "upload";
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = classifyFloorPlanUpload(name, file.type || "", bytes);
  if (kind === "dwg") {
    return {
      ok: false,
      error: "DWG files can't be read here. Export the drawing to DXF, then import that.",
    };
  }
  if (kind === "json") return parseProjectJson(new TextDecoder().decode(bytes), name);
  if (kind === "dxf") return parseDxfText(new TextDecoder().decode(bytes), name);
  if (kind === "pdf") {
    const pdf = await import("./pdf.ts");
    if (typeof document !== "undefined") {
      const worker = await import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url");
      pdf.setPdfWorkerSrc(worker.default);
    }
    return pdf.parsePdfBytes(bytes, name);
  }
  if (kind === "image") return readImageBytes(bytes, name);
  return { ok: false, error: "Use a DXF, PDF, PNG, JPG, or a RackCraft layout file." };
}

async function readImageBytes(
  bytes: Uint8Array,
  fileName: string,
): Promise<{ ok: true; source: DrawingSource } | { ok: false; error: string }> {
  const kind = sniffImageKind(bytes) ?? imageKindFromName(fileName) ?? "png";
  if (typeof Blob === "undefined" || typeof FileReader === "undefined") {
    return { ok: false, error: "Images can only be opened in the browser." };
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: imageMime(kind) });
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("read"));
    reader.readAsDataURL(blob);
  }).catch(() => "");
  if (!dataUrl.startsWith("data:image/")) {
    return { ok: false, error: "That image could not be read." };
  }
  const size = await measureImage(dataUrl);
  if (!size) {
    return {
      ok: false,
      error:
        kind === "heic"
          ? "This phone photo is HEIC, and this browser cannot open it. Save it as PNG or JPEG, then import that."
          : "That image could not be read.",
    };
  }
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
      warnings: [
        "Photos and scans are traced by hand. Set a scale from two points, then accept the suggested outline or draw the walls.",
      ],
      needsScale: true,
      scaleNote: null,
      image: { dataUrl, widthPx: size.width, heightPx: size.height },
    },
  };
}

function measureImage(dataUrl: string): Promise<{ width: number; height: number } | null> {
  if (typeof Image === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => resolve(null);
    image.src = dataUrl;
  });
}
