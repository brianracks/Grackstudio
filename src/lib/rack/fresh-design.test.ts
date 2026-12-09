import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SAVED_DESIGNS_KEY } from "./designs.ts";
import { freshWorkingDesign } from "./fresh-design.ts";

describe("fresh working design", () => {
  it("starts a new layout at the same state as a first visit", () => {
    const firstVisit = freshWorkingDesign();
    const startedOver = freshWorkingDesign();
    assert.deepEqual(startedOver, firstVisit);

    const dirty = {
      ...freshWorkingDesign(),
      showPallets: false,
      showDimensions: false,
      showLabels: false,
      autoRotate: true,
      measurementsMode: "off" as const,
      activeTab: "bom" as const,
      activeGroupId: "G9",
      currentDesignName: "Acme",
      selectedBeamLevelIdx: 1,
      manualBomLines: [
        { id: "line", description: "Safety pin", partNo: "PIN", unitPrice: 4, qty: 2 },
      ],
      safetyElements: [
        {
          id: "rail",
          type: "guard_rail_single" as const,
          xFt: 4,
          yFt: 8,
          rotation: 0,
          sectionLengthFt: 10,
          numSections: 1,
        },
      ],
      buildingFeatures: [
        {
          id: "door",
          kind: "dock_door" as const,
          xFt: 0,
          yFt: 20,
          rotation: 270,
          label: "DOOR 1",
          size: 9,
        },
      ],
      facility: {
        widthFt: 40,
        lengthFt: 30,
        aisleWidthFt: 8,
        outline: [
          { xFt: 0, yFt: 0 },
          { xFt: 40, yFt: 0 },
          { xFt: 40, yFt: 30 },
        ],
      },
    };

    const reset = freshWorkingDesign();
    assert.deepEqual(reset, firstVisit);
    assert.notDeepEqual(dirty, reset);
    assert.equal(reset.showPallets, true);
    assert.equal(reset.autoRotate, false);
    assert.equal(reset.measurementsMode, "selected");
    assert.equal(reset.activeTab, "elevation");
    assert.equal(reset.currentDesignName, null);
    assert.equal(reset.currentProjectId, null);
    assert.equal(reset.currentProjectName, null);
    assert.equal(reset.currentDesignId, null);
    assert.equal(reset.manualBomLines.length, 0);
    assert.equal(reset.safetyElements.length, 0);
    assert.equal(reset.buildingFeatures.length, 0);
    assert.equal(reset.facility.widthFt, 120);
    assert.equal(reset.facility.lengthFt, 100);
    assert.equal(reset.facility.aisleWidthFt, 12);
    assert.equal(reset.facility.outline, undefined);
    assert.equal(reset.groups.length, 1);
    assert.equal(reset.groups[0].id, "A1");
    assert.equal(reset.groups[0].numRows, 2);
    assert.equal(reset.groups[0].rowLayouts.length, 2);
    assert.equal(reset.groups[0].rowLayouts[0].xFt, 15);
    assert.equal(reset.groups[0].rowLayouts[0].yFt, 15);
    assert.equal(SAVED_DESIGNS_KEY, "rackcraftpro_savedDesigns_v2");
  });
});
