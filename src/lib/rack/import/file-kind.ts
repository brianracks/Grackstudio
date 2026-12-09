export type ImageKind = "png" | "jpeg" | "webp" | "heic";

export type UploadKind = "image" | "pdf" | "dxf" | "json" | "dwg" | "unknown";

const IMAGE_EXT: Record<string, ImageKind> = {
  png: "png",
  jpg: "jpeg",
  jpeg: "jpeg",
  webp: "webp",
  heic: "heic",
  heif: "heic",
};

export function extensionOf(name: string): string {
  const base = name.trim().split(/[/\\]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0) return "";
  return base.slice(dot + 1).toLowerCase();
}

export function imageKindFromName(name: string): ImageKind | null {
  return IMAGE_EXT[extensionOf(name)] ?? null;
}

export function imageMime(kind: ImageKind): string {
  if (kind === "png") return "image/png";
  if (kind === "jpeg") return "image/jpeg";
  if (kind === "webp") return "image/webp";
  return "image/heic";
}

/** PNG, JPEG, WebP, and HEIC, including files whose phone picker left the type blank. */
export function sniffImageKind(bytes: Uint8Array): ImageKind | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return "png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "webp";
  }
  if (bytes.length >= 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]).toLowerCase();
    if (brand === "heic" || brand === "heix" || brand === "heif" || brand === "mif1" || brand === "msf1") {
      return "heic";
    }
  }
  return null;
}

export function sniffPdf(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
}

export function classifyFloorPlanUpload(name: string, mime: string, bytes: Uint8Array): UploadKind {
  const ext = extensionOf(name);
  const type = mime.trim().toLowerCase();
  if (ext === "dwg") return "dwg";
  if (sniffImageKind(bytes) || imageKindFromName(name) || type.startsWith("image/")) return "image";
  if (ext === "pdf" || type === "application/pdf" || sniffPdf(bytes)) return "pdf";
  if (ext === "dxf" || type === "image/vnd.dxf" || type === "application/dxf") return "dxf";
  if (ext === "json" || type === "application/json") return "json";
  return "unknown";
}
