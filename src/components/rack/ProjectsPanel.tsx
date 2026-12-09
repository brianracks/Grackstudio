import { Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { drawFloorPlan } from "@/lib/rack/floorplan";
import {
  addDesign,
  createProject,
  deleteDesign,
  deleteProject,
  designNameTaken,
  duplicateDesign,
  findProject,
  importProjectRecord,
  insertProject,
  loadProjectLibrary,
  moveDesign,
  overwriteDesign,
  parseProjectExport,
  projectExportFile,
  renameDesign,
  renameProject,
  saveProjectLibrary,
  type ProjectDesign,
  type ProjectLibrary,
  type ProjectRecord,
} from "@/lib/rack/projects";
import { applySpecsToGroups } from "@/lib/rack/import/documents";
import {
  addProjectDocument,
  removeProjectDocument,
  updateProjectDocument,
} from "@/lib/rack/projects";
import { SpecSheets } from "@/components/rack/SpecSheets";
import { useRackStore } from "@/lib/rack/store";
import { downloadText } from "@/lib/utils";

function confirmLeaveDesign(): boolean {
  const state = useRackStore.getState();
  if (!state.isWorkingDirty()) return true;
  const name = state.currentDesignName?.trim() || "This layout";
  return window.confirm(`${name} has unsaved changes. Continue without saving?`);
}

function formatWhen(ms: number): string {
  if (!ms) return "—";
  return new Date(ms).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function fileSlug(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "project";
}

function projectTouched(project: ProjectRecord): number {
  return Math.max(project.updatedAt, ...project.designs.map((design) => design.updatedAt));
}

function DesignThumb({ design }: { design: ProjectDesign }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const width = 420;
    const height = 260;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const facility = design.state.facility;
    drawFloorPlan(ctx, {
      width,
      height,
      groups: design.state.groups,
      facility,
      selected: [],
      safety: design.state.safetyElements ?? [],
      features: design.state.buildingFeatures ?? [],
      measurementsMode: "off",
      interiorWalls: facility.interiorWalls ?? [],
      outline: facility.outline ?? null,
    });
  }, [design]);
  return (
    <canvas
      ref={ref}
      aria-hidden
      className="h-14 w-24 shrink-0 rounded-md border border-border bg-paper"
    />
  );
}

