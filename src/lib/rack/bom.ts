import { getRowMultiplicity, palletsPerBay } from "./geometry.ts";
import { fenceBomTotals, gateBomTotals } from "./chain-link.ts";
import { guardRailSpec } from "./guard-rail.ts";
import { manualLineToBom } from "./manual-bom.ts";
import { beamSpecPartNumber, bomPartNumber } from "./part-numbers.ts";
import { beamSpecTotals, resolveBay } from "./bay-config.ts";
import {
  beamQuoteUnitPrice,
  beamWeightLb,
  componentWeightLb,
  guardPostWeightLb,
  guardRailUnitPrice,
  guardRailWeightLb,
  isSizedPart,
  quoteUnitPrice,
} from "./steel.ts";
import type {
  BomLine,
  ChainLinkFence,
  ConfigGroup,
  ManualBomLine,
  PartKey,
  SafetyElement,
} from "./types.ts";

const SAFETY_PRICES = {
  sgrPost: { partNo: "CS-1", price: 35, label: "SGR Post", desc: '19" H guard-rail post' },
  sgrRail: { partNo: "GR-10", price: 62, label: "SGR Rail", desc: "Heavy-duty single rail" },
  dgrPost: { partNo: "CS-2", price: 45, label: "DGR Post", desc: '43" H guard-rail post' },
  dgrRail: { partNo: "GR-10", price: 62, label: "DGR Rail", desc: "Heavy-duty double rail" },
  bollard: { partNo: "BOL-42", price: 75, label: "Safety Bollard", desc: '42" H yellow post' },
} as const;

