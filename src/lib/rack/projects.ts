import { sanitizeBuildingFeatures } from "./building-features.ts";
import { DEFAULT_FACILITY } from "./defaults.ts";
import { SAVED_DESIGNS_KEY, type DesignSnapshot, type SavedDesignsMap } from "./designs.ts";
import { freshWorkingDesign } from "./fresh-design.ts";
import { ensureRowLayouts, hydrateGroup } from "./geometry.ts";
import { sanitizeManualBomLines } from "./manual-bom.ts";
import type { SpecDocument } from "./import/documents.ts";
import { sanitizeFacility } from "./plan-draw.ts";

/** Versioned project library. Named snapshots from the previous map migrate in. */
export const PROJECT_LIBRARY_KEY = "rackcraft-projects-v1";
export const PROJECT_LIBRARY_VERSION = 1;
export const MIGRATED_PROJECT_NAME = "My Designs";
export const MIGRATED_PROJECT_ID = "my-designs";

export interface ProjectDesign {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  state: DesignSnapshot;
}

export interface ProjectRecord {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  designs: ProjectDesign[];
  /** Spec sheets kept with the project. The original file is not stored. */
  documents?: SpecDocument[];
}

export interface ProjectLibrary {
  version: number;
  projects: ProjectRecord[];
}

export interface LibraryStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface ProjectExportFile {
  kind: "rackcraft-project";
  version: number;
  exportedAt: string;
  project: ProjectRecord;
}

export function createId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function emptyLibrary(): ProjectLibrary {
  return { version: PROJECT_LIBRARY_VERSION, projects: [] };
}

export function freshDesignSnapshot(): DesignSnapshot {
  const fresh = freshWorkingDesign();
  return {
    groups: fresh.groups,
    facility: { ...fresh.facility },
    safetyElements: fresh.safetyElements,
    buildingFeatures: fresh.buildingFeatures,
    manualBomLines: fresh.manualBomLines,
    activeGroupId: fresh.activeGroupId,
    showPallets: fresh.showPallets,
    showDimensions: fresh.showDimensions,
    showLabels: fresh.showLabels,
  };
}

/**
 * Same cleanup the working design gets on load, so a saved snapshot and the
 * reopened drawing compare equal when the user has not changed anything.
 */
export function normalizedSnapshot(state: DesignSnapshot): DesignSnapshot {
  const facility = sanitizeFacility({ ...DEFAULT_FACILITY, ...state.facility });
  const groups = ensureRowLayouts(
    (state.groups ?? []).map((group, index) => hydrateGroup(group, index)),
    facility.aisleWidthFt,
  );
  return {
    groups,
    facility,
    safetyElements: state.safetyElements ?? [],
    buildingFeatures: sanitizeBuildingFeatures(state.buildingFeatures),
    manualBomLines: sanitizeManualBomLines(state.manualBomLines),
    activeGroupId: state.activeGroupId || groups[0]?.id || "G1",
    showPallets: state.showPallets !== false,
    showDimensions: state.showDimensions !== false,
    showLabels: state.showLabels !== false,
  };
}

/** Stable key for unsaved-change checks. The design name is not part of the drawing. */
export function designFingerprint(state: DesignSnapshot): string {
  const normal = normalizedSnapshot(state);
  return JSON.stringify({
    activeGroupId: normal.activeGroupId,
    showPallets: normal.showPallets,
    showDimensions: normal.showDimensions,
    showLabels: normal.showLabels,
    facility: normal.facility,
    groups: normal.groups,
    safetyElements: normal.safetyElements,
    buildingFeatures: normal.buildingFeatures,
    manualBomLines: normal.manualBomLines,
  });
}

export function designsDiffer(a: DesignSnapshot, b: DesignSnapshot): boolean {
  return designFingerprint(a) !== designFingerprint(b);
}

function legacyDesignId(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `legacy_${slug || "design"}`;
}