export function ProjectsPanel({
  open,
  onOpenChange,
  saveAs = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  saveAs?: boolean;
}) {
  const currentProjectId = useRackStore((s) => s.currentProjectId);
  const currentProjectName = useRackStore((s) => s.currentProjectName);
  const currentDesignId = useRackStore((s) => s.currentDesignId);
  const currentDesignName = useRackStore((s) => s.currentDesignName);
  const [library, setLibrary] = useState<ProjectLibrary>({ version: 1, projects: [] });
  const [projectName, setProjectName] = useState("");
  const [designName, setDesignName] = useState("");
  const [targetProjectId, setTargetProjectId] = useState("");
  const [editing, setEditing] = useState<{ kind: "project" | "design"; id: string; value: string } | null>(
    null,
  );
  const importRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const next = loadProjectLibrary(localStorage);
    setLibrary(next);
    const store = useRackStore.getState();
    setDesignName(store.currentDesignName ?? "");
    setTargetProjectId(store.currentProjectId || next.projects[0]?.id || "");
    setEditing(null);
  }, [open]);

  function writeLibrary(next: ProjectLibrary | null, message?: string) {
    if (!next) return false;
    if (!saveProjectLibrary(localStorage, next)) {
      toast.error("Could not save. Browser storage may be full.");
      return false;
    }
    setLibrary(next);
    if (message) toast.success(message);
    return true;
  }

  function persist(next: ProjectLibrary | null, message: string) {
    if (!next) return false;
    if (!saveProjectLibrary(localStorage, next)) {
      toast.error("Could not save. Browser storage may be full.");
      return false;
    }
    setLibrary(next);
    toast.success(message);
    return true;
  }

  function remember(project: ProjectRecord, design: ProjectDesign) {
    const state = useRackStore.getState();
    if (
      state.currentProjectId !== project.id ||
      state.currentProjectName !== project.name ||
      state.currentDesignId !== design.id ||
      state.currentDesignName !== design.name
    ) {
      state.setDesignLink({
        currentProjectId: project.id,
        currentProjectName: project.name,
        currentDesignId: design.id,
        currentDesignName: design.name,
      });
    }
    useRackStore.getState().markClean();
  }

  function saveAsDesign() {
    const trimmed = designName.trim();
    if (!trimmed) {
      toast.error("Name this design first.");
      return;
    }
    const project = findProject(library, targetProjectId);
    if (!project) {
      toast.error("Create a project first.");
      return;
    }
    const state = useRackStore.getState().getSnapshot();
    const existing = project.designs.find(
      (design) => design.name.trim().toLowerCase() === trimmed.toLowerCase(),
    );
    if (existing) {
      if (!window.confirm(`Overwrite “${existing.name}” in ${project.name}?`)) return;
      const next = overwriteDesign(library, project.id, existing.id, state);
      if (!persist(next, `Saved “${existing.name}”`)) return;
      remember({ ...project, name: project.name }, { ...existing, name: existing.name, state });
      return;
    }
    const added = addDesign(library, project.id, trimmed, state);
    if (!added || !persist(added.library, `Saved “${trimmed}”`)) return;
    const savedProject = findProject(added.library, project.id) ?? project;
    remember(savedProject, added.design);
  }

  function openDesign(project: ProjectRecord, design: ProjectDesign) {
    if (
      project.id === currentProjectId &&
      design.id === currentDesignId
    ) {
      onOpenChange(false);
      return;
    }
    if (!confirmLeaveDesign()) return;
    useRackStore.getState().applySnapshot(design.state, design.name, {
      projectId: project.id,
      projectName: project.name,
      designId: design.id,
    });
    onOpenChange(false);
    toast.success(`Opened “${design.name}”`);
  }

  async function onImport(file: File | undefined) {
    if (!file) return;
    try {
      const parsed = parseProjectExport(JSON.parse(await file.text()) as unknown);
      if (!parsed) {
        toast.error("That file is not a project backup.");
        return;
      }
      const project = importProjectRecord(parsed);
      if (!persist(insertProject(library, project), `Imported “${project.name}”`)) return;
    } catch {
      toast.error("Could not read that file.");
    }
  }

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Projects"
      description="Save rack designs under a project name, then open, rename, copy, move, or delete them."
      className="w-[min(100%-1rem,42rem)]"
    >
      <div className="space-y-4">
        <p className="text-sm text-muted">
          Current:{" "}
          <span className="font-semibold text-foreground">
            {currentProjectName?.trim() || "No project"}
          </span>
          {" · "}
          <span className="font-semibold text-foreground">
            {currentDesignName?.trim() || "Untitled"}
          </span>
        </p>

        {currentProjectId ? (
          <div className="rounded-xl border border-border bg-background p-3">
            <SpecSheets
              documents={
                library.projects.find((project) => project.id === currentProjectId)?.documents ?? []
              }
              onChange={(documents) => {
                const current =
                  library.projects.find((project) => project.id === currentProjectId)?.documents ??
                  [];
                const removed = current.filter(
                  (document) => !documents.some((item) => item.id === document.id),
                );
                const added = documents.filter(
                  (document) => !current.some((item) => item.id === document.id),
                );
                let next = library;
                for (const document of removed) {
                  next = removeProjectDocument(next, currentProjectId, document.id) ?? next;
                }
                for (const document of added) {
                  next = addProjectDocument(next, currentProjectId, document) ?? next;
                }
                for (const document of documents) {
                  const previous = current.find((item) => item.id === document.id);
                  if (previous && JSON.stringify(previous.spec) !== JSON.stringify(document.spec)) {
                    next =
                      updateProjectDocument(next, currentProjectId, document.id, document.spec) ??
                      next;
                  }
                }
                writeLibrary(next);
              }}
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
                toast.success("Spec sheet applied to the matching racks");
              }}
            />
          </div>
        ) : null}

        <div className="space-y-2 rounded-xl border border-border bg-background p-3">
          <label className="block text-xs font-semibold uppercase tracking-wider text-accent">
            New project
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              className="h-11"
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
              placeholder="Warehouse or customer"
              aria-label="New project name"
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                const next = createProject(library, projectName);
                if (!next) {
                  toast.error("Name the project first.");
                  return;
                }
                if (!persist(next, `Created “${projectName.trim()}”`)) return;
                setTargetProjectId(next.projects[0].id);
                setProjectName("");
              }}
            />
            <Button
              size="lg"
              className="shrink-0"
              onClick={() => {
                const next = createProject(library, projectName);
                if (!next) {
                  toast.error("Name the project first.");
                  return;
                }
                if (!persist(next, `Created “${projectName.trim()}”`)) return;
                setTargetProjectId(next.projects[0].id);
                setProjectName("");
              }}
            >
              Create
            </Button>
          </div>
        </div>

        <div className="space-y-2 rounded-xl border border-accent/40 bg-accent/10 p-3">
          <label className="block text-xs font-semibold uppercase tracking-wider text-accent">
            Save current design as
          </label>
          <Input
            className="h-11"
            autoFocus={open && saveAs}
            value={designName}
            onChange={(e) => setDesignName(e.target.value)}
            placeholder="Design name"
            aria-label="Design name"
          />
          <div className="flex flex-col gap-2 sm:flex-row">
            <select
              className="h-11 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-sm"
              value={targetProjectId}
              aria-label="Project to save into"
              onChange={(e) => setTargetProjectId(e.target.value)}
            >
              {library.projects.length === 0 ? <option value="">No projects yet</option> : null}
              {library.projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </select>
            <Button size="lg" className="shrink-0" onClick={saveAsDesign}>
              Save as
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted">Your projects</p>
          <Button size="lg" variant="secondary" onClick={() => importRef.current?.click()}>
            Import JSON
          </Button>
          <input
            ref={importRef}
            type="file"
            accept="application/json"
            className="hidden"
            onChange={(e) => {
              void onImport(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </div>

        {library.projects.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border px-3 py-6 text-center text-sm text-muted">
            No projects yet. Create one, then save the layout you are working on.
          </p>
        ) : (
          <ul className="space-y-3">
            {library.projects.map((project) => {
              const activeProject = project.id === currentProjectId;
              return (
                <li key={project.id} className="rounded-xl border border-border bg-background p-3">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      {editing?.kind === "project" && editing.id === project.id ? (
                        <form
                          className="flex flex-col gap-2 sm:flex-row"
                          onSubmit={(e) => {
                            e.preventDefault();
                            const next = renameProject(library, project.id, editing.value);
                            if (!next) {
                              toast.error("Name the project first.");
                              return;
                            }
                            if (!persist(next, "Project renamed")) return;
                            if (activeProject) {
                              useRackStore.getState().setDesignLink({
                                currentProjectId: project.id,
                                currentProjectName: editing.value.trim(),
                                currentDesignId,
                                currentDesignName,
                              });
                            }
                            setEditing(null);
                          }}
                        >
                          <Input
                            value={editing.value}
                            aria-label={`Rename ${project.name}`}
                            onChange={(e) => setEditing({ ...editing, value: e.target.value })}
                          />
                          <Button size="lg" type="submit">
                            Save name
                          </Button>
                        </form>
                      ) : (
                        <>
                          <p className="truncate text-sm font-semibold">
                            {project.name}
                            {activeProject ? (
                              <span className="ml-1 text-xs font-medium text-accent">Current</span>
                            ) : null}
                          </p>
                          <p className="text-xs text-muted">
                            {project.designs.length} design{project.designs.length === 1 ? "" : "s"}
                            {" · "}
                            {formatWhen(projectTouched(project))}
                          </p>
                        </>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="lg"
                        variant="secondary"
                        onClick={() =>
                          setEditing({ kind: "project", id: project.id, value: project.name })
                        }
                      >
                        Rename
                      </Button>
                      <Button
                        size="lg"
                        variant="secondary"
                        onClick={() => {
                          downloadText(
                            `${fileSlug(project.name)}-project.json`,
                            JSON.stringify(projectExportFile(project), null, 2),
                          );
                          toast.success("Project file downloaded");
                        }}
                      >
                        Export
                      </Button>
                      <Button
                        size="lg"
                        variant="ghost"
                        className="text-danger"
                        onClick={() => {
                          if (
                            !window.confirm(
                              `Delete “${project.name}” and its ${project.designs.length} design${project.designs.length === 1 ? "" : "s"}? This cannot be undone.`,
                            )
                          ) {
                            return;
                          }
                          const next = deleteProject(library, project.id);
                          if (!persist(next, `Deleted “${project.name}”`)) return;
                          if (activeProject) useRackStore.getState().detachDesign();
                          if (targetProjectId === project.id) {
                            setTargetProjectId(next.projects[0]?.id ?? "");
                          }
                        }}
                      >
                        <Trash2 className="size-4" /> Delete
                      </Button>
                    </div>
                  </div>

                  {project.designs.length === 0 ? (
                    <p className="mt-3 text-sm text-muted">No designs in this project yet.</p>
                  ) : (
                    <ul className="mt-3 space-y-2">
                      {project.designs.map((design) => {
                        const active = activeProject && design.id === currentDesignId;
                        return (
                          <li
                            key={design.id}
                            className={`flex flex-col gap-2 rounded-lg border px-2 py-2 sm:flex-row sm:items-center ${
                              active ? "border-accent/60 bg-accent/10" : "border-border"
                            }`}
                          >
                            <DesignThumb design={design} />
                            <div className="min-w-0 flex-1">
                              {editing?.kind === "design" && editing.id === design.id ? (
                                <form
                                  className="flex flex-col gap-2 sm:flex-row"
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    if (designNameTaken(project, editing.value, design.id)) {
                                      toast.error("That name is already in this project.");
                                      return;
                                    }
                                    const next = renameDesign(
                                      library,
                                      project.id,
                                      design.id,
                                      editing.value,
                                    );
                                    if (!next) {
                                      toast.error("Name the design first.");
                                      return;
                                    }
                                    if (!persist(next, "Design renamed")) return;
                                    if (active) {
                                      useRackStore.getState().setDesignLink({
                                        currentProjectId: project.id,
                                        currentProjectName: project.name,
                                        currentDesignId: design.id,
                                        currentDesignName: editing.value.trim(),
                                      });
                                    }
                                    setEditing(null);
                                  }}
                                >
                                  <Input
                                    value={editing.value}
                                    aria-label={`Rename ${design.name}`}
                                    onChange={(e) => setEditing({ ...editing, value: e.target.value })}
                                  />
                                  <Button size="lg" type="submit">
                                    Save name
                                  </Button>
                                </form>
                              ) : (
                                <>
                                  <p className="truncate text-sm font-semibold">
                                    {design.name}
                                    {active ? (
                                      <span className="ml-1 text-xs font-medium text-accent">
                                        Open
                                      </span>
                                    ) : null}
                                  </p>
                                  <p className="text-xs text-muted">{formatWhen(design.updatedAt)}</p>
                                </>
                              )}
                            </div>
                            <div className="flex flex-wrap gap-2">
                              <Button size="lg" onClick={() => openDesign(project, design)}>
                                Open
                              </Button>
                              <Button
                                size="lg"
                                variant="secondary"
                                onClick={() =>
                                  setEditing({ kind: "design", id: design.id, value: design.name })
                                }
                              >
                                Rename
                              </Button>
                              <Button
                                size="lg"
                                variant="secondary"
                                onClick={() => {
                                  const copy = duplicateDesign(library, project.id, design.id);
                                  if (!copy) return;
                                  persist(copy.library, `Copied “${design.name}”`);
                                }}
                              >
                                Copy
                              </Button>
                              {library.projects.length > 1 ? (
                                <select
                                  className="h-11 rounded-md border border-border bg-background px-2 text-sm"
                                  value=""
                                  aria-label={`Move ${design.name} to another project`}
                                  onChange={(e) => {
                                    const toId = e.target.value;
                                    if (!toId) return;
                                    const next = moveDesign(library, project.id, design.id, toId);
                                    if (!next || !persist(next, `Moved “${design.name}”`)) return;
                                    if (active) {
                                      const destination = findProject(next, toId);
                                      useRackStore.getState().setDesignLink({
                                        currentProjectId: toId,
                                        currentProjectName: destination?.name ?? "",
                                        currentDesignId: design.id,
                                        currentDesignName:
                                          destination?.designs.find((entry) => entry.id === design.id)
                                            ?.name ?? design.name,
                                      });
                                    }
                                  }}
                                >
                                  <option value="">Move to…</option>
                                  {library.projects
                                    .filter((entry) => entry.id !== project.id)
                                    .map((entry) => (
                                      <option key={entry.id} value={entry.id}>
                                        {entry.name}
                                      </option>
                                    ))}
                                </select>
                              ) : null}
                              <Button
                                size="lg"
                                variant="ghost"
                                className="text-danger"
                                onClick={() => {
                                  if (!window.confirm(`Delete “${design.name}”? This cannot be undone.`)) {
                                    return;
                                  }
                                  const next = deleteDesign(library, project.id, design.id);
                                  if (!next || !persist(next, `Deleted “${design.name}”`)) return;
                                  if (active) useRackStore.getState().detachDesign();
                                }}
                              >
                                <Trash2 className="size-4" /> Delete
                              </Button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Modal>
  );
}
