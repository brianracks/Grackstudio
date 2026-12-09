import { parseSpecSheet, specDocumentId, type SpecDocument } from "./documents.ts";
import { recognizePlanText } from "./ocr.ts";
import { extractPdfPlainText, setPdfWorkerSrc } from "./pdf.ts";

function kindOf(file: File): SpecDocument["kind"] | null {
  const name = file.name.toLowerCase();
  if (name.endsWith(".csv")) return "csv";
  if (name.endsWith(".xlsx") || name.endsWith(".xls")) return "xlsx";
  if (name.endsWith(".pdf") || file.type === "application/pdf") return "pdf";
  if (file.type.startsWith("image/") || /\.(png|jpe?g|webp)$/.test(name)) return "image";
  if (name.endsWith(".txt") || file.type.startsWith("text/")) return "text";
  return null;
}

async function sheetText(file: File, kind: SpecDocument["kind"]): Promise<string> {
  if (kind === "csv" || kind === "text") return file.text();
  if (kind === "xlsx") {
    const XLSX = await import("xlsx");
    const book = XLSX.read(await file.arrayBuffer(), { type: "array" });
    const name = book.SheetNames[0];
    if (!name) return "";
    return XLSX.utils.sheet_to_csv(book.Sheets[name]);
  }
  if (kind === "pdf") {
    if (typeof document !== "undefined") {
      const worker = await import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url");
      setPdfWorkerSrc(worker.default);
    }
    return extractPdfPlainText(new Uint8Array(await file.arrayBuffer()));
  }
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("read"));
    reader.readAsDataURL(file);
  });
  const recognized = await recognizePlanText(dataUrl);
  return recognized.texts.map((text) => text.text).join(" ");
}

export async function readSpecFile(
  file: File,
): Promise<{ ok: true; document: SpecDocument } | { ok: false; error: string }> {
  const kind = kindOf(file);
  if (!kind) {
    return { ok: false, error: "Use a PDF, photo, CSV, or Excel spec sheet." };
  }
  try {
    const text = await sheetText(file, kind);
    const spec = parseSpecSheet(text);
    return {
      ok: true,
      document: {
        id: specDocumentId(),
        name: file.name || "Spec sheet",
        kind,
        addedAt: Date.now(),
        notes: text.replace(/\s+/g, " ").trim().slice(0, 500),
        spec,
      },
    };
  } catch {
    return { ok: false, error: `Could not read ${file.name || "that file"}.` };
  }
}
