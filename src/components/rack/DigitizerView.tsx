import { Check, LoaderCircle, Minus, Plus, Trash2, Upload } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { digitizeFromTexts } from "@/lib/rack/digitize";
import {
  bayFacesOf,
  buildDigitizedGroups,
  digitizedQuantities,
  manualTypeReview,
  resultingBomTotal,
  reviewFromDetection,
  type DigitizedTypeSpec,
  type DigitizerTypeReview,
} from "@/lib/rack/digitizer-layout";
import { detectPlanFootprint } from "@/lib/rack/import/plan-footprint";
import { detectPlanRows, type PlanRowsDetection, type RasterPixels } from "@/lib/rack/import/plan-rows";
import { buildDigitizedPlanLayout, type DigitizedPlanLayout } from "@/lib/rack/digitizer-plan";
import { formatPlanLength } from "@/lib/rack/plan-draw";
import { recognizePlanText } from "@/lib/rack/import/ocr";
import type { ExtractedMeasurement } from "@/lib/rack/import/measure";
import type { SrcText } from "@/lib/rack/import/types";
import { useRackStore } from "@/lib/rack/store";
import { MANUFACTURERS, type DigitizedSpecs } from "@/lib/rack/types";

interface Rasterized {
  imageDataUrl: string;
  pdfTexts: SrcText[];
  rasterScale: number;
  pixels: RasterPixels;
}

async function rasterizeFile(file: File): Promise<Rasterized> {
  if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) {
    const pdfjs = await import("pdfjs-dist");
    const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    const data = await file.arrayBuffer();
    const pdf = await pdfjs.getDocument({ data }).promise;
    const page = await pdf.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const pdfTexts: SrcText[] = [];
    try {
      const content = await page.getTextContent();
      for (const item of content.items) {
        if (!("str" in item) || !item.str.trim()) continue;
        const [x, y] = base.convertToViewportPoint(item.transform[4], item.transform[5]);
        pdfTexts.push({ x, y, text: item.str.trim(), layer: "PDF text" });
      }
    } catch {
      // No usable text layer; OCR fallback handles it.
    }
    const scale = Math.min(3000 / base.width, 3000 / base.height, 4);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Could not draw PDF page.");
    await page.render({ canvas, canvasContext: ctx, viewport }).promise;
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return {
      imageDataUrl: canvas.toDataURL("image/png"),
      pdfTexts,
      rasterScale: scale,
      pixels: { data: imageData.data, width: canvas.width, height: canvas.height },
    };
  }
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(3000 / bitmap.width, 3000 / bitmap.height, 1);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Could not read image.");
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return {
    imageDataUrl: canvas.toDataURL("image/png"),
    pdfTexts: [],
    rasterScale: 1,
    pixels: { data: imageData.data, width: canvas.width, height: canvas.height },
  };
}

/**
 * OCR with a ceiling: if the worker cannot load (offline CDN, blocked
 * script), row detection and the PDF text layer still produce a review
 * instead of the upload hanging forever.
 */
