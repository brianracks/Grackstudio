import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SAVED_DESIGNS_KEY } from "./designs.ts";
import {
  MIGRATED_PROJECT_ID,
  MIGRATED_PROJECT_NAME,
  PROJECT_LIBRARY_KEY,
  PROJECT_LIBRARY_VERSION,
  addDesign,
  createProject,
  deleteDesign,
  deleteProject,
  designFingerprint,
  designsDiffer,
  duplicateDesign,
  freshDesignSnapshot,
  importProjectRecord,
  loadProjectLibrary,
  migrateLegacyDesigns,
  migrateRackPersistState,
  moveDesign,
  overwriteDesign,
  parseProjectExport,
  projectExportFile,
  renameDesign,
  renameProject,
  type LibraryStorage,
} from "./projects.ts";

function memory(initial: Record<string, string> = {}): LibraryStorage & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => (key in data ? data[key] : null),
    setItem: (key, value) => {
      data[key] = value;
    },
  };
}

describe("project library migration", () => {
  it("turns named snapshots into a My Designs project", () => {
    const bay = freshDesignSnapshot();
    bay.facility = { ...bay.facility, widthFt: 80 };
    const library = migrateLegacyDesigns({
      "Bay 4": { savedAt: 1_700_000_000_000, state: bay },
      "Dock": { savedAt: 1_800_000_000_000, state: freshDesignSnapshot() },
    });
    assert.equal(library.version, PROJECT_LIBRARY_VERSION);
    assert.equal(library.projects.length, 1);
    assert.equal(library.projects[0].id, MIGRATED_PROJECT_ID);
    assert.equal(library.projects[0].name, MIGRATED_PROJECT_NAME);
    assert.deepEqual(
      library.projects[0].designs.map((design) => design.name),
      ["Dock", "Bay 4"],
    );
    const bayDesign = library.projects[0].designs.find((design) => design.name === "Bay 4");
    assert.equal(bayDesign?.state.facility.widthFt, 80);
    assert.equal(bayDesign?.updatedAt, 1_700_000_000_000);
  });

  it("writes the versioned library once and leaves the old map in place", () => {
    const store = memory({
      [SAVED_DESIGNS_KEY]: JSON.stringify({
        "Bay 4": { savedAt: 10, state: freshDesignSnapshot() },
      }),
    });
    const first = loadProjectLibrary(store);
    const second = loadProjectLibrary(store);
    assert.equal(first.projects[0].designs.length, 1);
    assert.equal(second.projects[0].designs.length, 1);
    assert.equal(second.projects[0].designs[0].id, first.projects[0].designs[0].id);
    assert.ok(store.data[PROJECT_LIBRARY_KEY].includes(`"version":${PROJECT_LIBRARY_VERSION}`));
    assert.ok(store.data[SAVED_DESIGNS_KEY].includes("Bay 4"));
  });

  it("starts empty when nothing was saved before", () => {
    const store = memory();
    const library = loadProjectLibrary(store);
    assert.equal(library.version, 1);
    assert.deepEqual(library.projects, []);
    assert.equal(store.data[PROJECT_LIBRARY_KEY], undefined);
  });
});

describe("project library edits", () => {
  it("saves, renames, duplicates, moves, and deletes", () => {
    const created = createProject({ version: 1, projects: [] }, "Acme");
    assert.ok(created);
    const projectId = created.projects[0].id;
    const other = createProject(created, "Spare");
    assert.ok(other);
    const spareId = other.projects[0].id;
    const state = freshDesignSnapshot();
    const added = addDesign(other, projectId, "Bay 4", state, 50);
    assert.ok(added);
    const designId = added.design.id;
    const renamed = renameDesign(added.library, projectId, designId, "Bay 5", 60);
    assert.equal(renamed?.projects.find((project) => project.id === projectId)?.designs[0].name, "Bay 5");
    const copy = duplicateDesign(renamed!, projectId, designId, 70);
    assert.equal(copy?.design.name, "Bay 5 copy");
    const moved = moveDesign(copy!.library, projectId, copy!.design.id, spareId, 80);
    const spare = moved?.projects.find((project) => project.id === spareId);
    assert.equal(spare?.designs.length, 1);
    assert.equal(spare?.designs[0].name, "Bay 5 copy");
    const overwritten = overwriteDesign(moved!, projectId, designId, state, 90);
    assert.equal(
      overwritten?.projects.find((project) => project.id === projectId)?.designs[0].updatedAt,
      90,
    );
    const removedDesign = deleteDesign(overwritten!, projectId, designId, 100);
    assert.equal(removedDesign?.projects.find((project) => project.id === projectId)?.designs.length, 0);
    const removedProject = deleteProject(removedDesign!, spareId);
    assert.equal(removedProject.projects.some((project) => project.id === spareId), false);
    const renamedProject = renameProject(removedProject, projectId, "Acme East", 110);
    assert.equal(renamedProject?.projects[0].name, "Acme East");
  });

  it("exports a project and imports it under new ids", () => {
    const created = createProject({ version: 1, projects: [] }, "Acme", 1);
    assert.ok(created);
    const added = addDesign(created, created.projects[0].id, "Bay 4", freshDesignSnapshot(), 2);
    assert.ok(added);
    const file = projectExportFile(added.library.projects[0], "2026-12-09T00:00:00.000Z");
    const parsed = parseProjectExport(JSON.parse(JSON.stringify(file)) as unknown);
    assert.ok(parsed);
    assert.equal(parsed.designs[0].name, "Bay 4");
    const imported = importProjectRecord(parsed, 3);
    assert.notEqual(imported.id, parsed.id);
    assert.notEqual(imported.designs[0].id, parsed.designs[0].id);
    assert.equal(imported.designs[0].state.facility.widthFt, parsed.designs[0].state.facility.widthFt);
    assert.equal(parseProjectExport({ kind: "other", version: 1 }), null);
  });
});

describe("working-design schema", () => {
  it("bumps a version 0 persist blob with a null project link", () => {
    const next = migrateRackPersistState({ groups: [{ id: "A1" }], currentDesignName: "Bay 4" }, 0);
    assert.equal(next.currentProjectId, null);
    assert.equal(next.currentProjectName, null);
    assert.equal(next.currentDesignId, null);
    assert.equal(next.currentDesignName, "Bay 4");
    assert.equal(next.groups[0].id, "A1");
  });

  it("keeps a version 1 project link", () => {
    const next = migrateRackPersistState(
      { currentProjectId: "prj_1", currentProjectName: "Acme", currentDesignId: "dsn_1" },
      1,
    );
    assert.equal(next.currentProjectId, "prj_1");
    assert.equal(next.currentProjectName, "Acme");
    assert.equal(next.currentDesignId, "dsn_1");
  });

  it("notices when the drawing changed", () => {
    const base = freshDesignSnapshot();
    const edited = freshDesignSnapshot();
    edited.facility = { ...edited.facility, aisleWidthFt: 14 };
    assert.equal(designsDiffer(base, freshDesignSnapshot()), false);
    assert.equal(designsDiffer(base, edited), true);
    assert.equal(designFingerprint(base), designFingerprint(freshDesignSnapshot()));
  });
});
