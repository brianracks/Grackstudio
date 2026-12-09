import { useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { describeSpec, type SpecDocument } from "@/lib/rack/import/documents";
import { readSpecFile } from "@/lib/rack/import/read-spec";
import type { RackSpec } from "@/lib/rack/import/types";

export function SpecSheets({
  documents,
  onChange,
  onApply,
}: {
  documents: SpecDocument[];
  onChange: (documents: SpecDocument[]) => void;
  onApply: (document: SpecDocument) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);

  async function onFiles(list: FileList | null) {
    if (!list || list.length === 0) return;
    setReading(true);
    const next = [...documents];
    for (const file of list) {
      const parsed = await readSpecFile(file);
      if (!parsed.ok) {
        toast.error(parsed.error);
        continue;
      }
      next.unshift(parsed.document);
      toast.success(
        parsed.document.spec.beamLengthIn || parsed.document.spec.frameHeightIn
          ? `Read sizes from ${parsed.document.name}`
          : `Added ${parsed.document.name}. Fill in any sizes the file did not state.`,
      );
    }
    setReading(false);
    onChange(next);
  }

  function edit(document: SpecDocument, spec: RackSpec) {
    onChange(documents.map((item) => (item.id === document.id ? { ...item, spec } : item)));
  }

  return (
    <section className="space-y-2">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">
          Upright and beam sheets
        </h2>
        <Button
          type="button"
          variant="secondary"
          className="h-11"
          disabled={reading}
          onClick={() => fileRef.current?.click()}
        >
          {reading ? "Reading…" : "Add spec sheet"}
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept=".pdf,.png,.jpg,.jpeg,.csv,.xlsx,.xls,.txt,application/pdf,text/csv,image/*"
          multiple
          className="hidden"
          onChange={(event) => {
            void onFiles(event.target.files);
            event.target.value = "";
          }}
        />
      </div>
      <p className="text-xs text-muted">
        Add a PDF, photo, CSV, or Excel file with upright, beam, or elevation sizes. Photos are
        read in the browser and can miss faint type.
      </p>
      {documents.length === 0 ? (
        <p className="text-sm text-muted">No spec sheets yet.</p>
      ) : (
        <ul className="space-y-3">
          {documents.map((document) => (
            <li key={document.id} className="space-y-2 rounded-lg border border-border p-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">{document.name}</p>
                <p className="text-xs text-muted">{describeSpec(document.spec)}</p>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <NumberField
                  label="Beam length (in)"
                  value={document.spec.beamLengthIn}
                  onChange={(beamLengthIn) => edit(document, { ...document.spec, beamLengthIn })}
                />
                <NumberField
                  label="Beam capacity (lb)"
                  value={document.spec.beamCapacityLb}
                  onChange={(beamCapacityLb) => edit(document, { ...document.spec, beamCapacityLb })}
                />
                <NumberField
                  label="Upright depth (in)"
                  value={document.spec.frameDepthIn}
                  onChange={(frameDepthIn) => edit(document, { ...document.spec, frameDepthIn })}
                />
                <NumberField
                  label="Upright height (in)"
                  value={document.spec.frameHeightIn}
                  onChange={(frameHeightIn) => edit(document, { ...document.spec, frameHeightIn })}
                />
                <NumberField
                  label="Upright capacity (lb)"
                  value={document.spec.uprightCapacityLb}
                  onChange={(uprightCapacityLb) =>
                    edit(document, { ...document.spec, uprightCapacityLb })
                  }
                />
                <label className="col-span-2 block text-xs">
                  <span className="mb-1 block text-muted">Elevation levels (in)</span>
                  <Input
                    className="h-11"
                    value={(document.spec.elevationsIn ?? []).join(", ")}
                    onChange={(event) =>
                      edit(document, {
                        ...document.spec,
                        elevationsIn: event.target.value
                          .split(/[^0-9.]+/)
                          .map(Number)
                          .filter((value) => value > 0),
                      })
                    }
                  />
                </label>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button type="button" className="h-11 flex-1" onClick={() => onApply(document)}>
                  Apply to racks
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  className="h-11 flex-1 text-danger"
                  onClick={() => onChange(documents.filter((item) => item.id !== document.id))}
                >
                  Remove
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function NumberField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number | undefined;
  onChange: (value: number | undefined) => void;
}) {
  return (
    <label className="block text-xs">
      <span className="mb-1 block text-muted">{label}</span>
      <Input
        className="h-11"
        inputMode="decimal"
        value={value ?? ""}
        onChange={(event) => {
          const next = Number(event.target.value);
          onChange(event.target.value.trim() && next > 0 ? next : undefined);
        }}
      />
    </label>
  );
}