async function recognizeWithTimeout(imageDataUrl: string) {
  const timeout = new Promise<{ texts: SrcText[]; warning: string }>((resolve) =>
    setTimeout(
      () =>
        resolve({
          texts: [],
          warning:
            "OCR timed out, so outlined labels (type/manufacturer) were not read. Rows, bays, and embedded PDF dimensions below are still usable — check the per-type specs before applying.",
        }),
      60_000,
    ),
  );
  return Promise.race([recognizePlanText(imageDataUrl), timeout]);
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

function Stepper({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  const clamp = (next: number) => Math.max(min, Math.min(max, Math.round(next) || min));
  return (
    <div className="flex items-center gap-1">
      <span className="w-12 text-[11px] text-muted">{label}</span>
      <Button
        type="button"
        variant="secondary"
        size="icon"
        aria-label={`Decrease ${label}`}
        onClick={() => onChange(clamp(value - 1))}
      >
        <Minus className="size-4" />
      </Button>
      <input
        type="number"
        inputMode="numeric"
        aria-label={label}
        className="h-11 w-14 rounded-md border border-border bg-background px-1 text-center text-sm text-foreground"
        value={value}
        min={min}
        max={max}
        onChange={(e) => onChange(clamp(Number(e.target.value)))}
      />
      <Button
        type="button"
        variant="secondary"
        size="icon"
        aria-label={`Increase ${label}`}
        onClick={() => onChange(clamp(value + 1))}
      >
        <Plus className="size-4" />
      </Button>
    </div>
  );
}

function LevelsInput({
  levels,
  onChange,
}: {
  levels: number[];
  onChange: (levels: number[]) => void;
}) {
  const joined = levels.join(", ");
  const [text, setText] = useState(joined);
  const [lastJoined, setLastJoined] = useState(joined);
  if (joined !== lastJoined) {
    setLastJoined(joined);
    setText(joined);
  }
  return (
    <input
      type="text"
      inputMode="numeric"
      aria-label="Beam elevations in inches, comma separated"
      className="mt-1 h-11 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground"
      value={text}
      placeholder="e.g. 48, 96, 144"
      onChange={(e) => {
        setText(e.target.value);
        onChange(
          e.target.value
            .split(",")
            .map((v) => Number(v.trim()))
            .filter((v) => v > 0),
        );
      }}
    />
  );
}

const money = (value: number) =>
  `$${value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function DigitizerView() {
  const applySpecs = useRackStore((s) => s.applyDigitizedSpecs);
  const applyLayout = useRackStore((s) => s.applyDigitizedLayout);
  const setTab = useRackStore((s) => s.setTab);
  const groups = useRackStore((s) => s.groups);
  const activeGroupId = useRackStore((s) => s.activeGroupId);
  const facility = useRackStore((s) => s.facility);
  const safety = useRackStore((s) => s.safetyElements);
  const manualLines = useRackStore((s) => s.manualBomLines);

  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [specs, setSpecs] = useState<DigitizedSpecs | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [specWarning, setSpecWarning] = useState<string | null>(null);
  const [measurements, setMeasurements] = useState<ExtractedMeasurement[]>([]);
  const [source, setSource] = useState<string | null>(null);
  const [detection, setDetection] = useState<PlanRowsDetection | null>(null);
  const [planLayout, setPlanLayout] = useState<DigitizedPlanLayout | null>(null);
  const [planWarning, setPlanWarning] = useState<string | null>(null);
  const [review, setReview] = useState<DigitizerTypeReview[] | null>(null);
  const [typeSpecs, setTypeSpecs] = useState<DigitizedTypeSpec[]>([]);
  const [scope, setScope] = useState<"add" | "replace">("add");
  const [appliedKey, setAppliedKey] = useState<string | null>(null);
  const editedRef = useRef(false);

  const template = groups.find((g) => g.id === activeGroupId) ?? groups[0];
  const reviewKey = review ? `${scope}:${JSON.stringify(review)}` : null;
  const alreadyApplied = reviewKey !== null && reviewKey === appliedKey;

  const previewGroups = useMemo(() => {
    if (!review || review.length === 0 || !template) return [];
    const startYFt =
      scope === "replace"
        ? 15
        : Math.max(15, ...groups.flatMap((g) => g.rowLayouts.map((row) => row.yFt + 20)));
    return buildDigitizedGroups(review, template, {
      existingGroups: scope === "add" ? groups : [],
      aisleFt: planLayout?.facility.aisleWidthFt ?? facility.aisleWidthFt,
      startYFt,
      plan: planLayout,
    });
  }, [review, template, scope, groups, facility.aisleWidthFt, planLayout]);

  const quantities = useMemo(
    () => (previewGroups.length > 0 ? digitizedQuantities(previewGroups) : null),
    [previewGroups],
  );
  const resultingTotal = useMemo(
    () =>
      previewGroups.length > 0
        ? resultingBomTotal(groups, previewGroups, scope, safety, manualLines, facility.chainLinkFences ?? [])
        : null,
    [previewGroups, groups, scope, safety, manualLines, facility.chainLinkFences],
  );

  function editReview(next: DigitizerTypeReview[]) {
    editedRef.current = true;
    setReview(next);
  }

  async function handleFile(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setError(null);
    setSpecWarning(null);
    setSpecs(null);
    setSummary(null);
    setMeasurements([]);
    setSource(null);
    setDetection(null);
    setPlanLayout(null);
    setPlanWarning(null);
    setReview(null);
    setTypeSpecs([]);
    setAppliedKey(null);
    editedRef.current = false;
    try {
      const { imageDataUrl, pdfTexts, rasterScale, pixels } = await rasterizeFile(file);
      setPreview(imageDataUrl);
      // Rows/bays first: pure raster geometry, no OCR dependency, so the
      // counts are reviewable even while spec text is still being read.
      let detected: PlanRowsDetection | null = null;
      try {
        detected = detectPlanRows(pixels);
      } catch {
        detected = null;
      }
      if (detected) {
        setDetection(detected);
        setReview(reviewFromDetection(detected, [], null));
      }
      const recognized = await recognizeWithTimeout(imageDataUrl);
      const ocrTexts = recognized.texts;
      const mergedTexts: SrcText[] = [
        ...pdfTexts,
        ...ocrTexts
          .filter((text) => {
            // A PDF text layer already carries clean dimension labels;
            // drop OCR's misread copies ("4-0\"" for 42") so they cannot
            // look like a second elevation. Scale notes (1/8") and
            // labels/manufacturer words are kept.
            if (pdfTexts.length === 0) return true;
            const value = text.text.trim();
            const hasDigit = /\d/.test(value);
            if (!hasDigit) return true;
            // Keep the scale fraction ("1/8\"1'") and words that carry
            // spec meaning (manufacturer, TYPE A); drop stray numeric
            // OCR such as "12FT." or "4-0\"" that would pose as a
            // dimension.
            if (value.includes("/") || /scale/i.test(value)) return true;
            return /hannibal|umh|nucor|mecalux|unarco|ridg|interlake|type/i.test(value);
          })
          .map((text) => ({ ...text, x: text.x / rasterScale, y: text.y / rasterScale })),
      ];
      // Plan building is independent of spec parsing and of review
      // edits: a spec failure or an early count edit must never
      // silently drop the building footprint and row placement (that
      // silent degradation stacked every row in a default building).
      const buildPlan = (
        finalDetection: PlanRowsDetection | null,
        reviewForBeam: DigitizerTypeReview[],
        dimensionFeet: number[],
        fallbackBeamIn?: number,
      ) => {
        if (!finalDetection || finalDetection.placements.length === 0) {
          setPlanWarning(
            "No rack rows were detected, so no floor plan could be built from this sheet.",
          );
          return;
        }
        try {
          const seeds = finalDetection.placements.map((placement) => ({
            x: placement.x + placement.width / 2,
            y: placement.y + placement.height / 2,
          }));
          const footprint = detectPlanFootprint(pixels, seeds);
          if (!footprint) {
            setPlanWarning(
              "The building outline could not be detected on this sheet, so rows will stack in the current building instead of landing at their drawn positions. Check the floor plan after applying.",
            );
            return;
          }
          const layout = buildDigitizedPlanLayout({
            detection: finalDetection,
            footprint,
            texts: mergedTexts.map((text) => ({
              ...text,
              x: text.x * rasterScale,
              y: text.y * rasterScale,
            })),
            rasterScale,
            beamLengthIn: reviewForBeam[0]?.beamLengthIn ?? fallbackBeamIn ?? 96,
            dimensionFeet,
          });
          if (!layout) {
            setPlanWarning(
              "The drawing scale could not be determined, so rows will stack in the current building instead of landing at their drawn positions. Check the floor plan after applying.",
            );
            return;
          }
          setPlanLayout(layout);
          if (layout.warnings.length > 0) setPlanWarning(layout.warnings.join(" "));
          // A layout drawing replaces the starter board so its
          // building and rack positions show up in the floor plan.
          setScope("replace");
        } catch (planError) {
          setPlanLayout(null);
          setPlanWarning(
            `Floor-plan detection failed (${planError instanceof Error ? planError.message : "unknown error"}), so rows will stack in the current building. Check the floor plan after applying.`,
          );
        }
      };

      if (mergedTexts.length === 0) {
        const message =
          recognized.warning ??
          "No text could be read from that scan. Try a sharper, straighter photo of a printed spec sheet.";
        if (detected) setSpecWarning(message);
        else {
          setError(message);
          toast.error(message);
        }
        buildPlan(detected, [], []);
        return;
      }
      const result = digitizeFromTexts(
        mergedTexts,
        pdfTexts.length > 0 ? (ocrTexts.length > 0 ? "PDF text + OCR" : "PDF text") : "OCR",
      );
      if (!result.ok) {
        if (detected) setSpecWarning(result.error);
        else {
          setError(result.error);
          toast.error(result.error);
        }
        buildPlan(detected, [], []);
        return;
      }
      setSpecs(result.specs);
      setSummary(result.summary);
      setMeasurements(result.measurements);
      setSource(result.source);
      setTypeSpecs(result.typeSpecs);
      if (recognized.warning && ocrTexts.length === 0) {
        setSpecWarning(
          pdfTexts.length > 0
            ? "OCR could not read the outlined labels on this sheet, so manufacturer names were not picked up — set them per type below if needed. Dimensions came from the PDF text layer."
            : recognized.warning,
        );
      }
      // Re-run detection with positioned words so single-letter cell
      // labels can name the types, then merge per-type elevation specs.
      // Edited counts are kept; spec fields the sheet read still fill
      // in around them. Plan building runs either way.
      const pixelTexts = [
        ...pdfTexts.map((text) => ({ x: text.x * rasterScale, y: text.y * rasterScale, text: text.text })),
        ...ocrTexts.map((text) => ({ x: text.x, y: text.y, text: text.text })),
      ];
      let redetected: PlanRowsDetection | null = null;
      try {
        redetected = detectPlanRows(pixels, pixelTexts);
      } catch {
        redetected = null;
      }
      const finalDetection = redetected ?? detected;
      let reviewForBeam: DigitizerTypeReview[] = [];
      if (finalDetection) {
        setDetection(finalDetection);
        const nextReview = reviewFromDetection(finalDetection, result.typeSpecs, result.specs);
        if (!editedRef.current) {
          setReview(nextReview);
          reviewForBeam = nextReview;
        } else {
          reviewForBeam = nextReview;
          setReview((current) =>
            (current ?? nextReview).map((type) => {
              const read = nextReview.find(
                (candidate) =>
                  candidate.label.replace(/^type\s+/i, "").toUpperCase() ===
                  type.label.replace(/^type\s+/i, "").toUpperCase(),
              );
              if (!read) return type;
              return {
                ...type,
                manufacturer: type.manufacturer ?? read.manufacturer,
                frameHeightIn: type.frameHeightIn ?? read.frameHeightIn,
                beamLengthIn: type.beamLengthIn ?? read.beamLengthIn,
                frameDepthIn: type.frameDepthIn ?? read.frameDepthIn,
                beamLevelsIn:
                  type.beamLevelsIn.length > 0 ? type.beamLevelsIn : read.beamLevelsIn,
              };
            }),
          );
        }
      }
      buildPlan(
        finalDetection,
        reviewForBeam,
        result.measurements.map((measurement) => measurement.feet),
        result.specs.beamLength,
      );
      toast.success(
        detected
          ? "Layout digitized — review, then tap Apply to floor plan"
          : "Specs digitized — tap Apply to active group",
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not read that file.";
      setError(message);
      toast.error(message);
    } finally {
      setBusy(false);
    }
  }

  function addManualType() {
    const current = review ?? [];
    const used = new Set(current.map((t) => t.label));
    let label = `Type ${String.fromCharCode(65 + current.length)}`;
    if (used.has(label)) label = `Type ${current.length + 1}`;
    editReview([...current, manualTypeReview(label, typeSpecs[current.length] ?? null, specs)]);
  }

  function applyReview() {
    if (previewGroups.length === 0 || alreadyApplied) return;
    applyLayout(previewGroups, scope, planLayout?.facility);
    setAppliedKey(reviewKey);
    if (planLayout) {
      setTab("floorplan");
      toast.success("Floor plan, rack orientation, specs and beam elevations updated");
    } else {
      setTab("bom");
      toast.success(
        scope === "replace"
          ? "Digitized rows replaced the rack groups — quantities in BOM"
          : "Digitized rows added as new groups — quantities in BOM",
      );
    }
  }

  const totalBayFaces = review?.reduce((sum, type) => sum + bayFacesOf(type.rows), 0) ?? 0;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6 custom-scroll">
      <div className="mx-auto w-full max-w-3xl space-y-6">
        <div className="text-center">
          <h2 className="text-xl font-semibold tracking-tight">Rack spec digitizer</h2>
          <p className="mx-auto mt-2 max-w-lg text-sm text-muted">
            Upload a PDF, photo, or spec sheet. Frame height, beam elevations, rows, and
            bays per row are read on this device (nothing is uploaded), with component
            quantities previewed before anything is applied.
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
                {busy && !specs ? (
                  <p className="inline-flex items-center gap-2 text-sm text-muted">
                    <LoaderCircle className="size-4 animate-spin" /> Reading elevations and beam
                    marks…
                  </p>
                ) : error ? (
                  <p className="text-sm text-danger">{error}</p>
                ) : specs ? (
                  <>
                    {summary ? <p className="text-sm text-accent">{summary}</p> : null}
                    {source ? (
                      <p className="font-mono text-[10px] uppercase tracking-wider text-muted">
                        Source: {source} · review before applying
                      </p>
                    ) : null}
                    <SpecRows specs={specs} />
                    <div className="grid grid-cols-3 gap-2">
                      {(
                        [
                          ["Frame H (in)", "uprightHeight"],
                          ["Beam L (in)", "beamLength"],
                          ["Depth (in)", "uprightDepth"],
                        ] as const
                      ).map(([label, key]) => (
                        <label key={key} className="text-[11px] text-muted">
                          {label}
                          <input
                            type="number"
                            inputMode="numeric"
                            className="mt-1 h-11 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground"
                            value={specs[key] ?? ""}
                            onChange={(e) =>
                              setSpecs({
                                ...specs,
                                [key]: e.target.value ? Number(e.target.value) : undefined,
                              })
                            }
                          />
                        </label>
                      ))}
                    </div>
                    <label className="block text-[11px] text-muted">
                      Beam elevations (in, comma separated)
                      <LevelsInput
                        levels={(specs.beamLevels ?? []).map((l) => l.height)}
                        onChange={(levels) =>
                          setSpecs({ ...specs, beamLevels: levels.map((height) => ({ height })) })
                        }
                      />
                    </label>
                    {measurements.length > 0 ? (
                      <p className="font-mono text-[11px] leading-relaxed text-muted">
                        Dimensions read:{" "}
                        {measurements
                          .slice(0, 14)
                          .map((m) => m.raw + (m.label ? ` ${m.label}` : ""))
                          .join(" · ")}
                      </p>
                    ) : null}
                  </>
                ) : null}
                {specWarning ? <p className="text-sm text-muted">{specWarning}</p> : null}
              </div>
            </div>
          </div>
        ) : null}

        {preview && !busy && !detection && review === null && !error ? (
          <div className="space-y-3 rounded-xl border border-border bg-surface p-4">
            <h3 className="text-sm font-semibold">Rows &amp; bays</h3>
            <p className="text-sm text-muted">
              No colored row ladders were found on this sheet, so rows and bays could not
              be counted automatically. Add them by hand and the component quantities
              will preview before applying.
            </p>
            <Button type="button" variant="secondary" onClick={addManualType}>
              <Plus className="size-4" /> Add rows manually
            </Button>
          </div>
        ) : null}

        {review !== null ? (
          <div className="space-y-4 rounded-xl border border-border bg-surface p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-sm font-semibold">Rows &amp; bays by type</h3>
              <span className="font-mono text-[11px] text-muted">{totalBayFaces} bay faces total</span>
            </div>
            {detection ? (
              <p className="text-sm text-muted">
                Detected {detection.faces} row faces · {detection.bayFaces} bay faces ·{" "}
                {detection.confidence} confidence. Check the counts and edit any number
                before applying — nothing is applied yet.
              </p>
            ) : (
              <p className="text-sm text-muted">
                Enter rows and bays by type. Quantities preview below before applying.
              </p>
            )}
            {planLayout ? (
              <p className="text-xs font-semibold text-accent">
                Building from drawing: {formatPlanLength(planLayout.facility.widthFt)} ×{" "}
                {formatPlanLength(planLayout.facility.lengthFt)} · racks placed at the drawing&apos;s
                positions and orientation.
              </p>
            ) : null}
            {planWarning ? (
              <p className="rounded-md border border-danger/50 bg-danger/10 px-3 py-2 text-sm font-semibold text-danger">
                {planWarning}
              </p>
            ) : null}
            {detection?.notes.map((note) => (
              <p key={note} className="text-xs text-muted">
                {note}
              </p>
            ))}

            {review.map((type, typeIndex) => (
              <div key={typeIndex} className="space-y-3 rounded-lg border border-border p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    aria-label="Type label"
                    className="h-11 w-28 rounded-md border border-border bg-background px-2 text-sm font-semibold text-foreground"
                    value={type.label}
                    onChange={(e) =>
                      editReview(review.map((t, i) => (i === typeIndex ? { ...t, label: e.target.value } : t)))
                    }
                  />
                  <select
                    aria-label={`${type.label} manufacturer`}
                    className="h-11 min-w-36 flex-1 rounded-md border border-border bg-background px-2 text-sm text-foreground"
                    value={
                      type.manufacturer && MANUFACTURERS.some((m) => m.value === type.manufacturer)
                        ? type.manufacturer
                        : ""
                    }
                    onChange={(e) =>
                      editReview(
                        review.map((t, i) =>
                          i === typeIndex ? { ...t, manufacturer: e.target.value || undefined } : t,
                        ),
                      )
                    }
                  >
                    <option value="">Manufacturer: from active group</option>
                    {MANUFACTURERS.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                  <span className="font-mono text-[11px] text-muted">{bayFacesOf(type.rows)} bay faces</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove ${type.label}`}
                    onClick={() => editReview(review.filter((_, i) => i !== typeIndex))}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </div>

                {(() => {
                  const inherited = [
                    !type.manufacturer && template ? `manufacturer (${template.manufacturer})` : null,
                    type.frameHeightIn == null && template ? `frame height (${template.uprightHeight}")` : null,
                    type.beamLengthIn == null && template ? `beam length (${template.beamLength}")` : null,
                    type.frameDepthIn == null && template ? `depth (${template.uprightDepth}")` : null,
                    type.beamLevelsIn.length === 0 && template
                      ? `beam levels (${template.beamLevels.map((l) => l.height).join(", ")}")`
                      : null,
                  ].filter(Boolean);
                  return inherited.length > 0 ? (
                    <p className="text-xs font-semibold text-danger">
                      Not read from the sheet — will inherit the active group:{" "}
                      {inherited.join(", ")}. Set {type.label} values below before applying.
                    </p>
                  ) : null;
                })()}
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      ["Frame H (in)", "frameHeightIn"],
                      ["Beam L (in)", "beamLengthIn"],
                      ["Depth (in)", "frameDepthIn"],
                    ] as const
                  ).map(([label, key]) => (
                    <label key={key} className="text-[11px] text-muted">
                      {label}
                      <input
                        type="number"
                        inputMode="numeric"
                        className="mt-1 h-11 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground"
                        value={type[key] ?? ""}
                        placeholder={
                          template
                            ? String(
                                key === "frameHeightIn"
                                  ? template.uprightHeight
                                  : key === "beamLengthIn"
                                    ? template.beamLength
                                    : template.uprightDepth,
                              )
                            : ""
                        }
                        onChange={(e) =>
                          editReview(
                            review.map((t, i) =>
                              i === typeIndex
                                ? { ...t, [key]: e.target.value ? Number(e.target.value) : undefined }
                                : t,
                            ),
                          )
                        }
                      />
                    </label>
                  ))}
                </div>
                <label className="block text-[11px] text-muted">
                  Beam elevations for {type.label} (in, comma separated)
                  <LevelsInput
                    levels={type.beamLevelsIn}
                    onChange={(levels) =>
                      editReview(review.map((t, i) => (i === typeIndex ? { ...t, beamLevelsIn: levels } : t)))
                    }
                  />
                </label>

                <div className="space-y-2">
                  {type.rows.map((row, rowIndex) => (
                    <div key={rowIndex} className="space-y-2 rounded-md border border-border/70 p-2">
                      <div className="flex items-center gap-2">
                        <div className="flex flex-1 overflow-hidden rounded-md border border-border">
                          {(
                            [
                              [false, "Single row"],
                              [true, "Double row"],
                            ] as const
                          ).map(([value, label]) => (
                            <button
                              key={label}
                              type="button"
                              aria-pressed={row.double === value}
                              className={`h-11 flex-1 text-sm ${
                                row.double === value
                                  ? "bg-accent text-accent-foreground"
                                  : "bg-background text-muted"
                              }`}
                              onClick={() =>
                                editReview(
                                  review.map((t, i) =>
                                    i === typeIndex
                                      ? {
                                          ...t,
                                          rows: t.rows.map((r, j) =>
                                            j === rowIndex ? { ...r, double: value } : r,
                                          ),
                                        }
                                      : t,
                                  ),
                                )
                              }
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`Remove ${type.label} ${row.double ? "double" : "single"} row entry`}
                          onClick={() =>
                            editReview(
                              review.map((t, i) =>
                                i === typeIndex
                                  ? { ...t, rows: t.rows.filter((_, j) => j !== rowIndex) }
                                  : t,
                              ),
                            )
                          }
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                        <Stepper
                          label="Rows"
                          value={row.count}
                          min={1}
                          max={200}
                          onChange={(count) =>
                            editReview(
                              review.map((t, i) =>
                                i === typeIndex
                                  ? { ...t, rows: t.rows.map((r, j) => (j === rowIndex ? { ...r, count } : r)) }
                                  : t,
                              ),
                            )
                          }
                        />
                        <Stepper
                          label="Bays"
                          value={row.bays}
                          min={1}
                          max={60}
                          onChange={(bays) =>
                            editReview(
                              review.map((t, i) =>
                                i === typeIndex
                                  ? { ...t, rows: t.rows.map((r, j) => (j === rowIndex ? { ...r, bays } : r)) }
                                  : t,
                              ),
                            )
                          }
                        />
                      </div>
                      <p className="font-mono text-[11px] text-muted">
                        {row.count} {row.double ? "double" : "single"} row{row.count === 1 ? "" : "s"} ×{" "}
                        {row.bays} bays{row.double ? " × 2 faces" : ""} ={" "}
                        {row.count * row.bays * (row.double ? 2 : 1)} bay faces
                      </p>
                    </div>
                  ))}
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() =>
                      editReview(
                        review.map((t, i) =>
                          i === typeIndex
                            ? { ...t, rows: [...t.rows, { double: false, bays: 5, count: 1 }] }
                            : t,
                        ),
                      )
                    }
                  >
                    <Plus className="size-4" /> Add row entry for {type.label}
                  </Button>
                </div>
              </div>
            ))}

            <Button type="button" variant="secondary" onClick={addManualType}>
              <Plus className="size-4" /> Add another type
            </Button>

            {quantities ? (
              <div className="space-y-3 rounded-lg border border-border p-3">
                <h4 className="text-sm font-semibold">Component quantities preview (digitized rows only)</h4>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-1 font-mono text-xs sm:grid-cols-4">
                  {(
                    [
                      ["Upright frames", quantities.totals.uprightFrames],
                      ["Beams", quantities.totals.beams],
                      ["Decking", quantities.totals.decking],
                      ["Row spacers", quantities.totals.rowSpacers],
                      ["Anchors", quantities.totals.anchors],
                      ["Column protectors", quantities.totals.columnProtectors],
                      ["End protectors", quantities.totals.endProtectors],
                      ["Bay faces", totalBayFaces],
                    ] as const
                  ).map(([label, value]) => (
                    <div key={label} className="flex items-baseline justify-between gap-2">
                      <dt className="text-muted">{label}</dt>
                      <dd className="text-foreground">{value.toLocaleString()}</dd>
                    </div>
                  ))}
                </dl>
                <ul className="space-y-1 text-xs">
                  {quantities.lines.map((line, index) => (
                    <li key={`${line.groupId}-${line.partKey}-${index}`} className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0">
                        <span className="font-semibold text-accent">{line.type}</span>{" "}
                        <span className="text-muted">
                          ({line.groupName}) {line.description}
                        </span>
                      </span>
                      <span className="shrink-0 font-mono text-foreground">× {line.qty.toLocaleString()}</span>
                    </li>
                  ))}
                </ul>
                <p className="font-mono text-xs text-muted">
                  Digitized rows estimate: {money(quantities.digitizedTotal)}
                  {resultingTotal !== null ? (
                    <>
                      {" "}· BOM total after applying ({scope === "replace" ? "replacing" : "adding to"} current
                      groups): {money(resultingTotal)}
                    </>
                  ) : null}
                </p>
                <p className="text-xs text-muted">
                  Decking, protectors, spacer length, beam face, and pricing come from the
                  active group ({template?.name}); frame, beam, depth, and levels come from
                  the sheet values above.
                </p>
              </div>
            ) : (
              <p className="text-sm text-muted">Add at least one type with a row entry to preview quantities.</p>
            )}

            <div className="space-y-2">
              <span className="text-[11px] text-muted">
                Apply scope
                {planLayout
                  ? " — the drawing's building applies in both scopes, since the rows were placed against it"
                  : ""}
              </span>
              <div className="flex overflow-hidden rounded-md border border-border">
                <button
                  type="button"
                  aria-pressed={scope === "add"}
                  className={`min-h-11 flex-1 px-2 py-2 text-sm ${
                    scope === "add" ? "bg-accent text-accent-foreground" : "bg-background text-muted"
                  }`}
                  onClick={() => {
                    setScope("add");
                  }}
                >
                  Add as new groups — keep {groups.length} current group{groups.length === 1 ? "" : "s"}
                </button>
                <button
                  type="button"
                  aria-pressed={scope === "replace"}
                  className={`min-h-11 flex-1 px-2 py-2 text-sm ${
                    scope === "replace" ? "bg-accent text-accent-foreground" : "bg-background text-muted"
                  }`}
                  onClick={() => {
                    setScope("replace");
                  }}
                >
                  Replace {groups.length} current rack group{groups.length === 1 ? "" : "s"}
                </button>
              </div>
              <Button
                type="button"
                className="w-full"
                disabled={previewGroups.length === 0 || alreadyApplied}
                onClick={applyReview}
              >
                <Check className="size-4" />
                {alreadyApplied
                  ? "Applied — edit counts to apply again"
                  : scope === "replace"
                    ? "Apply to floor plan — replace current racks"
                    : "Apply to floor plan — add as new groups"}
              </Button>
              {specs ? (
                <Button
                  type="button"
                  variant="secondary"
                  className="w-full"
                  onClick={() => {
                    applySpecs(specs);
                    setTab("elevation");
                    toast.success("Specs applied to the active group only");
                  }}
                >
                  Apply specs to active group only (no rows)
                </Button>
              ) : null}
            </div>
          </div>
        ) : specs && !busy ? (
          <Button
            type="button"
            className="w-full"
            onClick={() => {
              applySpecs(specs);
              setTab("elevation");
              toast.success("Applied to the active group");
            }}
          >
            <Check className="size-4" /> Apply to active group
          </Button>
        ) : null}
      </div>

      {review !== null && !busy && !error ? (
        <div className="sticky bottom-0 z-20 -mx-4 -mb-4 mt-4 border-t border-border bg-surface/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:-mb-6 sm:px-6">
          <div className="mx-auto flex max-w-3xl flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-muted">
              {planWarning
                ? `⚠ ${planWarning}`
                : planLayout
                  ? `Building ${formatPlanLength(planLayout.facility.widthFt)} × ${formatPlanLength(planLayout.facility.lengthFt)} · ${totalBayFaces} bay faces · applies to floor plan, racks, specs and levels`
                  : `${totalBayFaces} bay faces · applies digitized rows and specs`}
            </p>
            <Button
              type="button"
              className="h-12 w-full sm:w-auto sm:shrink-0"
              disabled={previewGroups.length === 0 || alreadyApplied}
              onClick={applyReview}
            >
              <Check className="size-4" />
              {alreadyApplied
                ? "Applied — edit counts to apply again"
                : scope === "replace"
                  ? "Apply to floor plan — replace current racks"
                  : "Apply to floor plan — add as new groups"}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
