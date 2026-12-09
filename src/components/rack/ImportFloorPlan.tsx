import * as Dialog from "@radix-ui/react-dialog";
import { Upload, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/input";
import { computeBom } from "@/lib/rack/bom";
import { designFromPlan, designFromProject } from "@/lib/rack/import/apply";
import { traceRasterPlan } from "@/lib/rack/import/auto-trace";
import { interpretDrawing, specKey } from "@/lib/rack/import/detect";
import { applySpecsToGroups, type SpecDocument } from "@/lib/rack/import/documents";
import { segmentsOfPaths, snapToGuides, suggestOutline } from "@/lib/rack/import/image-outline";
import { recognizePlanText } from "@/lib/rack/import/ocr";
import { parseFloorPlanFile } from "@/lib/rack/import/parse";
import { parseElevationList } from "@/lib/rack/import/specs";
import type {
  DrawingSource,
  InterpretedPlan,
  InterpretedRack,
  ProjectPayload,
  SrcPath,
  SrcPoint,
} from "@/lib/rack/import/types";
import { formatPlanLength, parsePlanLength, planDistance } from "@/lib/rack/plan-draw";
import { addProjectDocument, loadProjectLibrary, saveProjectLibrary } from "@/lib/rack/projects";
import { useRackStore } from "@/lib/rack/store";
import { SpecSheets } from "@/components/rack/SpecSheets";
import type { ConfigGroup, PlanPoint } from "@/lib/rack/types";

const UNITS = [
  { id: "in", label: "Inches", feet: 1 / 12 },
  { id: "ft", label: "Feet", feet: 1 },
  { id: "mm", label: "Millimeters", feet: 1 / 304.8 },
  { id: "m", label: "Meters", feet: 3.280839895013123 },
];

interface RackEdit {
  beamLengthIn: string;
  frameDepthIn: string;
  frameHeightIn: string;
  bays: string;
  multiplicity: string;
  elevations: string;
}

interface DrawingReview {
  kind: "drawing";
  source: DrawingSource;
  feetPerUnit: number;
  disabledWalls: string[];
  disabledRacks: string[];
  edits: Record<string, RackEdit>;
  traced: SrcPath[];
  trace: SrcPoint[];
  calA: SrcPoint | null;
  calB: SrcPoint | null;
  distance: string;
  distanceUnit: "ft" | "in";
  suggestion: SrcPoint[] | null;
  tool: "calibrate" | "trace";
}

interface ProjectReview {
  kind: "project";
  fileName: string;
  payload: ProjectPayload;
  groups: ConfigGroup[];
  disabledGroups: string[];
  disabledWalls: string[];
}

type ReviewState = DrawingReview | ProjectReview;

export function ImportFloorPlan() {
  const fileRef = useRef<HTMLInputElement>(null);
  const importEpoch = useRackStore((s) => s.importEpoch);
  const [open, setOpen] = useState(false);
  const [reading, setReading] = useState(false);
  const [review, setReview] = useState<ReviewState | null>(null);
  const [mode, setMode] = useState<"replace" | "add">("replace");
  const [documents, setDocuments] = useState<SpecDocument[]>([]);

  useEffect(() => {
    setReview(null);
    setDocuments([]);
    setOpen(false);
    setMode("replace");
  }, [importEpoch]);

  async function onFile(file: File | undefined) {
    if (!file) return;
    setReading(true);
    setOpen(true);
    const parsed = await parseFloorPlanFile(file);
    const source = parsed.ok ? await traceImportedImage(parsed.source) : null;
    setReading(false);
    if (!parsed.ok) {
      setOpen(false);
      toast.error(parsed.error);
      return;
    }
    setMode("replace");
    if (!source || source.kind === "project") {
      if (!source || source.kind !== "project") return;
      setReview({
        kind: "project",
        fileName: source.fileName,
        payload: source.payload,
        groups: source.payload.groups.map((group) => ({ ...group })),
        disabledGroups: [],
        disabledWalls: [],
      });
      return;
    }
    setReview({
      kind: "drawing",
      source,
      feetPerUnit: source.feetPerUnit,
      disabledWalls: [],
      disabledRacks: [],
      edits: {},
      traced: [],
      trace: [],
      calA: null,
      calB: null,
      distance: "",
      distanceUnit: "ft",
      suggestion: null,
      tool: source.needsScale ? "calibrate" : "trace",
    });
  }

  return (
    <>
      <input
        ref={fileRef}
        type="file"
        accept=".dxf,.pdf,.png,.jpg,.jpeg,.webp,.heic,.heif,.json,application/pdf,application/json,image/png,image/jpeg,image/webp,image/heic,image/heif,image/*"
        className="hidden"
        onChange={(event) => {
          void onFile(event.target.files?.[0]);
          event.target.value = "";
        }}
      />
      <Button
        type="button"
        variant="secondary"
        size="lg"
        className="px-2.5"
        aria-label="Import floor plan"
        title="Import floor plan"
        onClick={() => fileRef.current?.click()}
      >
        <Upload className="size-4" />
        <span className="hidden lg:inline">Import</span>
      </Button>
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-background/70" />
          <Dialog.Content className="fixed inset-2 z-50 flex max-h-[calc(100%-1rem)] flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-2xl sm:inset-auto sm:left-1/2 sm:top-1/2 sm:max-h-[min(92vh,48rem)] sm:w-[min(100%-2rem,56rem)] sm:-translate-x-1/2 sm:-translate-y-1/2">
            <div className="flex items-start justify-between gap-3 border-b border-border px-4 py-3">
              <div>
                <Dialog.Title className="text-sm font-semibold">Import floor plan</Dialog.Title>
                <Dialog.Description className="mt-1 text-xs text-muted">
                  Nothing is added until you apply. DWG files need to be exported to DXF first.
                </Dialog.Description>
              </div>
              <Dialog.Close className="inline-flex size-11 items-center justify-center rounded-md text-muted hover:bg-surface-elevated hover:text-foreground">
                <X className="size-4" />
              </Dialog.Close>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-4 custom-scroll">
              {reading ? (
                <p className="text-sm text-muted">
                  Reading the file and looking for walls and measurements…
                </p>
              ) : review?.kind === "drawing" ? (
                <DrawingBody review={review} onChange={setReview} />
              ) : review?.kind === "project" ? (
                <ProjectBody review={review} onChange={setReview} />
              ) : (
                <p className="text-sm text-muted">Choose a DXF, PDF, image, or layout file.</p>
              )}
            </div>
            {review ? (
              <div className="border-t border-border px-4 py-3">
                <SpecSheets
                  documents={documents}
                  onChange={setDocuments}
                  onApply={(document) => {
                    const state = useRackStore.getState();
                    const groups = applySpecsToGroups(state.groups, document.spec);
                    if (groups === state.groups) {
                      toast.error("No rack matched that sheet. Check the beam or upright size.");
                      return;
                    }
                    state.applyImportedLayout({
                      facility: state.facility,
                      groups,
                      safetyElements: state.safetyElements,
                      buildingFeatures: state.buildingFeatures,
                      manualBomLines: state.manualBomLines,
                    });
                    rememberDocuments([document]);
                    toast.success("Spec sheet applied to the matching racks");
                  }}
                />
              </div>
            ) : null}
            <footer className="flex flex-col gap-2 border-t border-border p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  className="h-11 flex-1 sm:flex-none"
                  onClick={() => fileRef.current?.click()}
                >
                  Choose file
                </Button>
                <ModeSwitch mode={mode} onChange={setMode} />
              </div>
              <div className="flex gap-2">
                <Dialog.Close asChild>
                  <Button type="button" variant="ghost" className="h-11 flex-1 sm:flex-none">
                    Cancel
                  </Button>
                </Dialog.Close>
                <Button
                  type="button"
                  className="h-11 flex-1 sm:flex-none"
                  disabled={!review || reading}
                  onClick={() => {
                    if (!review) return;
                    const error = applyReview(review, mode, documents);
                    if (!error) rememberDocuments(documents);
                    if (error) {
                      toast.error(error);
                      return;
                    }
                    setOpen(false);
                    toast.success(mode === "add" ? "Added to the layout" : "Layout replaced");
                  }}
                >
                  Apply
                </Button>
              </div>
            </footer>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}

function ModeSwitch({
  mode,
  onChange,
}: {
  mode: "replace" | "add";
  onChange: (mode: "replace" | "add") => void;
}) {
  return (
    <div className="flex h-11 rounded-md border border-border p-0.5">
      {(["replace", "add"] as const).map((value) => (
        <button
          key={value}
          type="button"
          className={`rounded-sm px-3 text-sm font-semibold ${mode === value ? "bg-accent text-accent-foreground" : "text-muted"}`}
          onClick={() => onChange(value)}
        >
          {value === "replace" ? "Replace" : "Add"}
        </button>
      ))}
    </div>
  );
}

function DrawingBody({
  review,
  onChange,
}: {
  review: DrawingReview;
  onChange: (next: DrawingReview) => void;
}) {
  const source = useMemo<DrawingSource>(
    () => ({
      ...review.source,
      paths: [...review.source.paths, ...review.traced],
      feetPerUnit: review.feetPerUnit,
    }),
    [review.source, review.traced, review.feetPerUnit],
  );
  const plan = useMemo(
    () => interpretDrawing(source, review.feetPerUnit),
    [source, review.feetPerUnit],
  );
  const disabledWalls = new Set(review.disabledWalls);
  const disabledRacks = new Set(review.disabledRacks);
  const bomText = useMemo(() => bomSummary(plan, review, source), [plan, review, source]);
  const groups = groupRacks(plan.racks);

  function patch(partial: Partial<DrawingReview>) {
    onChange({ ...review, ...partial });
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <div className="space-y-3">
        <ReviewCanvas
          plan={plan}
          source={source}
          review={review}
          onPoint={(point) => {
            if (review.source.kind !== "image" && !review.source.image) return;
            if (review.tool === "calibrate") {
              if (!review.calA || review.calB) patch({ calA: point, calB: null });
              else patch({ calB: point });
              return;
            }
            const tolerance = Math.max(18, (review.source.image?.widthPx ?? 400) * 0.02);
            const snapped = snapToGuides(point, segmentsOfPaths(review.source.paths), tolerance);
            patch({ trace: [...review.trace, snapped] });
          }}
        />
        <p className="text-sm">
          <span className="font-semibold">{review.source.fileName}</span>
          <span className="text-muted"> · {review.source.unitName}</span>
        </p>
        {plan.feetPerUnit > 0 ? (
          <p className="text-sm font-semibold">
            Overall {formatPlanLength(plan.widthFt)} × {formatPlanLength(plan.lengthFt)}
          </p>
        ) : (
          <p className="text-sm text-muted">Set a scale to measure the walls.</p>
        )}
        {review.source.kind === "pdf" ? <PdfScale review={review} onChange={patch} /> : null}
        {review.source.kind === "dxf" ? <DxfScale review={review} onChange={patch} /> : null}
        {review.source.image ? <ImageTools review={review} onChange={patch} /> : null}
        {review.source.paths.some((path) => /wall/i.test(path.layer)) ? (
          <p className="text-xs text-muted">
            Walls were traced from the drawing
            {review.source.scaleNote ? ` and scaled from “${review.source.scaleNote}”` : ""}.
            Uncheck a wall below if it should not be imported.
          </p>
        ) : null}
        {plan.warnings.map((warning) => (
          <p key={warning} className="text-xs text-warn">
            {warning}
          </p>
        ))}
        <p className="text-xs text-muted">{bomText}</p>
      </div>
      <div className="space-y-4">
        <section>
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">Walls</h2>
          {plan.walls.length === 0 && review.source.image ? (
            <p className="mb-2 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-sm text-foreground">
              {review.source.paths.length === 0
                ? "No walls were detected in this image. Choose Trace wall, then tap along the walls on the photo."
                : "Walls were traced, but they are not measured yet. Set a scale from two points to see their lengths, or keep tapping to add a wall."}
            </p>
          ) : null}
          {plan.walls.length === 0 && !review.source.image ? (
            <p className="text-sm text-muted">No walls yet.</p>
          ) : plan.walls.length === 0 ? null : (
            <ul className="space-y-1">
              {plan.walls.map((wall) => (
                <li key={wall.id}>
                  <CheckRow
                    checked={!disabledWalls.has(wall.id)}
                    label={wall.role === "exterior" ? "Exterior" : "Interior"}
                    detail={wall.lengthsFt.map((length) => formatPlanLength(length)).join(" · ")}
                    onChange={(checked) =>
                      patch({
                        disabledWalls: toggleId(review.disabledWalls, wall.id, checked),
                      })
                    }
                  />
                </li>
              ))}
            </ul>
          )}
        </section>
        <section>
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">
            Racks by spec
          </h2>
          {groups.length === 0 ? (
            <p className="text-sm text-muted">No racks detected.</p>
          ) : (
            <ul className="space-y-3">
              {groups.map((racks) => (
                <RackGroup
                  key={specKey(racks[0])}
                  racks={racks}
                  disabled={disabledRacks}
                  edits={review.edits}
                  onToggle={(id, checked) =>
                    patch({ disabledRacks: toggleId(review.disabledRacks, id, checked) })
                  }
                  onEdit={(edit) => {
                    const edits = { ...review.edits };
                    for (const rack of racks) edits[rack.id] = edit;
                    patch({ edits });
                  }}
                />
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

function PdfScale({
  review,
  onChange,
}: {
  review: DrawingReview;
  onChange: (partial: Partial<DrawingReview>) => void;
}) {
  const feetPerInch = review.feetPerUnit * 72;
  return (
    <label className="block text-sm">
      <span className="mb-1 block text-xs font-semibold text-muted">
        Paper scale {review.source.scaleNote ? `· found “${review.source.scaleNote}”` : ""}
      </span>
      <span className="flex items-center gap-2">
        <span className="shrink-0">1 inch =</span>
        <Input
          className="h-11"
          inputMode="decimal"
          value={Number.isFinite(feetPerInch) ? String(Math.round(feetPerInch * 1000) / 1000) : ""}
          onChange={(event) => {
            const next = Number(event.target.value);
            if (next > 0) onChange({ feetPerUnit: next / 72 });
          }}
        />
        <span className="shrink-0">feet</span>
      </span>
    </label>
  );
}

function DxfScale({
  review,
  onChange,
}: {
  review: DrawingReview;
  onChange: (partial: Partial<DrawingReview>) => void;
}) {
  const selected = UNITS.reduce((best, unit) =>
    Math.abs(unit.feet - review.feetPerUnit) < Math.abs(best.feet - review.feetPerUnit)
      ? unit
      : best,
  );
  return (
    <label className="block text-sm">
      <span className="mb-1 block text-xs font-semibold text-muted">Drawing units</span>
      <NativeSelect
        className="h-11"
        value={selected.id}
        onChange={(event) => {
          const unit = UNITS.find((item) => item.id === event.target.value);
          if (unit) onChange({ feetPerUnit: unit.feet });
        }}
      >
        {UNITS.map((unit) => (
          <option key={unit.id} value={unit.id}>
            {unit.label}
          </option>
        ))}
      </NativeSelect>
    </label>
  );
}

function ImageTools({
  review,
  onChange,
}: {
  review: DrawingReview;
  onChange: (partial: Partial<DrawingReview>) => void;
}) {
  const image = review.source.image;
  if (!image) return null;
  return (
    <div className="space-y-2 rounded-lg border border-border p-3">
      <div className="flex gap-2">
        <Button
          type="button"
          variant={review.tool === "calibrate" ? "default" : "secondary"}
          className="h-11 flex-1"
          onClick={() => onChange({ tool: "calibrate" })}
        >
          Set scale
        </Button>
        <Button
          type="button"
          variant={review.tool === "trace" ? "default" : "secondary"}
          className="h-11 flex-1"
          onClick={() => onChange({ tool: "trace" })}
        >
          Trace wall
        </Button>
      </div>
      {review.trace.length >= 2 ? (
        <p className="text-sm font-semibold">
          {review.feetPerUnit > 0
            ? `This wall ${formatPlanLength(
                Math.hypot(
                  review.trace[review.trace.length - 1].x - review.trace[review.trace.length - 2].x,
                  review.trace[review.trace.length - 1].y - review.trace[review.trace.length - 2].y,
                ) * review.feetPerUnit,
              )}`
            : "Set a scale to see this wall’s length."}
        </p>
      ) : null}
      {review.tool === "calibrate" ? (
        <>
          {review.source.paths.length > 0 ? (
        <p className="text-xs text-muted">
          Walls were traced from the photo. Use these tools only if a length or a wall is wrong.
        </p>
      ) : null}
      <p className="text-xs text-muted">
            {review.calA && !review.calB
              ? "Tap the second point of a known distance."
              : "Tap two points that you know the real distance between."}
          </p>
          <div className="flex gap-2">
            <Input
              className="h-11"
              inputMode="decimal"
              placeholder={`24' 6" or 294"`}
              aria-label="Known distance"
              value={review.distance}
              onChange={(event) => onChange({ distance: event.target.value })}
            />
            <NativeSelect
              className="h-11 w-24 shrink-0"
              aria-label="Distance unit"
              value={review.distanceUnit}
              onChange={(event) =>
                onChange({ distanceUnit: event.target.value === "in" ? "in" : "ft" })
              }
            >
              <option value="ft">feet</option>
              <option value="in">inches</option>
            </NativeSelect>
          </div>
          <Button
            type="button"
            variant="secondary"
            className="h-11 w-full"
            onClick={() => {
              if (!review.calA || !review.calB) {
                toast.error("Tap two points on the image first.");
                return;
              }
              const pixels = Math.hypot(
                review.calB.x - review.calA.x,
                review.calB.y - review.calA.y,
              );
              const feet = knownDistanceFeet(review.distance, review.distanceUnit);
              if (feet == null || pixels < 2) {
                toast.error("Enter the real distance between those points.");
                return;
              }
              onChange({ feetPerUnit: feet / pixels });
              toast.success("Scale set");
            }}
          >
            Use this scale
          </Button>
        </>
      ) : (
        <div className="flex gap-2">
          <Button
            type="button"
            variant="secondary"
            className="h-11 flex-1"
            disabled={review.trace.length === 0}
            onClick={() => onChange({ trace: review.trace.slice(0, -1) })}
          >
            Undo point
          </Button>
          <Button
            type="button"
            className="h-11 flex-1"
            disabled={review.trace.length < 2}
            onClick={() =>
              onChange({
                traced: [
                  ...review.traced,
                  { layer: "WALL", points: review.trace, closed: review.trace.length >= 3 },
                ],
                trace: [],
              })
            }
          >
            Finish wall
          </Button>
        </div>
      )}
      <Button
        type="button"
        variant="secondary"
        className="h-11 w-full"
        onClick={() => {
          void suggestImageOutline(image.dataUrl).then((corners) => {
            if (!corners) {
              toast.error("No clear rectangle in that image. Trace the walls instead.");
              return;
            }
            onChange({ suggestion: corners });
            toast.success("Suggested an outline. Accept it if it matches the building.");
          });
        }}
      >
        Suggest outline
      </Button>
      {review.suggestion ? (
        <Button
          type="button"
          className="h-11 w-full"
          onClick={() =>
            onChange({
              traced: [
                ...review.traced,
                { layer: "WALL", points: review.suggestion ?? [], closed: true },
              ],
              suggestion: null,
            })
          }
        >
          Accept suggested outline
        </Button>
      ) : null}
    </div>
  );
}

function RackGroup({
  racks,
  disabled,
  edits,
  onToggle,
  onEdit,
}: {
  racks: InterpretedRack[];
  disabled: Set<string>;
  edits: Record<string, RackEdit>;
  onToggle: (id: string, checked: boolean) => void;
  onEdit: (edit: RackEdit) => void;
}) {
  const sample = racks[0];
  const edit = edits[sample.id] ?? editFromRack(sample);
  const enabled = racks.filter((rack) => !disabled.has(rack.id)).length;
  return (
    <li className="rounded-lg border border-border p-3">
      <p className="mb-2 text-sm font-semibold">
        {enabled} of {racks.length} · {edit.bays} bays · {edit.beamLengthIn}" beam
      </p>
      <div className="mb-2 grid grid-cols-2 gap-2">
        <NumberField
          label="Beam length (in)"
          value={edit.beamLengthIn}
          onChange={(beamLengthIn) => onEdit({ ...edit, beamLengthIn })}
        />
        <NumberField
          label="Bays"
          value={edit.bays}
          onChange={(bays) => onEdit({ ...edit, bays })}
        />
        <NumberField
          label="Frame depth (in)"
          value={edit.frameDepthIn}
          onChange={(frameDepthIn) => onEdit({ ...edit, frameDepthIn })}
        />
        <NumberField
          label="Frame height (in)"
          value={edit.frameHeightIn}
          onChange={(frameHeightIn) => onEdit({ ...edit, frameHeightIn })}
        />
      </div>
      <label className="mb-2 block text-xs">
        <span className="mb-1 block font-semibold text-muted">Beam elevations (in)</span>
        <Input
          className="h-11"
          value={edit.elevations}
          onChange={(event) => onEdit({ ...edit, elevations: event.target.value })}
        />
      </label>
      <label className="mb-2 block text-xs">
        <span className="mb-1 block font-semibold text-muted">Rows deep</span>
        <NativeSelect
          className="h-11"
          value={edit.multiplicity}
          onChange={(event) => onEdit({ ...edit, multiplicity: event.target.value })}
        >
          <option value="1">Single</option>
          <option value="2">Double back-to-back</option>
          <option value="3">Triple</option>
          <option value="4">Quadruple</option>
        </NativeSelect>
      </label>
      <ul>
        {racks.map((rack, index) => (
          <li key={rack.id}>
            <CheckRow
              checked={!disabled.has(rack.id)}
              label={`Row ${index + 1}`}
              detail={
                rack.assumed.length > 0 ? `Assumed ${rack.assumed.join(", ")}` : "From the drawing"
              }
              onChange={(checked) => onToggle(rack.id, checked)}
            />
          </li>
        ))}
      </ul>
    </li>
  );
}

function ProjectBody({
  review,
  onChange,
}: {
  review: ProjectReview;
  onChange: (next: ProjectReview) => void;
}) {
  const facility = review.payload.facility;
  const outline = facility?.outline ?? null;
  const interior = facility?.interiorWalls ?? [];
  const exteriorLengths =
    outline && outline.length >= 3
      ? edgeLengths(outline, true)
      : facility
        ? [facility.widthFt, facility.lengthFt, facility.widthFt, facility.lengthFt]
        : [];
  return (
    <div className="space-y-4">
      <p className="text-sm">
        <span className="font-semibold">{review.fileName}</span>
        <span className="text-muted"> · layout file</span>
      </p>
      {facility ? (
        <p className="text-sm font-semibold">
          Overall {formatPlanLength(facility.widthFt)} × {formatPlanLength(facility.lengthFt)}
        </p>
      ) : null}
      <section>
        <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">Walls</h2>
        <ul className="space-y-1">
          <li>
            <CheckRow
              checked={!review.disabledWalls.includes("exterior")}
              label="Exterior"
              detail={exteriorLengths.map((length) => formatPlanLength(length)).join(" · ")}
              onChange={(checked) =>
                onChange({
                  ...review,
                  disabledWalls: toggleId(review.disabledWalls, "exterior", checked),
                })
              }
            />
          </li>
          {interior.map((wall) => (
            <li key={wall.id}>
              <CheckRow
                checked={!review.disabledWalls.includes(wall.id)}
                label="Interior"
                detail={edgeLengths(wall.points, false)
                  .map((length) => formatPlanLength(length))
                  .join(" · ")}
                onChange={(checked) =>
                  onChange({
                    ...review,
                    disabledWalls: toggleId(review.disabledWalls, wall.id, checked),
                  })
                }
              />
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">Racks</h2>
        <ul className="space-y-2">
          {review.groups.map((group) => (
            <li key={group.id} className="rounded-lg border border-border p-3">
              <CheckRow
                checked={!review.disabledGroups.includes(group.id)}
                label={group.name || group.id}
                detail={`${group.numRows} rows · ${group.baysPerRow} bays · ${group.beamLength}" beam · ${group.uprightDepth}" × ${group.uprightHeight}" · elev ${group.beamLevels.map((level) => level.height).join(", ")}`}
                onChange={(checked) =>
                  onChange({
                    ...review,
                    disabledGroups: toggleId(review.disabledGroups, group.id, checked),
                  })
                }
              />
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function CheckRow({
  checked,
  label,
  detail,
  onChange,
}: {
  checked: boolean;
  label: string;
  detail: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex min-h-11 items-center gap-3 py-1 text-sm">
      <input
        type="checkbox"
        className="size-5 shrink-0 accent-accent"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="min-w-0">
        <span className="font-semibold">{label}</span>
        <span className="mt-0.5 block text-xs text-muted">{detail}</span>
      </span>
    </label>
  );
}

function NumberField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="block text-xs">
      <span className="mb-1 block font-semibold text-muted">{label}</span>
      <Input
        className="h-11"
        inputMode="decimal"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

function ReviewCanvas({
  plan,
  source,
  review,
  onPoint,
}: {
  plan: InterpretedPlan;
  source: DrawingSource;
  review: DrawingReview;
  onPoint: (point: SrcPoint) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.floor(width * dpr));
    canvas.height = Math.max(1, Math.floor(height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#e8eef4";
    ctx.fillRect(0, 0, width, height);
    const mapper = makeMapper(width, height, source, plan, review);
    let cancelled = false;
    const image = source.image;
    if (image) {
      const picture = new Image();
      picture.onload = () => {
        if (cancelled) return;
        const a = mapper({ x: 0, y: 0 });
        const b = mapper({ x: image.widthPx, y: image.heightPx });
        ctx.drawImage(picture, a.x, a.y, b.x - a.x, b.y - a.y);
        paintVectors(ctx, mapper, plan, review, source);
      };
      picture.src = image.dataUrl;
    }
    paintVectors(ctx, mapper, plan, review, source);
    return () => {
      cancelled = true;
    };
  }, [plan, source, review]);

  return (
    <canvas
      ref={ref}
      className="h-72 w-full touch-none rounded-lg border border-border bg-paper sm:h-80"
      onPointerUp={(event) => {
        if (!source.image) return;
        const canvas = ref.current;
        if (!canvas) return;
        const rect = canvas.getBoundingClientRect();
        const mapper = makeMapper(rect.width, rect.height, source, plan, review);
        onPoint(mapper.invert(event.clientX - rect.left, event.clientY - rect.top));
      }}
    />
  );
}

function paintVectors(
  ctx: CanvasRenderingContext2D,
  mapper: Mapper,
  plan: InterpretedPlan,
  review: DrawingReview,
  source: DrawingSource,
) {
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  if (plan.walls.length === 0) {
    for (const path of source.paths) {
      if (!/wall/i.test(path.layer)) continue;
      strokeChain(ctx, mapper, path.points, path.closed, "#0284c7", 2);
    }
  }
  for (const wall of plan.walls) {
    strokeChain(
      ctx,
      mapper,
      wall.points,
      wall.closed,
      wall.role === "exterior" ? "#0284c7" : "#64748b",
      2,
    );
  }
  if (review.suggestion) {
    ctx.setLineDash([5, 4]);
    strokeChain(ctx, mapper, review.suggestion, true, "#d97706", 2);
    ctx.setLineDash([]);
  }
  if (review.trace.length > 0) strokeChain(ctx, mapper, review.trace, false, "#0284c7", 2);
  for (const rack of plan.racks) {
    const corners = rackCorners(rack);
    strokeChain(ctx, mapper, corners, true, "#2d8a4e", 1.5);
  }
  for (const point of [review.calA, review.calB]) {
    if (!point) continue;
    const at = mapper(point);
    ctx.fillStyle = "#d97706";
    ctx.beginPath();
    ctx.arc(at.x, at.y, 5, 0, Math.PI * 2);
    ctx.fill();
  }
}

function strokeChain(
  ctx: CanvasRenderingContext2D,
  mapper: Mapper,
  points: SrcPoint[],
  closed: boolean,
  color: string,
  width: number,
) {
  if (points.length < 2) return;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  const first = mapper(points[0]);
  ctx.moveTo(first.x, first.y);
  for (let i = 1; i < points.length; i++) {
    const next = mapper(points[i]);
    ctx.lineTo(next.x, next.y);
  }
  if (closed) ctx.closePath();
  ctx.stroke();
}

interface Mapper {
  (point: SrcPoint): { x: number; y: number };
  invert(x: number, y: number): SrcPoint;
}

function makeMapper(
  width: number,
  height: number,
  source: DrawingSource,
  plan: InterpretedPlan,
  review: DrawingReview,
): Mapper {
  const points: SrcPoint[] = [];
  if (source.image) {
    points.push({ x: 0, y: 0 }, { x: source.image.widthPx, y: source.image.heightPx });
  }
  for (const wall of plan.walls) points.push(...wall.points);
  for (const rack of plan.racks) points.push(...rackCorners(rack));
  points.push(...review.trace);
  if (review.suggestion) points.push(...review.suggestion);
  const yOf = (point: SrcPoint) => (source.yUp ? -point.y : point.y);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    maxX = Math.max(maxX, point.x);
    minY = Math.min(minY, yOf(point));
    maxY = Math.max(maxY, yOf(point));
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 1;
    maxY = 1;
  }
  const pad = 12;
  const spanX = Math.max(maxX - minX, 1e-6);
  const spanY = Math.max(maxY - minY, 1e-6);
  const scale = Math.min((width - pad * 2) / spanX, (height - pad * 2) / spanY);
  const ox = (width - spanX * scale) / 2;
  const oy = (height - spanY * scale) / 2;
  const mapper = ((point: SrcPoint) => ({
    x: ox + (point.x - minX) * scale,
    y: oy + (yOf(point) - minY) * scale,
  })) as Mapper;
  mapper.invert = (x: number, y: number) => {
    const sx = minX + (x - ox) / scale;
    const sy = minY + (y - oy) / scale;
    return { x: sx, y: source.yUp ? -sy : sy };
  };
  return mapper;
}

function rackCorners(rack: InterpretedRack): SrcPoint[] {
  const rad = (rack.rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const hx = rack.lengthSrc / 2;
  const hy = rack.depthSrc / 2;
  return [
    [-hx, -hy],
    [hx, -hy],
    [hx, hy],
    [-hx, hy],
  ].map(([lx, ly]) => ({
    x: rack.cx + lx * cos - ly * sin,
    y: rack.cy + lx * sin + ly * cos,
  }));
}

function groupRacks(racks: InterpretedRack[]): InterpretedRack[][] {
  const buckets = new Map<string, InterpretedRack[]>();
  for (const rack of racks) {
    const key = specKey(rack);
    const list = buckets.get(key) ?? [];
    list.push(rack);
    buckets.set(key, list);
  }
  return [...buckets.values()];
}

function editFromRack(rack: InterpretedRack): RackEdit {
  return {
    beamLengthIn: String(rack.beamLengthIn),
    frameDepthIn: String(rack.frameDepthIn),
    frameHeightIn: String(rack.frameHeightIn),
    bays: String(rack.bays),
    multiplicity: String(rack.multiplicity),
    elevations: rack.elevationsIn.join(", "),
  };
}

function toggleId(ids: string[], id: string, checked: boolean): string[] {
  if (checked) return ids.filter((item) => item !== id);
  return ids.includes(id) ? ids : [...ids, id];
}

function edgeLengths(points: PlanPoint[], closed: boolean): number[] {
  const lengths: number[] = [];
  for (let i = 1; i < points.length; i++) lengths.push(planDistance(points[i - 1], points[i]));
  if (closed && points.length > 2) lengths.push(planDistance(points[points.length - 1], points[0]));
  return lengths.filter((length) => length > 0.05);
}

function bomSummary(plan: InterpretedPlan, review: DrawingReview, source: DrawingSource): string {
  if (!(plan.feetPerUnit > 0)) return "The bill of materials updates after the scale is set.";
  const current = useRackStore.getState();
  const applied = designFromPlan(
    plan,
    source,
    {
      facility: current.facility,
      groups: [],
      safetyElements: [],
      buildingFeatures: [],
      manualBomLines: [],
    },
    {
      mode: "replace",
      disabledWallIds: new Set(review.disabledWalls),
      disabledRackIds: new Set(review.disabledRacks),
      rackEdits: editsToSpecs(plan.racks, review.edits),
    },
  );
  if (applied.groups.length === 0)
    return "No racks selected, so the bill of materials does not change.";
  const lines = computeBom(applied.groups).lines;
  const count = (key: string) =>
    lines.filter((line) => line.partKey === key).reduce((sum, line) => sum + line.qty, 0);
  return `${count("upright")} frames · ${count("beam")} beams · ${count("wireDeck")} decking panels · ${count("anchor")} anchors`;
}

function editsToSpecs(racks: InterpretedRack[], edits: Record<string, RackEdit>) {
  const rackEdits: Record<string, Partial<InterpretedRack>> = {};
  for (const rack of racks) {
    const edit = edits[rack.id];
    if (!edit) continue;
    const beamLengthIn = Number(edit.beamLengthIn);
    const frameDepthIn = Number(edit.frameDepthIn);
    const frameHeightIn = Number(edit.frameHeightIn);
    const bays = Math.round(Number(edit.bays));
    const multiplicity = Math.round(Number(edit.multiplicity));
    const elevationsIn = parseElevationList(edit.elevations);
    if (![beamLengthIn, frameDepthIn, frameHeightIn].every((value) => value > 0)) continue;
    if (!(bays >= 1) || multiplicity < 1 || multiplicity > 4) continue;
    rackEdits[rack.id] = {
      beamLengthIn,
      frameDepthIn,
      frameHeightIn,
      bays,
      multiplicity: multiplicity as 1 | 2 | 3 | 4,
      elevationsIn: elevationsIn.length > 0 ? elevationsIn : rack.elevationsIn,
    };
  }
  return rackEdits;
}

function rememberDocuments(documents: SpecDocument[]) {
  if (documents.length === 0) return;
  const projectId = useRackStore.getState().currentProjectId;
  if (!projectId) {
    toast("Create or open a project to keep these spec sheets.");
    return;
  }
  let library = loadProjectLibrary(localStorage);
  for (const document of documents) {
    library = addProjectDocument(library, projectId, document) ?? library;
  }
  if (!saveProjectLibrary(localStorage, library)) {
    toast.error("The spec sheet was applied, but it could not be saved with the project.");
  }
}

function withSpecs<T extends { groups: import("@/lib/rack/types").ConfigGroup[] }>(
  applied: T,
  documents: SpecDocument[],
): T {
  const groups = documents.reduce(
    (current, document) => applySpecsToGroups(current, document.spec),
    applied.groups,
  );
  return { ...applied, groups };
}

function applyReview(
  review: ReviewState,
  mode: "replace" | "add",
  documents: SpecDocument[] = [],
): string | null {
  const current = useRackStore.getState();
  const slice = {
    facility: current.facility,
    groups: current.groups,
    safetyElements: current.safetyElements,
    buildingFeatures: current.buildingFeatures,
    manualBomLines: current.manualBomLines,
  };
  if (review.kind === "project") {
    useRackStore.getState().applyImportedLayout(
      withSpecs(
        designFromProject(
        {
          kind: "project",
          fileName: review.fileName,
          payload: { ...review.payload, groups: review.groups },
        },
        slice,
        {
          mode,
          disabledGroupIds: new Set(review.disabledGroups),
          disabledWallIds: new Set(review.disabledWalls),
        },
      ),
        documents,
      ),
    );
    useRackStore.getState().setTab("floorplan");
    return null;
  }
  if (review.source.kind === "image" && !(review.feetPerUnit > 0)) {
    return "Set a scale from two points before applying.";
  }
  const source: DrawingSource = {
    ...review.source,
    paths: [...review.source.paths, ...review.traced],
    feetPerUnit: review.feetPerUnit,
  };
  const plan = interpretDrawing(source, review.feetPerUnit);
  const edits = editsToSpecs(plan.racks, review.edits);
  for (const rack of plan.racks) {
    if (review.disabledRacks.includes(rack.id)) continue;
    if (review.edits[rack.id] && !edits[rack.id])
      return "Check the rack sizes. Lengths need to be numbers.";
  }
  useRackStore.getState().applyImportedLayout(
    withSpecs(
      designFromPlan(plan, source, slice, {
      mode,
      disabledWallIds: new Set(review.disabledWalls),
      disabledRackIds: new Set(review.disabledRacks),
      rackEdits: edits,
    }),
      documents,
    ),
  );
  useRackStore.getState().setTab("floorplan");
  return null;
}

async function traceImportedImage(source: import("@/lib/rack/import/types").ImportSource) {
  if (source.kind !== "image" || !source.image) return source;
  const pixels = await rasterPixels(source.image.dataUrl, 800);
  const recognized = await recognizePlanText(source.image.dataUrl);
  if (!pixels) {
    return {
      ...source,
      texts: recognized.texts,
      warnings: [...source.warnings, recognized.warning].filter((warning): warning is string =>
        Boolean(warning),
      ),
    };
  }
  const traced = traceRasterPlan(
    pixels.width,
    pixels.height,
    pixels.data,
    recognized.texts,
    pixels.toSource,
  );
  const warnings = [
    ...(traced ? traced.warnings : ["No straight walls were detected. Set a scale and trace them."]),
    recognized.warning,
  ].filter((warning): warning is string => Boolean(warning));
  if (!traced) {
    return { ...source, texts: recognized.texts, warnings };
  }
  return {
    ...source,
    paths: traced.paths,
    texts: recognized.texts,
    feetPerUnit: traced.feetPerUnit || source.feetPerUnit,
    needsScale: traced.needsScale,
    scaleNote: traced.scaleNote,
    warnings,
  };
}

async function rasterPixels(dataUrl: string, max: number) {
  const image = new Image();
  image.src = dataUrl;
  try {
    await image.decode();
  } catch {
    return null;
  }
  const scale = Math.min(1, max / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(image, 0, 0, width, height);
  return { width, height, data: ctx.getImageData(0, 0, width, height).data, toSource: 1 / scale };
}

async function suggestImageOutline(dataUrl: string): Promise<SrcPoint[] | null> {
  const image = new Image();
  image.src = dataUrl;
  try {
    await image.decode();
  } catch {
    return null;
  }
  const max = 240;
  const scale = Math.min(1, max / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(image, 0, 0, width, height);
  const pixels = ctx.getImageData(0, 0, width, height);
  const corners = suggestOutline(width, height, pixels.data);
  if (!corners) return null;
  return corners.map((point) => ({ x: point.x / scale, y: point.y / scale }));
}

/** A bare number follows the feet/inches menu. 24'6", 24 6, and 294" are already a length. */
function knownDistanceFeet(raw: string, unit: "ft" | "in"): number | null {
  const text = raw.trim();
  if (!text) return null;
  if (!/^\d+(?:\.\d+)?$/.test(text)) {
    const parsed = parsePlanLength(text);
    return parsed != null && parsed > 0 ? parsed : null;
  }
  const amount = Number(text);
  if (!(amount > 0)) return null;
  return unit === "in" ? amount / 12 : amount;
}
