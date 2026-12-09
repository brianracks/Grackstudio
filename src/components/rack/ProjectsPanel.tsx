import { Copy, FolderInput, Trash2 } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { confirmDiscardChanges, saveDesignAs } from "@/lib/rack/project-session";
import {
  createProject,
  deleteDesign,
  deleteProject,
  designThumbnail,
  duplicateDesign,
  exportProject,
  findDesign,
  importProject,
  moveDesign,
  readLibrary,
  renameDesign,
  renameProject,
  writeLibrary,
  type ProjectLibrary,
} from "@/lib/rack/projects";
import { useRackStore } from "@/lib/rack/store";
import { downloadText } from "@/lib/utils";

function formatWhen(ms: number) {
  return new Date(ms).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function ProjectsPanel({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const currentProjectId = useRackStore((s) => s.currentProjectId);
  const currentDesignId = useRackStore((s) => s.currentDesignId);
  const libraryRevision = useRackStore((s) => s.libraryRevision);
  const applySnapshot = useRackStore((s) => s.applySnapshot);
  const assignOpenDesign = useRackStore((s) => s.assignOpenDesign);
  const markClean = useRackStore((s) => s.markClean);
  const touchLibrary = useRackStore((s) => s.touchLibrary);
  const [projectName, setProjectName] = useState("");
  const [draftName, setDraftName] = useState("");
  const [browsingId, setBrowsingId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const library = useMemo(() => readLibrary(), [open, libraryRevision]);
  const browsing =
    library.projects.find((project) => project.id === (browsingId ?? currentProjectId)) ??
    library.projects[0];

  function commit(next: ProjectLibrary, message: string) {
    if (!writeLibrary(next)) {
      toast.error("Could not save. Browser storage may be full.");
      return;
    }
    touchLibrary();
    toast.success(message);
  }

  function openDesign(projectId: string, designId: string) {
    const found = findDesign(readLibrary(), projectId, designId);
    if (!found.design) {
      toast.error("That design could not be found.");
      return;
    }
    if (
      (projectId !== currentProjectId || designId !== currentDesignId) &&
      !confirmDiscardChanges()
    ) {
      return;
    }
    applySnapshot(found.design.state, found.design.name, { projectId, designId });
    markClean();
    onOpenChange(false);
    toast.success(`Opened “${found.design.name}”`);
  }

  function saveHere() {
    if (!browsing) return;
    const name = draftName.trim();
    if (!name) {
      toast.error("Name this design first.");
      return;
    }
    const result = saveDesignAs(name, browsing.id);
    if (result !== "saved") {
      toast.error("Could not save. Browser storage may be full.");
      return;
    }
    setDraftName("");
    toast.success(`Saved “${name}”`);
  }

  async function onImport(file: File | undefined) {
    if (!file) return;
    try {
      const raw = JSON.parse(await file.text()) as unknown;
      const result = importProject(readLibrary(), raw);
      if (result.error) {
        toast.error(result.error);
        return;
      }
      if (!writeLibrary(result.library)) {
        toast.error("Could not save. Browser storage may be full.");
        return;
      }
      touchLibrary();
      setBrowsingId(result.library.projects[0]?.id ?? null);
      toast.success(`Imported “${result.library.projects[0]?.name ?? "project"}”`);
    } catch {
      toast.error("Could not read that file.");
    }
  }

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Projects"
      description="Save rack designs under a project name, then open, rename, or export them."
      className="w-[min(100%-1rem,46rem)]"
      bodyClassName="max-h-[min(78vh,40rem)]"
    >
      <div className="flex flex-col gap-4">
        <form
          className="flex flex-col gap-2 sm:flex-row"
          onSubmit={(event) => {
            event.preventDefault();
            const name = projectName.trim();
            if (!name) return;
            const next = createProject(readLibrary(), name);
            setProjectName("");
            setBrowsingId(next.projects[0]?.id ?? null);
            commit(next, `Created “${name}”`);
          }}
        >
          <Input
            value={projectName}
            onChange={(event) => setProjectName(event.target.value)}
            placeholder="New project name"
            aria-label="New project name"
            className="h-11"
          />
          <Button type="submit" size="lg" className="shrink-0">
            Create project
          </Button>
        </form>

        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <Input
            value={draftName}
            onChange={(event) => setDraftName(event.target.value)}
            placeholder="Design name"
            aria-label="Design name"
            className="h-11 sm:max-w-52"
          />
          <Button type="button" size="lg" variant="secondary" onClick={saveHere}>
            Save current design here
          </Button>
          <Button
            type="button"
            size="lg"
            variant="secondary"
            onClick={() => {
              if (!browsing) return;
              const stamp = new Date().toISOString().slice(0, 10);
              downloadText(
                `${browsing.name.replace(/[^\w.-]+/g, "-") || "project"}-${stamp}.json`,
                JSON.stringify(exportProject(browsing), null, 2),
              );
              toast.success("Project file downloaded");
            }}
          >
            Export project
          </Button>
          <Button type="button" size="lg" variant="secondary" onClick={() => fileRef.current?.click()}>
            Import project
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json"
            className="hidden"
            onChange={(event) => {
              void onImport(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-[11rem_1fr]">
          <ul className="flex gap-2 overflow-x-auto sm:flex-col sm:overflow-visible">
            {library.projects.map((project) => {
              const selected = project.id === browsing?.id;
              return (
                <li key={project.id} className="shrink-0 sm:shrink">
                  <button
                    type="button"
                    className={`h-11 w-full min-w-28 rounded-lg border px-3 text-left text-sm font-semibold ${
                      selected
                        ? "border-accent bg-accent/15 text-foreground"
                        : "border-border bg-surface-elevated text-muted"
                    }`}
                    onClick={() => setBrowsingId(project.id)}
                  >
                    <span className="block truncate">{project.name}</span>
                  </button>
                </li>
              );
            })}
          </ul>

          {browsing ? (
            <div className="min-w-0">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <h3 className="min-w-0 flex-1 truncate text-sm font-semibold">{browsing.name}</h3>
                <Button
                  type="button"
                  size="lg"
                  variant="ghost"
                  onClick={() => {
                    const name = window.prompt("Project name", browsing.name);
                    if (!name?.trim() || name.trim() === browsing.name) return;
                    commit(renameProject(readLibrary(), browsing.id, name), `Renamed “${name.trim()}”`);
                  }}
                >
                  Rename
                </Button>
                <Button
                  type="button"
                  size="lg"
                  variant="ghost"
                  onClick={() => {
                    if (
                      !window.confirm(
                        `Delete project “${browsing.name}” and its ${browsing.designs.length} design${browsing.designs.length === 1 ? "" : "s"}? This cannot be undone.`,
                      )
                    ) {
                      return;
                    }
                    const removingOpen = browsing.id === currentProjectId;
                    const next = deleteProject(readLibrary(), browsing.id);
                    if (removingOpen) assignOpenDesign(null, null, null);
                    setBrowsingId(next.projects[0]?.id ?? null);
                    commit(next, `Deleted “${browsing.name}”`);
                  }}
                >
                  <Trash2 className="size-4" />
                  Delete
                </Button>
              </div>
              <p className="mb-3 text-xs text-muted">
                Updated {formatWhen(browsing.updatedAt)} · {browsing.designs.length} design
                {browsing.designs.length === 1 ? "" : "s"}
              </p>
              {browsing.designs.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border px-3 py-6 text-sm text-muted">
                  No designs in this project yet. Save the layout you are working on.
                </p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {browsing.designs.map((design) => {
                    const openNow =
                      browsing.id === currentProjectId && design.id === currentDesignId;
                    return (
                      <li
                        key={design.id}
                        className={`rounded-lg border p-2 ${
                          openNow ? "border-accent bg-accent/10" : "border-border"
                        }`}
                      >
                        <div className="flex gap-3">
                          <img
                            src={designThumbnail(design.state)}
                            alt=""
                            className="h-14 w-16 shrink-0 rounded-md border border-border bg-paper object-contain"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-semibold">
                              {design.name}
                              {openNow ? (
                                <span className="ml-2 text-[10px] font-semibold uppercase tracking-wider text-accent">
                                  · Open
                                </span>
                              ) : null}
                            </p>
                            <p className="text-xs text-muted">{formatWhen(design.updatedAt)}</p>
                          </div>
                        </div>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          <Button type="button" size="lg" onClick={() => openDesign(browsing.id, design.id)}>
                            Open
                          </Button>
                          <Button
                            type="button"
                            size="lg"
                            variant="secondary"
                            onClick={() => {
                              const name = window.prompt("Design name", design.name);
                              if (!name?.trim() || name.trim() === design.name) return;
                              if (openNow) assignOpenDesign(browsing.id, design.id, name.trim());
                              commit(
                                renameDesign(readLibrary(), browsing.id, design.id, name),
                                `Renamed “${name.trim()}”`,
                              );
                            }}
                          >
                            Rename
                          </Button>
                          <Button
                            type="button"
                            size="lg"
                            variant="secondary"
                            aria-label={`Duplicate ${design.name}`}
                            onClick={() =>
                              commit(
                                duplicateDesign(readLibrary(), browsing.id, design.id),
                                `Duplicated “${design.name}”`,
                              )
                            }
                          >
                            <Copy className="size-4" />
                          </Button>
                          {library.projects.length > 1 ? (
                            <label className="inline-flex h-11 items-center gap-1 rounded-md border border-border bg-surface-elevated px-2 text-xs font-medium">
                              <FolderInput className="size-4" />
                              <select
                                aria-label={`Move ${design.name}`}
                                className="h-11 max-w-36 bg-transparent text-sm"
                                value=""
                                onChange={(event) => {
                                  const toId = event.target.value;
                                  if (!toId) return;
                                  const next = moveDesign(readLibrary(), browsing.id, design.id, toId);
                                  if (openNow) assignOpenDesign(toId, design.id);
                                  commit(next, `Moved “${design.name}”`);
                                }}
                              >
                                <option value="">Move</option>
                                {library.projects
                                  .filter((project) => project.id !== browsing.id)
                                  .map((project) => (
                                    <option key={project.id} value={project.id}>
                                      {project.name}
                                    </option>
                                  ))}
                              </select>
                            </label>
                          ) : null}
                          <Button
                            type="button"
                            size="lg"
                            variant="ghost"
                            aria-label={`Delete ${design.name}`}
                            onClick={() => {
                              if (!window.confirm(`Delete “${design.name}”? This cannot be undone.`)) return;
                              if (openNow) assignOpenDesign(null, null, null);
                              commit(
                                deleteDesign(readLibrary(), browsing.id, design.id),
                                `Deleted “${design.name}”`,
                              );
                            }}
                          >
                            <Trash2 className="size-4" />
                          </Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}
