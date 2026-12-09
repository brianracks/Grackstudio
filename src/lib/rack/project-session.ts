import {
  addDesign,
  findDesign,
  overwriteDesign,
  readLibrary,
  writeLibrary,
} from "./projects.ts";
import { useRackStore } from "./store";

export function saveOpenDesign(): "saved" | "needs-name" | "failed" {
  const store = useRackStore.getState();
  const library = readLibrary();
  const projectId = store.currentProjectId;
  const designId = store.currentDesignId;
  const found = findDesign(library, projectId, designId);
  if (!projectId || !designId || !found.design) return "needs-name";
  const next = overwriteDesign(library, projectId, designId, store.getSnapshot());
  if (!writeLibrary(next)) return "failed";
  store.markClean();
  store.touchLibrary();
  return "saved";
}

export function saveDesignAs(name: string, projectId?: string | null): "saved" | "failed" {
  const trimmed = name.trim();
  if (!trimmed) return "failed";
  const store = useRackStore.getState();
  const library = readLibrary();
  const target = projectId || store.currentProjectId || library.projects[0]?.id;
  if (!target) return "failed";
  const result = addDesign(library, target, trimmed, store.getSnapshot());
  if (!writeLibrary(result.library)) return "failed";
  store.assignOpenDesign(result.projectId, result.designId, trimmed);
  store.markClean();
  store.touchLibrary();
  return "saved";
}

export function confirmDiscardChanges(): boolean {
  if (!useRackStore.getState().designIsDirty()) return true;
  return window.confirm("This design has unsaved changes. Continue without saving?");
}