export function computeBom(
  groups: ConfigGroup[],
  safety: SafetyElement[] = [],
  manual: ManualBomLine[] = [],
  fences: ChainLinkFence[] = [],
): {
  lines: BomLine[];
  grandTotal: number;
} {
  const lines: BomLine[] = [];
  let grandTotal = 0;

  for (const group of groups) {
    if (group.visibleInFloorPlan === false) continue;

    const faces = getRowMultiplicity(group);
    const rowsCount = group.numRows;
    const baysCount = group.baysPerRow;

    const uprightsPerSingleRow = baysCount + 1;
    const totalUprights = faces * rowsCount * uprightsPerSingleRow;
    // Decking follows each bay's actual beam length and level count.
    let totalWireDecks = 0;
    if (group.deckingType !== "Open") {
      const perPallet =
        group.deckingType === "Wire Decking" || group.deckingType === "ProDeck (Punched Steel)";
      for (let r = 0; r < rowsCount; r++) {
        for (let b = 0; b < baysCount; b++) {
          const bay = resolveBay(group, r, b);
          totalWireDecks +=
            faces * bay.beamLevels.length * (perPallet ? palletsPerBay(bay.beamLength) : 1);
        }
      }
    }
    const spacersPerConn = group.uprightHeight > 192 ? 3 : 2;
    const totalRowSpacers =
      faces > 1 ? uprightsPerSingleRow * rowsCount * spacersPerConn * (faces - 1) : 0;
    const totalAnchors = totalUprights * 2;
    const totalColProt = group.hasColumnProtectors ? totalUprights : 0;
    const totalEndProt = group.hasEndProtectors ? rowsCount * 2 : 0;

    const parts: Array<{
      type: string;
      desc: string;
      key: BomLine["partKey"];
      qty: number;
    }> = [
      {
        type: "Upright Frame",
        desc: `${group.uprightHeight}" H × ${group.uprightDepth}" D (${group.manufacturer})${
          group.uprightCapacityLb ? ` · ${group.uprightCapacityLb.toLocaleString()} lbs` : ""
        }`,
        key: "upright",
        qty: totalUprights,
      },
      {
        type: group.deckingType,
        desc: `${group.uprightDepth}" D Decking Panel`,
        key: "wireDeck",
        qty: totalWireDecks,
      },
      {
        type: "Row Spacer",
        desc: `${group.rowSpacerLength || 12}" Flue Gap Connection Spacer`,
        key: "rowSpacer",
        qty: totalRowSpacers,
      },
      {
        type: "Floor Concrete Anchor",
        desc: `1/2" × 4-1/4" Wedge Anchor Bolt`,
        key: "anchor",
        qty: totalAnchors,
      },
      {
        type: "Column Base Guard",
        desc: '12" H column protector boot',
        key: "columnProtector",
        qty: totalColProt,
      },
      {
        type: "End-of-Aisle Protector",
        desc: '42" aisle-end barrier',
        key: "endProtector",
        qty: totalEndProt,
      },
    ];

    const emitBeamLines = () => {
      // Step beams grouped by length x face height from the per-bay
      // configuration (2 beams per level per face: front + rear).
      for (const spec of beamSpecTotals(group, faces)) {
        const faceIn = Number.parseFloat(spec.faceHeight) || 5;
        const unitPrice = beamQuoteUnitPrice(group, spec.beamLength, faceIn);
        const lineTotal = spec.qty * unitPrice;
        grandTotal += lineTotal;
        lines.push({
          groupId: group.id,
          groupName: group.name,
          type: "Step Beam",
          description: `${spec.beamLength}" L x ${spec.faceHeight} face Step Beam (${group.beamCapacity.toLocaleString()} lbs rating)`,
          partKey: "beam",
          partNo: beamSpecPartNumber(group, spec.beamLength, faceIn),
          qty: spec.qty,
          unitPrice,
          weightLb: beamWeightLb(spec.beamLength, faceIn),
          lineTotal,
        });
      }
    };

    for (const p of parts) {
      if (p.qty <= 0) continue;
      const partKey = p.key as PartKey;
      const unitPrice = quoteUnitPrice(group, partKey);
      const lineTotal = p.qty * unitPrice;
      grandTotal += lineTotal;
      const partNo = bomPartNumber(group, partKey);
      const weightLb = isSizedPart(partKey) ? componentWeightLb(group, partKey) : null;
      lines.push({
        groupId: group.id,
        groupName: group.name,
        type: p.type,
        description: p.desc,
        partKey: p.key,
        partNo,
        qty: p.qty,
        unitPrice,
        weightLb,
        lineTotal,
      });
      if (p.key === "upright") emitBeamLines();
    }

  }

  let sglPosts = 0;
  let dblPosts = 0;
  let bollardQty = 0;
  const sglRails: Record<number, number> = {};
  const dblRails: Record<number, number> = {};
  for (const el of safety) {
    if (el.type === "bollard") {
      bollardQty++;
      continue;
    }
    const spec = guardRailSpec(el);
    if (el.type === "guard_rail_single") {
      sglPosts += spec.posts;
      sglRails[spec.lengthFt] = (sglRails[spec.lengthFt] || 0) + spec.rails;
    }
    if (el.type === "guard_rail_double") {
      dblPosts += spec.posts;
      dblRails[spec.lengthFt] = (dblRails[spec.lengthFt] || 0) + spec.rails;
    }
  }

  const pushSafety = (
    key: BomLine["partKey"],
    type: string,
    desc: string,
    partNo: string,
    qty: number,
    unitPrice: number,
    weightLb: number | null = null,
  ) => {
    if (qty <= 0) return;
    const lineTotal = qty * unitPrice;
    grandTotal += lineTotal;
    lines.push({
      groupId: "SAFETY",
      groupName: "Safety barriers",
      type,
      description: desc,
      partKey: key,
      partNo,
      qty,
      unitPrice,
      weightLb,
      lineTotal,
    });
  };

  pushSafety(
    "sgrPost",
    SAFETY_PRICES.sgrPost.label,
    SAFETY_PRICES.sgrPost.desc,
    SAFETY_PRICES.sgrPost.partNo,
    sglPosts,
    SAFETY_PRICES.sgrPost.price,
    guardPostWeightLb(19),
  );
  Object.entries(sglRails).forEach(([len, qty]) => {
    const spec = guardRailSpec({
      type: "guard_rail_single",
      sectionLengthFt: Number(len),
      numSections: 1,
    });
    pushSafety(
      "sgrRail",
      SAFETY_PRICES.sgrRail.label,
      `${len}' ${SAFETY_PRICES.sgrRail.desc}`,
      spec.partNo,
      qty,
      guardRailUnitPrice(spec.lengthFt),
      guardRailWeightLb(spec.lengthFt),
    );
  });
  pushSafety(
    "dgrPost",
    SAFETY_PRICES.dgrPost.label,
    SAFETY_PRICES.dgrPost.desc,
    SAFETY_PRICES.dgrPost.partNo,
    dblPosts,
    SAFETY_PRICES.dgrPost.price,
    guardPostWeightLb(43),
  );
  Object.entries(dblRails).forEach(([len, qty]) => {
    const spec = guardRailSpec({
      type: "guard_rail_double",
      sectionLengthFt: Number(len),
      numSections: 1,
    });
    pushSafety(
      "dgrRail",
      SAFETY_PRICES.dgrRail.label,
      `${len}' ${SAFETY_PRICES.dgrRail.desc}`,
      spec.partNo,
      qty,
      guardRailUnitPrice(spec.lengthFt),
      guardRailWeightLb(spec.lengthFt),
    );
  });
  pushSafety("bollard", SAFETY_PRICES.bollard.label, SAFETY_PRICES.bollard.desc, SAFETY_PRICES.bollard.partNo, bollardQty, SAFETY_PRICES.bollard.price);

  // Chain-link fence: fabric by linear ft at height, line posts at <=10 ft
  // on center, terminal posts at ends/corners, top rail in 21 ft lengths.
  // Prices are placeholders in line with the safety-barrier estimates.
  for (const total of fenceBomTotals(fences)) {
    const pushFence = (
      key: BomLine["partKey"],
      type: string,
      desc: string,
      partNo: string,
      qty: number,
      unitPrice: number,
    ) => {
      if (qty <= 0) return;
      const lineTotal = qty * unitPrice;
      grandTotal += lineTotal;
      lines.push({
        groupId: "FENCE",
        groupName: "Chain-link fence",
        type,
        description: desc,
        partKey: key,
        partNo,
        qty,
        unitPrice,
        weightLb: null,
        lineTotal,
      });
    };
    pushFence(
      "clFabric",
      "Chain-Link Fabric",
      `${total.heightFt}' H chain-link fabric (per linear ft, gate openings deducted)`,
      `CLF-${total.heightFt * 12}`,
      total.fabricLf,
      4.5 + total.heightFt * 0.75,
    );
    pushFence(
      "clLinePost",
      "Fence Line Post",
      `${total.heightFt}' fence line post (max 10' on center)`,
      `CLP-L-${total.heightFt}`,
      total.linePosts,
      28,
    );
    pushFence(
      "clTerminalPost",
      "Fence Terminal Post",
      `${total.heightFt}' fence end/corner post`,
      `CLP-T-${total.heightFt}`,
      total.terminalPosts,
      42,
    );
    pushFence(
      "clTopRail",
      "Fence Top Rail",
      `1-3/8" top rail, 21' length (gate openings deducted)`,
      "CL-TR-21",
      total.topRailPieces,
      24,
    );
    pushFence(
      "clGatePost",
      "Fence Gate Post",
      `${total.heightFt}' gate post (2 per gate, heavier than terminal)`,
      `CLP-G-${total.heightFt}`,
      total.gatePosts,
      48,
    );
  }
  // Swing gates by width x fence height (10' = double swing), plus a
  // hinges/latch/drop-rod hardware set per gate. Placeholder prices.
  for (const gate of gateBomTotals(fences)) {
    const pushGate = (
      key: BomLine["partKey"],
      type: string,
      desc: string,
      partNo: string,
      unitPrice: number,
    ) => {
      const lineTotal = gate.count * unitPrice;
      grandTotal += lineTotal;
      lines.push({
        groupId: "FENCE",
        groupName: "Chain-link fence",
        type,
        description: desc,
        partKey: key,
        partNo,
        qty: gate.count,
        unitPrice,
        weightLb: null,
        lineTotal,
      });
    };
    pushGate(
      "clGate",
      "Chain-Link Gate",
      `${gate.widthFt}' W x ${gate.heightFt}' H ${gate.widthFt >= 10 ? "double-swing" : "swing"} gate frame + fabric`,
      `CLG-${gate.widthFt * 12}x${gate.heightFt * 12}`,
      160 + gate.widthFt * 38 + gate.heightFt * 24,
    );
    pushGate(
      "clGateHardware",
      "Gate Hardware Set",
      `Hinges, latch${gate.widthFt >= 10 ? ", drop rod" : ""} for ${gate.widthFt}' gate`,
      `CLG-HW-${gate.widthFt}`,
      gate.widthFt >= 10 ? 68 : 45,
    );
  }

  for (const extra of manual) {
    const line = manualLineToBom(extra);
    grandTotal += line.lineTotal;
    lines.push(line);
  }

  return { lines, grandTotal };
}
