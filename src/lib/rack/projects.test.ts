import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { DesignSnapshot } from "./designs.ts";
import {
  addDesign,
  createProject,
  deleteDesign,
  deleteProject,
  designThumbnail,
  duplicateDesign,
  emptyLibrary,
  exportProject,
  importProject,
  migrateLegacyDesigns,
  moveDesign,
  overwriteDesign,
  renameDesign,
  renameProject,
} from "./projects.ts";

function snapshot(name: string): DesignSnapshot {
  return {
    groups: [
      {
        id: "A1",
        name,
        manufacturer: "Ridg-U-Rak",
        visibleInFloorPlan: true,
        colorAccent: "#2f6f4e",
        numRows: 1,
        baysPerRow: 2,
        isDoubleRow: false,
        rowMultiplicity: 1,
        rowSpacerLength: 0,
        uprightHeight: 192,
        uprightDepth: 42,
        basePlate: "standard",
        uprightColor: "orange",
        beamLength: 96,
        beamCapacity: 5000,
        beamColor: "orange",
        deckingType: "Wire Decking",
        hasColumnProtectors: false,
        hasEndProtectors: false,
        rowLayouts: [{ id: "r1", xFt: 10, yFt: 12, rotation: 0 }],
        beamLevels: [],
        partNumbers: {
          upright: "",
          beam: "",
          wireDeck: "",
          rowSpacer: "",
          anchor: "",
          safetyPin: "",
          columnProtector: "",
          endProtector: "",
        },
        unitPrices: {
          upright: 0,
          beam: 0,
          wireDeck: 0,
          rowSpacer: 0,
          anchor: 0,
          safetyPin: 0,
          columnProtector: 0,
          endProtector: 0,
        },
      },
    ],
    facility: { widthFt: 120, lengthFt: 100, aisleWidthFt: 12 },
    safetyElements: [],
    activeGroupId: "A1",
    showPallets: true,
    showDimensions: true,
    showLabels: true,
  };
}

describe("project library", () => {
  it("moves named snapshots into My Designs", () => {
    const library = migrateLegacyDesigns({
      "Bay 4": { savedAt: 100, state: snapshot("Bay 4") },
      "Cold room": { savedAt: 200, state: snapshot("Cold room") },
    });
    assert.equal(library.version, 1);
    assert.equal(library.projects.length, 1);
    assert.equal(library.projects[0].name, "My Designs");
    assert.deepEqual(
      library.projects[0].designs.map((design) => design.name),
      ["Cold room", "Bay 4"],
    );
  });

  it("keeps an empty My Designs project when nothing was saved", () => {
    const library = migrateLegacyDesigns({});
    assert.equal(library.projects[0].name, "My Designs");
    assert.equal(library.projects[0].designs.length, 0);
  });

  it("saves, renames, duplicates, moves, and deletes designs", () => {
    let library = createProject(emptyLibrary(), "North warehouse");
    const north = library.projects[0].id;
    const added = addDesign(library, north, "Aisle A", snapshot("Aisle A"), 1_000);
    library = added.library;
    library = overwriteDesign(library, added.projectId, added.designId, snapshot("Aisle A2"), 1_100);
    const saved = library.projects[0].designs[0];
    assert.equal(saved.name, "Aisle A");
    assert.equal(saved.state.groups[0].name, "Aisle A2");
    assert.equal(saved.updatedAt, 1_100);

    library = renameDesign(library, north, added.designId, "Aisle B", 1_200);
    library = duplicateDesign(library, north, added.designId, 1_300);
    assert.equal(library.projects[0].designs[0].name, "Aisle B copy");
    assert.notEqual(library.projects[0].designs[0].id, added.designId);

    library = createProject(library, "South warehouse");
    const south = library.projects[0].id;
    library = moveDesign(library, north, added.designId, south, 1_400);
    const southProject = library.projects.find((project) => project.id === south);
    const northProject = library.projects.find((project) => project.id === north);
    assert.equal(southProject?.designs[0].name, "Aisle B");
    assert.equal(northProject?.designs.some((design) => design.id === added.designId), false);

    library = deleteDesign(library, south, added.designId);
    assert.equal(southProject && library.projects.find((project) => project.id === south)?.designs.length, 0);
  });

  it("renames and deletes projects, and refuses to leave the library empty", () => {
    let library = emptyLibrary();
    const id = library.projects[0].id;
    library = renameProject(library, id, "Yard", 5);
    assert.equal(library.projects[0].name, "Yard");
    library = deleteProject(library, id);
    assert.equal(library.projects.length, 1);
    assert.equal(library.projects[0].name, "My Designs");
  });

  it("exports and imports one project as JSON", () => {
    const added = addDesign(emptyLibrary(), emptyLibrary().projects[0].id, "Bay", snapshot("Bay"));
    const file = exportProject(added.library.projects[0], new Date("2026-12-09T12:00:00Z"));
    assert.equal(file.kind, "rackcraft-project");
    assert.equal(file.version, 1);
    const imported = importProject(emptyLibrary(), file, 9);
    assert.equal(imported.error, null);
    assert.equal(imported.library.projects[0].name, "My Designs");
    assert.equal(imported.library.projects[0].designs[0].name, "Bay");
    assert.notEqual(imported.library.projects[0].id, added.library.projects[0].id);

    const rejected = importProject(emptyLibrary(), { kind: "other" });
    assert.equal(rejected.error, "That file is not a RackCraft project.");
  });

  it("draws a thumbnail from the rack footprint", () => {
    const thumb = designThumbnail(snapshot("Bay"));
    assert.ok(thumb.startsWith("data:image/svg+xml,"));
    assert.ok(decodeURIComponent(thumb).includes('x="10"'));
  });
});
