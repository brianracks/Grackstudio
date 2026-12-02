import { Check, LoaderCircle, Upload } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { digitizeRackSpec } from "@/lib/rack/digitize";
import { useRackStore } from "@/lib/rack/store";
import type { DigitizedSpecs } from "@/lib/rack/types";

async function rasterizeFile(file: File): Promise<string> {
  if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) {
    const pdfjs = await import("pdfjs-dist");
    const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    const data = await file.arrayBuffer();
    const pdf = await pdfjs.getDocument({ data }).promise;
    const page = await pdf.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(1600 / base.width, 1600 / base.height, 2);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Could not draw PDF page.");
    await page.render({ canvas, canvasContext: ctx, viewport }).promise;
    return canvas.toDataURL("image/jpeg", 0.82);
  }

  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1600 / bitmap.width, 1600 / bitmap.height, 1);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not read image.");
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.82);
}

function SpecRows({ specs }: { specs: DigitizedSpecs }) {
  const rows: Array<[string, string]> = [];
  if (specs.manufacturer) rows.push(["Manufacturer", specs.manufacturer]);
  if (specs.uprightHeight)
    rows.push(["Upright", `${specs.uprightHeight}" H × ${specs.uprightDepth ?? "—"}" D`]);
  if (specs.beamLength) rows.push(["Beam length", `${specs.beamLength}"`]);
  if (specs.baysPerRow)
    rows.push([
      "Layout",
      `${specs.baysPerRow} bays · ${specs.numRows ?? "—"} rows · ${specs.isDoubleRow ? "double" : "single"}`,
    ]);
  if (specs.beamLevels?.length)
    rows.push([
      "Levels",
      specs.beamLevels.map((l) => `${l.height}" ${l.faceHeight ?? ""} ${l.pinType ?? ""}`).join(" / "),
    ]);
  if (specs.deckingType) rows.push(["Decking", specs.deckingType]);
  if (specs.notes) rows.push(["Notes", specs.notes]);
  if (rows.length === 0) rows.push(["Result", "No numeric specs found — try a clearer scan."]);
  return (
    <ul className="space-y-1.5 font-mono text-xs">
      {rows.map(([k, v]) => (
        <li key={k}>
          <span className="text-muted">{k}: </span>
          <span className="text-foreground">{v}</span>
        </li>
      ))}
    </ul>
  );
}

export function DigitizerView() {
  const apply = useRackStore((s) => s.applyDigitizedSpecs);
  const setTab = useRackStore((s) => s.setTab);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [specs, setSpecs] = useState<DigitizedSpecs | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleFile(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setError(null);
    setSpecs(null);
    setSummary(null);
    try {
      const imageDataUrl = await rasterizeFile(file);
      setPreview(imageDataUrl);
      const result = await digitizeRackSpec({ data: { imageDataUrl } });
      if (!result.ok) {
        setError(result.error);
        toast.error(result.error);
        return;
      }
      setSpecs(result.specs);
      setSummary(result.summary);
      toast.success("Specs digitized");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not read that file.";
      setError(message);
      toast.error(message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6 custom-scroll">
      <div className="mx-auto w-full max-w-3xl space-y-6">
        <div className="text-center">
          <h2 className="text-xl font-semibold tracking-tight">Rack spec digitizer</h2>
          <p className="mx-auto mt-2 max-w-lg text-sm text-muted">
            Upload a PDF, photo, or handwritten elevation. Grok reads frame height, beam
            elevations, and bay counts, then loads them into the active group.
          </p>
        </div>

        <label className="relative flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-surface px-6 py-10 text-center transition-colors duration-150 hover:border-accent">
          <input
            type="file"
            accept="image/*,.pdf,application/pdf"
            className="absolute inset-0 cursor-pointer opacity-0"
            onChange={(e) => {
              void handleFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <Upload className="mb-3 size-8 text-muted" />
          <p className="text-sm font-semibold">Drop a scan or click to browse</p>
          <p className="mt-1 text-xs text-muted">PNG, JPG, or first page of a PDF</p>
        </label>

        {preview ? (
          <div className="space-y-4 rounded-xl border border-border bg-surface p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted">
                Analyzed scan
              </span>
              <span className="rounded-sm border border-border px-2 py-0.5 font-mono text-[10px] text-muted">
                {busy ? "Reading…" : error ? "Needs review" : "Ready"}
              </span>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <div className="flex max-h-64 items-center justify-center overflow-hidden rounded-lg border border-border bg-background">
                <img src={preview} alt="Uploaded rack scan" className="max-h-60 object-contain" />
              </div>
              <div className="space-y-3">
                {busy ? (
                  <p className="inline-flex items-center gap-2 text-sm text-muted">
                    <LoaderCircle className="size-4 animate-spin" /> Reading elevations and beam
                    marks…
                  </p>
                ) : error ? (
                  <p className="text-sm text-danger">{error}</p>
                ) : specs ? (
                  <>
                    {summary ? <p className="text-sm text-accent">{summary}</p> : null}
                    <SpecRows specs={specs} />
                    <Button
                      className="w-full"
                      onClick={() => {
                        apply(specs);
                        setTab("elevation");
                        toast.success("Applied to the active group");
                      }}
                    >
                      <Check className="size-4" /> Apply to active group
                    </Button>
                  </>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
