import type { RackSpec } from "./types.ts";

const FRAME_DEPTHS = [24, 30, 36, 42, 48, 54, 60];

export function plainCadText(raw: string): string {
  return raw
    .replace(/\\P/gi, " ")
    .replace(/\\~/g, " ")
    .replace(/[{}]/g, " ")
    .replace(/\\[A-Za-z][^;]*;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function evenIn(n: number): number {
  return Math.round(n / 2) * 2;
}

/** Pull inch lengths out of a list such as `60", 120", 180"` or `5'-0", 10'`. */
export function parseElevationList(text: string): number[] {
  const found: number[] = [];
  const pattern =
    /(\d+(?:\.\d+)?)\s*['′]\s*-?\s*(\d+(?:\.\d+)?)?\s*(?:["″]|in)?|(\d+(?:\.\d+)?)\s*(?:["″]|in)?/gi;
  for (const match of text.matchAll(pattern)) {
    if (match[1]) {
      found.push(Number(match[1]) * 12 + (match[2] ? Number(match[2]) : 0));
    } else if (match[3]) {
      const value = Number(match[3]);
      if (value > 0) found.push(value);
    }
  }
  return found.map(evenIn).filter((n) => n > 0);
}

function isDepth(n: number): boolean {
  return FRAME_DEPTHS.some((depth) => Math.abs(depth - n) <= 1) || (n >= 24 && n <= 60);
}

function assignFrame(spec: RackSpec, a: number, b: number) {
  const aDepth = isDepth(a);
  const bDepth = isDepth(b);
  if (aDepth && !bDepth) {
    spec.frameDepthIn = a;
    spec.frameHeightIn = b;
  } else if (bDepth && !aDepth) {
    spec.frameDepthIn = b;
    spec.frameHeightIn = a;
  } else if (a <= b) {
    spec.frameDepthIn = a;
    spec.frameHeightIn = b;
  } else {
    spec.frameDepthIn = b;
    spec.frameHeightIn = a;
  }
}

/** Read beam, frame, and elevation wording from one note or a joined block of notes. */
export function parseRackSpec(raw: string): RackSpec {
  const text = plainCadText(raw);
  const spec: RackSpec = {};
  if (!text) return spec;

  const beam = /(\d+(?:\.\d+)?)\s*(?:["″]|in(?:ch(?:es)?)?)?\s*(?:long\s+)?beams?\b/i.exec(text);
  if (beam) spec.beamLengthIn = Number(beam[1]);

  const frame =
    /(\d+(?:\.\d+)?)\s*(?:["″]|in)?\s*[x×]\s*(\d+(?:\.\d+)?)\s*(?:["″]|in)?\s*(?:frames?|uprights?|frm)\b/i.exec(
      text,
    );
  if (frame) assignFrame(spec, Number(frame[1]), Number(frame[2]));

  const levels = /(\d+)\s*levels?\b(?:\s*(?:@|at)\s*([^.;\n]+))?/i.exec(text);
  if (levels) {
    spec.levelCount = Number(levels[1]);
    if (levels[2]) {
      const list = parseElevationList(levels[2]);
      if (list.length > 0) spec.elevationsIn = list;
    }
  }

  const elev = /\belev(?:ations?)?\b\s*[:=]?\s*([0-9.'"′″,\s/-]+)/i.exec(text);
  if (elev) {
    const list = parseElevationList(elev[1]);
    if (list.length > 0) spec.elevationsIn = list;
  }

  if (/\b(?:double(?:\s+row)?|back[-\s]?to[-\s]?back|b2b)\b/i.test(text)) spec.multiplicity = 2;
  if (/\btriple(?:\s+row)?\b/i.test(text)) spec.multiplicity = 3;
  if (/\bquadruple(?:\s+row)?\b/i.test(text)) spec.multiplicity = 4;

  const bays = /(\d+)\s*bays?\b/i.exec(text);
  if (bays) spec.bays = Number(bays[1]);

  const beamCap =
    /beam[^\d]{0,24}(\d[\d,]*)\s*(?:lb|lbs|#)?\b|(\d[\d,]*)\s*(?:lb|lbs|#)\s*beams?\b|(?:capacity|rating)[^\d]{0,12}(\d[\d,]*)\s*(?:lb|lbs|#)?/i.exec(
      text,
    );
  if (beamCap && /beam|capacity|rating/i.test(text) && !/upright|frame/i.test(beamCap[0])) {
    const raw = (beamCap[1] || beamCap[2] || beamCap[3] || "").replace(/,/g, "");
    if (Number(raw) > 0) spec.beamCapacityLb = Number(raw);
  }
  const uprightCap =
    /(?:upright|frame)[^\d]{0,24}(\d[\d,]*)\s*(?:lb|lbs|#)\b|(\d[\d,]*)\s*(?:lb|lbs|#)\s*(?:upright|frame)/i.exec(
      text,
    );
  if (uprightCap) {
    const raw = (uprightCap[1] || uprightCap[2] || "").replace(/,/g, "");
    if (Number(raw) >= 1000) spec.uprightCapacityLb = Number(raw);
  }

  return spec;
}

export function specHasDetail(spec: RackSpec): boolean {
  return (
    spec.beamLengthIn != null ||
    spec.beamCapacityLb != null ||
    spec.frameDepthIn != null ||
    spec.frameHeightIn != null ||
    spec.uprightCapacityLb != null ||
    (spec.elevationsIn != null && spec.elevationsIn.length > 0) ||
    spec.levelCount != null ||
    spec.bays != null ||
    spec.multiplicity != null
  );
}

export function mergeSpecs(base: RackSpec, extra: RackSpec): RackSpec {
  return {
    beamLengthIn: base.beamLengthIn ?? extra.beamLengthIn,
    beamCapacityLb: base.beamCapacityLb ?? extra.beamCapacityLb,
    frameDepthIn: base.frameDepthIn ?? extra.frameDepthIn,
    frameHeightIn: base.frameHeightIn ?? extra.frameHeightIn,
    uprightCapacityLb: base.uprightCapacityLb ?? extra.uprightCapacityLb,
    elevationsIn:
      base.elevationsIn && base.elevationsIn.length > 0 ? base.elevationsIn : extra.elevationsIn,
    levelCount: base.levelCount ?? extra.levelCount,
    bays: base.bays ?? extra.bays,
    multiplicity: base.multiplicity ?? extra.multiplicity,
    label: base.label ?? extra.label,
  };
}

/** Attribute tag + value, for example tag `BEAM` and value `96"`. */
export function specFromAttribute(tag: string, value: string): RackSpec {
  const label = `${tag} ${value}`.trim();
  const direct = parseRackSpec(`${value} ${tag}`);
  if (specHasDetail(direct)) return direct;
  const upper = tag.toUpperCase();
  const numeric = parseElevationList(value);
  const spec: RackSpec = {};
  if (/BEAM|BAY.?LEN/.test(upper) && numeric[0]) spec.beamLengthIn = numeric[0];
  else if (/DEPTH|FRAME.?D|UPRIGHT.?D/.test(upper) && numeric[0]) spec.frameDepthIn = numeric[0];
  else if (/HEIGHT|FRAME.?H|UPRIGHT.?H/.test(upper) && numeric[0]) spec.frameHeightIn = numeric[0];
  else if (/ELEV/.test(upper) && numeric.length) spec.elevationsIn = numeric;
  else if (/LEVEL/.test(upper)) {
    const count = /(\d+)/.exec(value);
    if (count) spec.levelCount = Number(count[1]);
    if (numeric.length > 1) spec.elevationsIn = numeric;
  } else if (/BAY/.test(upper)) {
    const count = /(\d+)/.exec(value);
    if (count) spec.bays = Number(count[1]);
  }
  if (specHasDetail(spec)) spec.label = label;
  return spec;
}