export function migrateLegacyDesigns(map: SavedDesignsMap, now = Date.now()): ProjectLibrary {
  const designs: ProjectDesign[] = [];
  for (const [name, entry] of Object.entries(map)) {
    if (!entry || typeof entry !== "object" || !entry.state) continue;
    const savedAt = Number(entry.savedAt) || now;
    designs.push({
      id: legacyDesignId(name),
      name,
      createdAt: savedAt,
      updatedAt: savedAt,
      state: entry.state,
    });
  }
  if (designs.length === 0) return emptyLibrary();
  designs.sort((a, b) => b.updatedAt - a.updatedAt);
  const times = designs.map((design) => design.updatedAt);
  return {
    version: PROJECT_LIBRARY_VERSION,
    projects: [
      {
        id: MIGRATED_PROJECT_ID,
        name: MIGRATED_PROJECT_NAME,
        createdAt: Math.min(...times),
        updatedAt: Math.max(...times),
        designs,
      },
    ],
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object";
}

function readLegacyMap(raw: string | null): SavedDesignsMap {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecord(parsed)) return {};
    return parsed as SavedDesignsMap;
  } catch {
    return {};
  }
}

function asDesign(value: unknown): ProjectDesign | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== "string" || typeof value.name !== "string") return null;
  if (!isRecord(value.state)) return null;
  const state = value.state as unknown as DesignSnapshot;
  if (!Array.isArray(state.groups)) return null;
  return {
    id: value.id,
    name: value.name,
    createdAt: Number(value.createdAt) || 0,
    updatedAt: Number(value.updatedAt) || Number(value.createdAt) || 0,
    state,
  };
}

function asProject(value: unknown): ProjectRecord | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== "string" || typeof value.name !== "string") return null;
  if (!Array.isArray(value.designs)) return null;
  const designs = value.designs.map(asDesign).filter((design): design is ProjectDesign => Boolean(design));
  const documents = Array.isArray(value.documents)
    ? value.documents.map(asDocument).filter((doc): doc is SpecDocument => Boolean(doc))
    : undefined;
  return {
    id: value.id,
    name: value.name,
    createdAt: Number(value.createdAt) || 0,
    updatedAt: Number(value.updatedAt) || 0,
    designs,
    ...(documents && documents.length > 0 ? { documents } : {}),
  };
}

function asDocument(value: unknown): SpecDocument | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== "string" || typeof value.name !== "string") return null;
  if (!isRecord(value.spec)) return null;
  const kind = value.kind;
  if (kind !== "pdf" && kind !== "image" && kind !== "csv" && kind !== "xlsx" && kind !== "text") {
    return null;
  }
  return {
    id: value.id,
    name: value.name,
    kind,
    addedAt: Number(value.addedAt) || 0,
    notes: typeof value.notes === "string" ? value.notes.slice(0, 4000) : "",
    spec: value.spec as SpecDocument["spec"],
  };
}

export function parseProjectLibrary(raw: unknown): ProjectLibrary | null {
  if (!isRecord(raw)) return null;
  if (raw.version !== PROJECT_LIBRARY_VERSION || !Array.isArray(raw.projects)) return null;
  return {
    version: PROJECT_LIBRARY_VERSION,
    projects: raw.projects.map(asProject).filter((project): project is ProjectRecord => Boolean(project)),
  };
}

export function loadProjectLibrary(storage: LibraryStorage, now = Date.now()): ProjectLibrary {
  const current = storage.getItem(PROJECT_LIBRARY_KEY);
  if (current) {
    try {
      const parsed = parseProjectLibrary(JSON.parse(current) as unknown);
      if (parsed) return parsed;
    } catch {
      /* fall through to the legacy map */
    }
  }
  const migrated = migrateLegacyDesigns(readLegacyMap(storage.getItem(SAVED_DESIGNS_KEY)), now);
  if (migrated.projects.length > 0) {
    storage.setItem(PROJECT_LIBRARY_KEY, JSON.stringify(migrated));
  }
  return migrated;
}

export function saveProjectLibrary(storage: LibraryStorage, library: ProjectLibrary): boolean {
  try {
    storage.setItem(
      PROJECT_LIBRARY_KEY,
      JSON.stringify({ ...library, version: PROJECT_LIBRARY_VERSION }),
    );
    return true;
  } catch {
    return false;
  }
}

export function findProject(library: ProjectLibrary, projectId: string | null): ProjectRecord | null {
  if (!projectId) return null;
  return library.projects.find((project) => project.id === projectId) ?? null;
}

export function findDesign(
  library: ProjectLibrary,
  projectId: string | null,
  designId: string | null,
): { project: ProjectRecord; design: ProjectDesign } | null {
  const project = findProject(library, projectId);
  if (!project || !designId) return null;
  const design = project.designs.find((entry) => entry.id === designId);
  if (!design) return null;
  return { project, design };
}

