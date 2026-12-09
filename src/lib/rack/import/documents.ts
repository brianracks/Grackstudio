import { hydrateGroup } from "../geometry.ts";
import type { ConfigGroup } from "../types.ts";
import { mergeSpecs, parseRackSpec, specHasDetail } from "./specs.ts";
import type { RackSpec } from "./types.ts";

export interface SpecDocument {
  id: string;
  name: string;
  kind: "pdf" | "image" | "csv" | "xlsx" | "text";
  addedAt: number;
  /** Short extract shown in the project list. The original file is not kept. */
  notes: string;
  spec: RackSpec;
}

export function specDocumentId(): string {
  return `doc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function cells(line: string): string[] {
  return line.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((cell) => cell.trim().replace(/^"|"$/g, ""));
}

/** CSV or plain notes. Spreadsheet rows are joined into the same reader. */
export function parseSpecSheet(text: string): RackSpec {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return {};
  const header = cells(lines[0]).map((cell) => cell.toLowerCase());
  const column = (names: string[]) => header.findIndex((cell) => names.some((name) => cell.includes(name)));
  if (lines.length > 1 && header.length > 1 && column(["beam", "length", "height", "elev", "capacity"]) >= 0) {
    let spec: RackSpec = {};
    for (const line of lines.slice(1)) {
      const row = cells(line);
      const pick = (names: string[]) => {
        const index = column(names);
        return index >= 0 ? row[index] ?? "" : "";
      };
      const sentence = [
        pick(["beam", "length"]) ? `${pick(["beam", "length"])} beam` : "",
        pick(["depth"]),
        pick(["height", "upright"]),
        pick(["depth"]) && pick(["height", "upright"])
          ? `${pick(["depth"])} x ${pick(["height", "upright"])} frame`
          : "",
        pick(["capacity", "rating"]) ? `${pick(["capacity", "rating"])} lb beam` : "",
        pick(["elev", "level"]) ? `elev ${pick(["elev", "level"])}` : "",
        pick(["bay"]) ? `${pick(["bay"])} bays` : "",
      ]
        .filter(Boolean)
        .join(" ");
      spec = mergeSpecs(spec, parseRackSpec(sentence || line));
    }
    if (specHasDetail(spec)) return spec;
  }
  return lines.reduce<RackSpec>((spec, line) => mergeSpecs(spec, parseRackSpec(line)), {});
}

function close(actual: number, expected: number): boolean {
  return Math.abs(actual - expected) <= 1;
}

/** Update the racks a spec sheet describes. Other racks stay as they are. */
export function applySpecsToGroups(groups: ConfigGroup[], spec: RackSpec): ConfigGroup[] {
  if (!specHasDetail(spec)) return groups;
  const targets = groups.filter((group) => {
    if (spec.beamLengthIn != null) return close(group.beamLength, spec.beamLengthIn);
    return false;
  });
  const chosen = targets.length > 0 ? targets : spec.beamLengthIn == null ? groups : [];
  if (chosen.length === 0) return groups;
  return groups.map((group, index) => {
    if (!chosen.includes(group)) return group;
    const elevations = spec.elevationsIn?.filter((value) => value > 0);
    const next: ConfigGroup = {
      ...group,
      beamLength: spec.beamLengthIn ?? group.beamLength,
      uprightDepth: spec.frameDepthIn ?? group.uprightDepth,
      uprightHeight: spec.frameHeightIn ?? group.uprightHeight,
      beamCapacity: spec.beamCapacityLb ?? group.beamCapacity,
      uprightCapacityLb: spec.uprightCapacityLb ?? group.uprightCapacityLb,
      baysPerRow: spec.bays ?? group.baysPerRow,
      rowMultiplicity: spec.multiplicity ?? group.rowMultiplicity,
      isDoubleRow: (spec.multiplicity ?? group.rowMultiplicity) >= 2,
      beamLevels:
        elevations && elevations.length > 0
          ? elevations.map((height, level) => ({
              height,
              faceHeight: group.beamLevels[level]?.faceHeight ?? '4"',
              pinType: group.beamLevels[level]?.pinType ?? "4P",
              description: `Level ${level + 1}`,
            }))
          : group.beamLevels,
    };
    if (elevations && elevations.length > 0) {
      next.uprightHeight = Math.max(next.uprightHeight, ...elevations);
    }
    return hydrateGroup(next, index);
  });
}

export function describeSpec(spec: RackSpec): string {
  const parts: string[] = [];
  if (spec.beamLengthIn) parts.push(`${spec.beamLengthIn}" beam`);
  if (spec.beamCapacityLb) parts.push(`${spec.beamCapacityLb.toLocaleString()} lb beam`);
  if (spec.frameDepthIn && spec.frameHeightIn) {
    parts.push(`${spec.frameDepthIn}" × ${spec.frameHeightIn}" upright`);
  } else if (spec.frameHeightIn) parts.push(`${spec.frameHeightIn}" upright`);
  if (spec.uprightCapacityLb) parts.push(`${spec.uprightCapacityLb.toLocaleString()} lb upright`);
  if (spec.elevationsIn?.length) parts.push(`levels ${spec.elevationsIn.join(", ")}`);
  if (spec.bays) parts.push(`${spec.bays} bays`);
  return parts.join(" · ") || "No sizes found";
}
