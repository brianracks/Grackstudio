import { readSavedDesigns, type DesignSnapshot } from "./designs.ts";

export const PROJECTS_KEY = "rackcraft-projects-v1";

export interface ProjectDesign {
  id: string;
  name: string;
  updatedAt: number;
  state: DesignSnapshot;
}

export interface ProjectRecord {
  id: string;
  name: string;
  updatedAt: number;
  designs: ProjectDesign[];
}

export interface ProjectLibrary {
  version: 1;
  projects: ProjectRecord[];
}

export interface ProjectExportFile {
  kind: "rackcraft-project";
  version: 1;
  exportedAt: string;
  project: ProjectRecord;
}

function newId(prefix: string): string {
  const rand =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

function emptyProject(name: string, now: number): ProjectRecord {
  return { id: newId("prj"), name, updatedAt: now, designs: [] };
}

export function emptyLibrary(now = Date.now()): ProjectLibrary {
  return { version: 1, projects: [emptyProject("My Designs", now)] };
}

export function migrateLegacyDesigns(
  legacy: Record<string, { savedAt?: number; state: DesignSnapshot }>,
  now = Date.now(),
): ProjectLibrary {
  const designs = Object.entries(legacy)
    .filter((entry) => entry[1] && entry[1].state)
    .map(([name, entry]) => ({
      id: newId("dsn"),
      name,
      updatedAt: entry.savedAt || now,
      state: entry.state,
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
  return {
    version: 1,
    projects: [
      {
        id: newId("prj"),
        name: "My Designs",
        updatedAt: designs[0]?.updatedAt ?? now,
        designs,
      },
    ],
  };
}

function normalize(raw: unknown): ProjectLibrary | null {
  if (!raw || typeof raw !== "object") return null;
  const projects = (raw as { projects?: unknown }).projects;
  if (!Array.isArray(projects)) return null;
  const clean: ProjectRecord[] = [];
  for (const project of projects) {
    if (!project || typeof project !== "object") continue;
    const row = project as Partial<ProjectRecord>;
    if (typeof row.id !== "string" || typeof row.name !== "string") continue;
    const designs = Array.isArray(row.designs)
      ? row.designs.filter(
          (design): design is ProjectDesign =>
            !!design &&
            typeof design.id === "string" &&
            typeof design.name === "string" &&
            !!design.state,
        )
      : [];
    clean.push({
      id: row.id,
      name: row.name,
      updatedAt: typeof row.updatedAt === "number" ? row.updatedAt : Date.now(),
      designs,
    });
  }
  if (clean.length === 0) return emptyLibrary();
  return { version: 1, projects: clean };
}

export function readLibrary(): ProjectLibrary {
  if (typeof localStorage === "undefined") return emptyLibrary();
  try {
    const raw = localStorage.getItem(PROJECTS_KEY);
    if (raw) {
      const parsed = normalize(JSON.parse(raw));
      if (parsed) return parsed;
    }
  } catch {
    /* fall through to migration */
  }
  const library = migrateLegacyDesigns(readSavedDesigns());
  writeLibrary(library);
  return library;
}

export function writeLibrary(library: ProjectLibrary): boolean {
  if (typeof localStorage === "undefined") return false;
  try {
    localStorage.setItem(PROJECTS_KEY, JSON.stringify(library));
    return true;
  } catch {
    return false;
  }
}

export function findProject(library: ProjectLibrary, projectId: string | null) {
  return library.projects.find((project) => project.id === projectId) ?? null;
}

export function findDesign(
  library: ProjectLibrary,
  projectId: string | null,
  designId: string | null,
) {
  const project = findProject(library, projectId);
  const design = project?.designs.find((row) => row.id === designId) ?? null;
  return { project, design };
}

export function createProject(library: ProjectLibrary, name: string, now = Date.now()): ProjectLibrary {
  const project = emptyProject(name.trim() || "Untitled project", now);
  return { ...library, projects: [project, ...library.projects] };
}

export function renameProject(library: ProjectLibrary, projectId: string, name: string, now = Date.now()) {
  return {
    ...library,
    projects: library.projects.map((project) =>
      project.id === projectId
        ? { ...project, name: name.trim() || project.name, updatedAt: now }
        : project,
    ),
  };
}

export function deleteProject(library: ProjectLibrary, projectId: string): ProjectLibrary {
  const projects = library.projects.filter((project) => project.id !== projectId);
  return projects.length ? { ...library, projects } : emptyLibrary();
}

export function addDesign(
  library: ProjectLibrary,
  projectId: string,
  name: string,
  state: DesignSnapshot,
  now = Date.now(),
): { library: ProjectLibrary; projectId: string; designId: string } {
  const design: ProjectDesign = {
    id: newId("dsn"),
    name: name.trim() || "Untitled",
    updatedAt: now,
    state,
  };
  const exists = library.projects.some((project) => project.id === projectId);
  const targetId = exists ? projectId : library.projects[0].id;
  return {
    projectId: targetId,
    designId: design.id,
    library: {
      ...library,
      projects: library.projects.map((project) =>
        project.id === targetId
          ? { ...project, updatedAt: now, designs: [design, ...project.designs] }
          : project,
      ),
    },
  };
}

export function overwriteDesign(
  library: ProjectLibrary,
  projectId: string,
  designId: string,
  state: DesignSnapshot,
  now = Date.now(),
): ProjectLibrary {
  return {
    ...library,
    projects: library.projects.map((project) =>
      project.id !== projectId
        ? project
        : {
            ...project,
            updatedAt: now,
            designs: project.designs.map((design) =>
              design.id === designId ? { ...design, state, updatedAt: now } : design,
            ),
          },
    ),
  };
}

export function renameDesign(
  library: ProjectLibrary,
  projectId: string,
  designId: string,
  name: string,
  now = Date.now(),
) {
  return {
    ...library,
    projects: library.projects.map((project) =>
      project.id !== projectId
        ? project
        : {
            ...project,
            updatedAt: now,
            designs: project.designs.map((design) =>
              design.id === designId
                ? { ...design, name: name.trim() || design.name, updatedAt: now }
                : design,
            ),
          },
    ),
  };
}

export function duplicateDesign(
  library: ProjectLibrary,
  projectId: string,
  designId: string,
  now = Date.now(),
): ProjectLibrary {
  const source = findDesign(library, projectId, designId).design;
  if (!source) return library;
  const copy: ProjectDesign = {
    id: newId("dsn"),
    name: `${source.name} copy`,
    updatedAt: now,
    state: structuredClone(source.state),
  };
  return {
    ...library,
    projects: library.projects.map((project) =>
      project.id === projectId
        ? { ...project, updatedAt: now, designs: [copy, ...project.designs] }
        : project,
    ),
  };
}

export function deleteDesign(
  library: ProjectLibrary,
  projectId: string,
  designId: string,
  now = Date.now(),
): ProjectLibrary {
  return {
    ...library,
    projects: library.projects.map((project) =>
      project.id !== projectId
        ? project
        : {
            ...project,
            updatedAt: now,
            designs: project.designs.filter((design) => design.id !== designId),
          },
    ),
  };
}

export function moveDesign(
  library: ProjectLibrary,
  fromProjectId: string,
  designId: string,
  toProjectId: string,
  now = Date.now(),
): ProjectLibrary {
  if (fromProjectId === toProjectId) return library;
  const design = findDesign(library, fromProjectId, designId).design;
  if (!design || !findProject(library, toProjectId)) return library;
  const moved = { ...design, updatedAt: now };
  return {
    ...library,
    projects: library.projects.map((project) => {
      if (project.id === fromProjectId) {
        return {
          ...project,
          updatedAt: now,
          designs: project.designs.filter((row) => row.id !== designId),
        };
      }
      if (project.id === toProjectId) {
        return { ...project, updatedAt: now, designs: [moved, ...project.designs] };
      }
      return project;
    }),
  };
}

export function exportProject(project: ProjectRecord, now = new Date()): ProjectExportFile {
  return {
    kind: "rackcraft-project",
    version: 1,
    exportedAt: now.toISOString(),
    project,
  };
}

export function importProject(
  library: ProjectLibrary,
  raw: unknown,
  now = Date.now(),
): { library: ProjectLibrary; error: string | null } {
  const file = raw as Partial<ProjectExportFile> | null;
  const project = file?.project;
  if (!project || file.kind !== "rackcraft-project" || !Array.isArray(project.designs)) {
    return { library, error: "That file is not a RackCraft project." };
  }
  const imported: ProjectRecord = {
    id: newId("prj"),
    name: typeof project.name === "string" && project.name.trim() ? project.name.trim() : "Imported project",
    updatedAt: now,
    designs: project.designs
      .filter((design) => design && typeof design.name === "string" && design.state)
      .map((design) => ({
        id: newId("dsn"),
        name: design.name,
        updatedAt: typeof design.updatedAt === "number" ? design.updatedAt : now,
        state: design.state,
      })),
  };
  return { library: { ...library, projects: [imported, ...library.projects] }, error: null };
}

/** Small plan preview: outline and rack rectangles, no canvas. */
export function designThumbnail(state: DesignSnapshot): string {
  const width = Math.max(1, state.facility?.widthFt || 1);
  const length = Math.max(1, state.facility?.lengthFt || 1);
  const racks = (state.groups ?? [])
    .flatMap((group) => {
      const runFt = ((group.beamLength || 96) / 12) * (group.baysPerRow || 1);
      const depthFt = ((group.uprightDepth || 42) / 12) * (group.isDoubleRow ? 2 : 1);
      return (group.rowLayouts ?? []).map((row) => {
        const w = Math.max(1, runFt);
        const d = Math.max(0.5, depthFt);
        return `<rect x="${row.xFt}" y="${row.yFt}" width="${w}" height="${d}" fill="#2f6f4e"/>`;
      });
    })
    .join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${length}"><rect width="100%" height="100%" fill="#f4f1ea"/><rect x="0.4" y="0.4" width="${Math.max(0.2, width - 0.8)}" height="${Math.max(0.2, length - 0.8)}" fill="none" stroke="#1c1915" stroke-width="0.6"/>${racks}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