function touch(library: ProjectLibrary, projectId: string, now: number, designs: ProjectDesign[]): ProjectLibrary {
  return {
    version: PROJECT_LIBRARY_VERSION,
    projects: library.projects.map((project) =>
      project.id === projectId ? { ...project, updatedAt: now, designs } : project,
    ),
  };
}

export function createProject(library: ProjectLibrary, name: string, now = Date.now()): ProjectLibrary | null {
  const trimmed = name.trim();
  if (!trimmed) return null;
  const project: ProjectRecord = {
    id: createId("prj"),
    name: trimmed,
    createdAt: now,
    updatedAt: now,
    designs: [],
  };
  return { version: PROJECT_LIBRARY_VERSION, projects: [project, ...library.projects] };
}

export function renameProject(
  library: ProjectLibrary,
  projectId: string,
  name: string,
  now = Date.now(),
): ProjectLibrary | null {
  const trimmed = name.trim();
  if (!trimmed) return null;
  if (!findProject(library, projectId)) return null;
  return {
    version: PROJECT_LIBRARY_VERSION,
    projects: library.projects.map((project) =>
      project.id === projectId ? { ...project, name: trimmed, updatedAt: now } : project,
    ),
  };
}

export function deleteProject(library: ProjectLibrary, projectId: string): ProjectLibrary {
  return {
    version: PROJECT_LIBRARY_VERSION,
    projects: library.projects.filter((project) => project.id !== projectId),
  };
}

export function addDesign(
  library: ProjectLibrary,
  projectId: string,
  name: string,
  state: DesignSnapshot,
  now = Date.now(),
): { library: ProjectLibrary; design: ProjectDesign } | null {
  const project = findProject(library, projectId);
  const trimmed = name.trim();
  if (!project || !trimmed) return null;
  const design: ProjectDesign = {
    id: createId("dsn"),
    name: trimmed,
    createdAt: now,
    updatedAt: now,
    state,
  };
  return {
    design,
    library: touch(library, projectId, now, [design, ...project.designs]),
  };
}

export function designNameTaken(project: ProjectRecord, name: string, exceptId?: string): boolean {
  const trimmed = name.trim().toLowerCase();
  return project.designs.some(
    (design) => design.id !== exceptId && design.name.trim().toLowerCase() === trimmed,
  );
}

export function overwriteDesign(
  library: ProjectLibrary,
  projectId: string,
  designId: string,
  state: DesignSnapshot,
  now = Date.now(),
): ProjectLibrary | null {
  const found = findDesign(library, projectId, designId);
  if (!found) return null;
  const designs = found.project.designs.map((design) =>
    design.id === designId ? { ...design, state, updatedAt: now } : design,
  );
  return touch(library, projectId, now, designs);
}

export function renameDesign(
  library: ProjectLibrary,
  projectId: string,
  designId: string,
  name: string,
  now = Date.now(),
): ProjectLibrary | null {
  const trimmed = name.trim();
  const found = findDesign(library, projectId, designId);
  if (!found || !trimmed) return null;
  const designs = found.project.designs.map((design) =>
    design.id === designId ? { ...design, name: trimmed, updatedAt: now } : design,
  );
  return touch(library, projectId, now, designs);
}

export function duplicateDesign(
  library: ProjectLibrary,
  projectId: string,
  designId: string,
  now = Date.now(),
): { library: ProjectLibrary; design: ProjectDesign } | null {
  const found = findDesign(library, projectId, designId);
  if (!found) return null;
  let name = `${found.design.name} copy`;
  let n = 2;
  while (designNameTaken(found.project, name)) {
    name = `${found.design.name} copy ${n}`;
    n += 1;
  }
  const design: ProjectDesign = {
    id: createId("dsn"),
    name,
    createdAt: now,
    updatedAt: now,
    state: structuredClone(found.design.state),
  };
  return {
    design,
    library: touch(library, projectId, now, [design, ...found.project.designs]),
  };
}

export function deleteDesign(
  library: ProjectLibrary,
  projectId: string,
  designId: string,
  now = Date.now(),
): ProjectLibrary | null {
  const project = findProject(library, projectId);
  if (!project) return null;
  return touch(
    library,
    projectId,
    now,
    project.designs.filter((design) => design.id !== designId),
  );
}

