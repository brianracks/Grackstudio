import { ChevronDown, Download, FolderOpen, Menu, Plus, Printer, Redo2, RotateCcw, Save, Undo2, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ProjectsPanel } from "@/components/rack/ProjectsPanel";
import { SourceLogo } from "@/components/rack/SourceLogo";
import { isFloorPlanDrawing } from "@/lib/rack/draw-flag";
import { floorPlanPdfBlob, floorPlanPdfFilename } from "@/lib/rack/floor-plan-pdf";
import { saveDesignAs, saveOpenDesign } from "@/lib/rack/project-session";
import { findProject, readLibrary } from "@/lib/rack/projects";
import { useActiveGroup, useRackStore } from "@/lib/rack/store";
import { downloadBlob, downloadText } from "@/lib/utils";

export function Header({ onOpenSpecs }: { onOpenSpecs: () => void }) {
  const groups = useRackStore((s) => s.groups);
  const setActiveGroupId = useRackStore((s) => s.setActiveGroupId);
  const addGroup = useRackStore((s) => s.addGroup);
  const toggleVisibility = useRackStore((s) => s.toggleVisibility);
  const importProject = useRackStore((s) => s.importProject);
  const resetDemo = useRackStore((s) => s.resetDemo);
  const undo = useRackStore((s) => s.undo);
  const redo = useRackStore((s) => s.redo);
  const canUndo = useRackStore((s) => s.undoStack.length > 0);
  const canRedo = useRackStore((s) => s.redoStack.length > 0);
  const facility = useRackStore((s) => s.facility);
  const safetyElements = useRackStore((s) => s.safetyElements);
  const buildingFeatures = useRackStore((s) => s.buildingFeatures);
  const manualBomLines = useRackStore((s) => s.manualBomLines);
  const currentDesignName = useRackStore((s) => s.currentDesignName);
  const currentProjectId = useRackStore((s) => s.currentProjectId);
  const libraryRevision = useRackStore((s) => s.libraryRevision);
  const active = useActiveGroup();
  const [menuOpen, setMenuOpen] = useState(false);
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [storedProject, setStoredProject] = useState<string | null>(null);
  useEffect(() => {
    const library = readLibrary();
    setStoredProject(
      findProject(library, currentProjectId)?.name ?? library.projects[0]?.name ?? "My Designs",
    );
  }, [currentProjectId, libraryRevision]);
  const projectName = storedProject ?? "My Designs";
  const designName = currentDesignName?.trim() || "Untitled";
  const [exportOpen, setExportOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const exportRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable) {
        return;
      }
      const meta = e.metaKey || e.ctrlKey;
      if (!meta) return;
      const key = e.key.toLowerCase();
      const undoKey = key === "z" && !e.shiftKey;
      const redoKey = (key === "z" && e.shiftKey) || key === "y";
      if (undoKey && isFloorPlanDrawing()) return;
      if (!undoKey && !redoKey) return;
      e.preventDefault();
      if (undoKey) useRackStore.getState().undo();
      else useRackStore.getState().redo();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  useEffect(() => {
    if (!exportOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (!exportRef.current?.contains(e.target as Node)) setExportOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [exportOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [menuOpen]);

  function exportProject() {
    const payload = {
      version: 2,
      exportedAt: new Date().toISOString(),
      facility,
      groups,
      safetyElements,
      buildingFeatures,
      manualBomLines,
    };
    downloadText("rackcraft-project.json", JSON.stringify(payload, null, 2));
    setExportOpen(false);
    toast.success("Layout file downloaded");
  }

  function downloadFloorPlan() {
    const date = new Date();
    const name = designName;
    const blob = floorPlanPdfBlob({
      name,
      projectName,
      date,
      facility,
      groups,
      safety: safetyElements,
      features: buildingFeatures,
    });
    downloadBlob(floorPlanPdfFilename(name, date), blob);
    setExportOpen(false);
    toast.success("Floor plan PDF downloaded");
  }

  async function onImport(file: File | undefined) {
    if (!file) return;
    try {
      const text = await file.text();
      const err = importProject(JSON.parse(text) as unknown);
      if (err) toast.error(err);
      else toast.success("Project loaded");
    } catch {
      toast.error("Could not read that file.");
    }
  }

  const visibleCount = groups.filter((g) => g.visibleInFloorPlan !== false).length;

  return (
    <header className="no-print flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-surface px-3 py-1.5 sm:px-4">
      <div className="flex min-w-0 items-center gap-3">
        <Button
          variant="ghost"
          size="icon"
          className="lg:hidden"
          onClick={onOpenSpecs}
          aria-label="Open specifications"
        >
          <Menu className="size-4" />
        </Button>
        <div className="flex h-8 items-center rounded-md bg-paper px-2 sm:h-9">
          <span className="px-0.5 text-sm font-extrabold tracking-tight text-paper-ink sm:hidden">
            S<span className="text-brand">4</span>
          </span>
          <SourceLogo className="hidden h-5 w-auto sm:block" />
        </div>
        <div className="min-w-0">
          <h1 className="truncate text-sm font-semibold leading-tight tracking-tight">
            RackCraft{" "}
            <span className="ml-1 rounded-sm border border-accent/30 bg-accent/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-accent">
              Pro
            </span>
          </h1>
          <p className="truncate text-[11px] text-muted sm:text-xs">
            <span className="font-semibold text-foreground">{projectName}</span>
            <span> · {designName}</span>
          </p>
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-1.5 sm:gap-2">
        <Button
          type="button"
          size="lg"
          className="px-2.5"
          onClick={() => {
            const result = saveOpenDesign();
            if (result === "needs-name") {
              const name = window.prompt("Design name", designName === "Untitled" ? "" : designName);
              if (!name?.trim()) return;
              if (saveDesignAs(name) !== "saved") {
                toast.error("Could not save. Browser storage may be full.");
                return;
              }
              toast.success(`Saved “${name.trim()}”`);
              return;
            }
            if (result === "failed") {
              toast.error("Could not save. Browser storage may be full.");
              return;
            }
            toast.success("Design saved");
          }}
        >
          <Save className="size-4" />
          Save
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="lg"
          className="px-2.5"
          onClick={() => {
            const name = window.prompt("Save design as", designName === "Untitled" ? "" : designName);
            if (!name?.trim()) return;
            if (saveDesignAs(name) !== "saved") {
              toast.error("Could not save. Browser storage may be full.");
              return;
            }
            toast.success(`Saved “${name.trim()}”`);
          }}
        >
          Save as
        </Button>
        <Button
          type="button"
          size="lg"
          className="px-2.5 sm:px-3"
          onClick={() => {
            if (!window.confirm("Start a new layout? This clears your current design.")) return;
            resetDemo();
            toast.success("New layout started");
          }}
        >
          New Layout
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="lg"
          className="px-2.5"
          disabled={!canUndo}
          title="Undo (Ctrl+Z)"
          aria-label="Undo"
          onClick={undo}
        >
          <Undo2 className="size-4" />
          <span className="hidden sm:inline">Undo</span>
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="lg"
          className="px-2.5"
          disabled={!canRedo}
          title="Redo (Ctrl+Shift+Z)"
          aria-label="Redo"
          onClick={redo}
        >
          <Redo2 className="size-4" />
          <span className="hidden sm:inline">Redo</span>
        </Button>
        <div className="relative" ref={menuRef}>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setMenuOpen((v) => !v)}
            aria-expanded={menuOpen}
          >
            <span
              className="size-2 rounded-full"
              style={{ backgroundColor: active.colorAccent }}
            />
            <span className="hidden max-w-40 truncate sm:inline">
              {active.id} · {visibleCount}/{groups.length} on plan
            </span>
            <span className="sm:hidden">{active.id}</span>
            <ChevronDown className="size-3 text-muted" />
          </Button>
          {menuOpen ? (
            <div className="absolute right-0 z-40 mt-2 w-72 rounded-xl border border-border bg-surface p-2 shadow-2xl">
              <div className="mb-2 flex items-center justify-between px-1">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted">
                  Groups
                </span>
                <Button
                  size="sm"
                  onClick={() => {
                    addGroup();
                    setMenuOpen(false);
                  }}
                >
                  <Plus className="size-3" /> New
                </Button>
              </div>
              <ul className="max-h-56 space-y-1 overflow-y-auto custom-scroll">
                {groups.map((g) => (
                  <li
                    key={g.id}
                    className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-surface-elevated"
                  >
                    <input
                      type="checkbox"
                      checked={g.visibleInFloorPlan !== false}
                      onChange={(e) => toggleVisibility(g.id, e.target.checked)}
                      className="size-4 accent-accent"
                      aria-label={`Show ${g.id} on floor plan`}
                    />
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 items-center gap-2 text-left text-xs"
                      onClick={() => {
                        setActiveGroupId(g.id);
                        setMenuOpen(false);
                      }}
                    >
                      <span
                        className="size-2 shrink-0 rounded-full"
                        style={{ backgroundColor: g.colorAccent }}
                      />
                      <span className="font-semibold">{g.id}</span>
                      <span className="truncate text-muted">{g.name}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <div className="mt-2 flex gap-1 border-t border-border pt-2">
                <Button
                  variant="ghost"
                  size="sm"
                  className="flex-1"
                  onClick={() => {
                    resetDemo();
                    setMenuOpen(false);
                    toast("Demo layout restored");
                  }}
                >
                  <RotateCcw className="size-3" /> Demo
                </Button>
              </div>
            </div>
          ) : null}
        </div>

        <input
          ref={fileRef}
          type="file"
          accept="application/json"
          className="hidden"
          onChange={(e) => {
            void onImport(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <Button
          type="button"
          variant="secondary"
          size="lg"
          className="px-2.5"
          onClick={() => setProjectsOpen(true)}
          aria-label="Projects"
        >
          <FolderOpen className="size-4" />
          <span className="hidden sm:inline">Projects</span>
        </Button>
        <Button
          variant="secondary"
          size="icon-sm"
          className="hidden sm:inline-flex"
          onClick={() => fileRef.current?.click()}
          aria-label="Import project"
        >
          <Upload className="size-3.5" />
        </Button>
        <div className="relative flex" ref={exportRef}>
          <Button
            type="button"
            variant="secondary"
            size="lg"
            className="rounded-r-none px-2.5"
            onClick={downloadFloorPlan}
            aria-label="Download floor plan PDF"
            title="Download floor plan PDF"
          >
            <Download className="size-4" />
            <span className="hidden md:inline">PDF</span>
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="lg"
            className="rounded-l-none border-l border-border px-2"
            aria-label="More download options"
            aria-expanded={exportOpen}
            title="More download options"
            onClick={() => setExportOpen((open) => !open)}
          >
            <ChevronDown className="size-4" />
          </Button>
          {exportOpen ? (
            <div className="absolute right-0 z-40 mt-12 w-52 rounded-xl border border-border bg-surface p-1 shadow-2xl">
              <button
                type="button"
                className="flex h-11 w-full items-center rounded-lg px-3 text-left text-sm font-semibold hover:bg-surface-elevated"
                onClick={downloadFloorPlan}
              >
                Floor plan (PDF)
              </button>
              <button
                type="button"
                className="flex h-11 w-full items-center rounded-lg px-3 text-left text-sm hover:bg-surface-elevated"
                onClick={exportProject}
              >
                Layout file (for re-import)
              </button>
            </div>
          ) : null}
        </div>
        <Button variant="secondary" size="sm" onClick={() => window.print()}>
          <Printer className="size-3.5" />
          <span className="hidden sm:inline">Print</span>
        </Button>
      </div>
      <ProjectsPanel open={projectsOpen} onOpenChange={setProjectsOpen} />
    </header>
  );
}
