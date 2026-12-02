import { Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import {
  readSavedDesigns,
  writeSavedDesigns,
  type SavedDesignsMap,
} from "@/lib/rack/designs";
import { useRackStore } from "@/lib/rack/store";

export function DesignManager({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const currentName = useRackStore((s) => s.currentDesignName);
  const setCurrentDesignName = useRackStore((s) => s.setCurrentDesignName);
  const getSnapshot = useRackStore((s) => s.getSnapshot);
  const applySnapshot = useRackStore((s) => s.applySnapshot);
  const resetDemo = useRackStore((s) => s.resetDemo);
  const [name, setName] = useState(currentName ?? "");
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (open) setName(currentName ?? "");
  }, [open, currentName]);
  const map = useMemo(() => readSavedDesigns(), [open, tick]);
  const names = Object.keys(map).sort((a, b) => (map[b].savedAt || 0) - (map[a].savedAt || 0));

  function refresh() {
    setTick((n) => n + 1);
  }

  function saveAs() {
    const trimmed = name.trim();
    if (!trimmed) {
      toast.error("Name this design first.");
      return;
    }
    const next: SavedDesignsMap = { ...readSavedDesigns() };
    if (next[trimmed] && trimmed !== currentName) {
      if (!window.confirm(`Overwrite saved design “${trimmed}”?`)) return;
    }
    next[trimmed] = { savedAt: Date.now(), state: getSnapshot() };
    if (!writeSavedDesigns(next)) {
      toast.error("Could not save. Browser storage may be full.");
      return;
    }
    setCurrentDesignName(trimmed);
    refresh();
    toast.success(`Saved “${trimmed}”`);
  }

  function load(designName: string) {
    const entry = readSavedDesigns()[designName];
    if (!entry) {
      toast.error("That design could not be found.");
      return;
    }
    if (!window.confirm(`Load “${designName}”? Unsaved changes will be lost.`)) return;
    applySnapshot(entry.state);
    setCurrentDesignName(designName);
    setName(designName);
    onOpenChange(false);
    toast.success(`Loaded “${designName}”`);
  }

  function remove(designName: string) {
    if (!window.confirm(`Delete “${designName}”? This cannot be undone.`)) return;
    const next = readSavedDesigns();
    delete next[designName];
    writeSavedDesigns(next);
    if (currentName === designName) setCurrentDesignName(null);
    refresh();
  }

  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Saved designs">
      <div className="space-y-4">
        <div>
          <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-accent">
            Save current layout as
          </label>
          <div className="flex gap-2">
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Acme Warehouse – Bay 4"
              onKeyDown={(e) => {
                if (e.key === "Enter") saveAs();
              }}
            />
            <Button onClick={saveAs}>Save</Button>
          </div>
          <button
            type="button"
            className="mt-2 text-[11px] text-muted hover:text-foreground"
            onClick={() => {
              if (!window.confirm("Start a new blank design? Unsaved changes will be lost.")) return;
              resetDemo();
              setCurrentDesignName(null);
              setName("");
              onOpenChange(false);
            }}
          >
            Start a new demo layout
          </button>
        </div>

        <div>
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted">
            Load / manage
          </p>
          {names.length === 0 ? (
            <p className="py-4 text-center text-xs text-muted">
              No saved designs yet. Name the current layout above and save it.
            </p>
          ) : (
            <ul className="space-y-2">
              {names.map((n) => {
                const entry = map[n];
                const active = n === currentName;
                return (
                  <li
                    key={n}
                    className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 ${
                      active
                        ? "border-accent/60 bg-accent/10"
                        : "border-border bg-background"
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold">
                        {n}
                        {active ? (
                          <span className="ml-1 text-[10px] text-accent">(current)</span>
                        ) : null}
                      </p>
                      <p className="font-mono text-[10px] text-muted">
                        {entry.savedAt ? new Date(entry.savedAt).toLocaleString() : ""}
                      </p>
                    </div>
                    <div className="flex shrink-0 gap-1">
                      <Button size="sm" onClick={() => load(n)}>
                        Load
                      </Button>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        className="text-danger"
                        onClick={() => remove(n)}
                        aria-label={`Delete ${n}`}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </Modal>
  );
}