export function moveDesign(
  library: ProjectLibrary,
  fromProjectId: string,
  designId: string,
  toProjectId: string,
  now = Date.now(),
): ProjectLibrary | null {
  if (fromProjectId === toProjectId) return library;
  const from = findDesign(library, fromProjectId, designId);
  const to = findProject(library, toProjectId);
  if (!from || !to) return null;
  let name = from.design.name;
  if (designNameTaken(to, name)) name = `${name} moved`;
  const moved: ProjectDesign = { ...from.design, name, updatedAt: now };
  const removed = from.project.designs.filter((design) => design.id !== designId);
  let next = touch(library, fromProjectId, now, removed);
  const target = findProject(next, toProjectId);
  if (!target) return null;
  next = touch(next, toProjectId, now, [moved, ...target.designs]);
  return next;
}

export function projectExportFile(project: ProjectRecord, exportedAt = new Date().toISOString()): ProjectExportFile {
  return {
    kind: "rackcraft-project",
    version: PROJECT_LIBRARY_VERSION,
    exportedAt,
    project,
  };
}

export function parseProjectExport(raw: unknown): ProjectRecord | null {
  if (!isRecord(raw)) return null;
  if (raw.kind !== "rackcraft-project" || raw.version !== PROJECT_LIBRARY_VERSION) return null;
  return asProject(raw.project);
}

/** Imported projects get new ids so they never collide with a library already on the phone. */
export function importProjectRecord(project: ProjectRecord, now = Date.now()): ProjectRecord {
  return {
    ...project,
    id: createId("prj"),
    createdAt: now,
    updatedAt: now,
    designs: project.designs.map((design) => ({
      ...design,
      id: createId("dsn"),
      state: structuredClone(design.state),
    })),
    documents: (project.documents ?? []).map((document) => ({
      ...document,
      id: createId("doc"),
      spec: { ...document.spec },
    })),
  };
}

export function addProjectDocument(
  library: ProjectLibrary,
  projectId: string,
  document: SpecDocument,
  now = Date.now(),
): ProjectLibrary | null {
  const project = findProject(library, projectId);
  if (!project) return null;
  return {
    version: PROJECT_LIBRARY_VERSION,
    projects: library.projects.map((entry) =>
      entry.id === projectId
        ? { ...entry, updatedAt: now, documents: [document, ...(entry.documents ?? [])] }
        : entry,
    ),
  };
}

export function removeProjectDocument(
  library: ProjectLibrary,
  projectId: string,
  documentId: string,
  now = Date.now(),
): ProjectLibrary | null {
  const project = findProject(library, projectId);
  if (!project) return null;
  return {
    version: PROJECT_LIBRARY_VERSION,
    projects: library.projects.map((entry) =>
      entry.id === projectId
        ? {
            ...entry,
            updatedAt: now,
            documents: (entry.documents ?? []).filter((document) => document.id !== documentId),
          }
        : entry,
    ),
  };
}

export function updateProjectDocument(
  library: ProjectLibrary,
  projectId: string,
  documentId: string,
  spec: SpecDocument["spec"],
  now = Date.now(),
): ProjectLibrary | null {
  const project = findProject(library, projectId);
  if (!project) return null;
  return {
    version: PROJECT_LIBRARY_VERSION,
    projects: library.projects.map((entry) =>
      entry.id === projectId
        ? {
            ...entry,
            updatedAt: now,
            documents: (entry.documents ?? []).map((document) =>
              document.id === documentId ? { ...document, spec } : document,
            ),
          }
        : entry,
    ),
  };
}

export function insertProject(library: ProjectLibrary, project: ProjectRecord): ProjectLibrary {
  return { version: PROJECT_LIBRARY_VERSION, projects: [project, ...library.projects] };
}

/**
 * Persist schema v0 stored the working design only. v1 adds the open project link.
 * Missing ids stay null so older phones keep their layout and pick a project when they save.
 */
export function migrateRackPersistState<T extends Record<string, unknown>>(
  persisted: T,
  version: number,
): T & {
  currentProjectId: string | null;
  currentProjectName: string | null;
  currentDesignId: string | null;
} {
  const state = persisted && typeof persisted === "object" ? persisted : ({} as T);
  if (version >= 1) {
    return {
      ...state,
      currentProjectId: typeof state.currentProjectId === "string" ? state.currentProjectId : null,
      currentProjectName:
        typeof state.currentProjectName === "string" ? state.currentProjectName : null,
      currentDesignId: typeof state.currentDesignId === "string" ? state.currentDesignId : null,
    };
  }
  return {
    ...state,
    currentProjectId: null,
    currentProjectName: null,
    currentDesignId: null,
  };
}
