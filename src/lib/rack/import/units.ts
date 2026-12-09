/** $INSUNITS → feet per drawing unit. Unknown codes are treated as inches. */
export function feetPerInsunits(code: number): {
  feetPerUnit: number;
  unitName: string;
  known: boolean;
} {
  switch (code) {
    case 1:
      return { feetPerUnit: 1 / 12, unitName: "inches", known: true };
    case 2:
      return { feetPerUnit: 1, unitName: "feet", known: true };
    case 4:
      return { feetPerUnit: 1 / 304.8, unitName: "millimeters", known: true };
    case 5:
      return { feetPerUnit: 1 / 30.48, unitName: "centimeters", known: true };
    case 6:
      return { feetPerUnit: 3.280839895013123, unitName: "meters", known: true };
    case 0:
      return { feetPerUnit: 1 / 12, unitName: "unitless (treated as inches)", known: false };
    default:
      return {
        feetPerUnit: 1 / 12,
        unitName: `unit code ${code} (treated as inches)`,
        known: false,
      };
  }
}

export interface PaperScale {
  feetPerInch: number;
  /** Feet represented by one PDF point (1/72 inch on the page). */
  feetPerPoint: number;
  note: string;
}

/**
 * Architectural and engineering scale notes.
 * `1/8" = 1'-0"` is 8 feet per paper inch. `1 in = 20 ft` is 20 feet per paper inch.
 */
export function parsePaperScale(text: string): PaperScale | null {
  const arch =
    /(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*(?:["″]|in(?:ch(?:es)?)?)?\s*=\s*(\d+(?:\.\d+)?)\s*['′]\s*-?\s*(\d+(?:\.\d+)?)?/i.exec(
      text,
    );
  if (arch) {
    const leftInches = Number(arch[1]) / Number(arch[2]);
    const rightFeet = Number(arch[3]) + (arch[4] ? Number(arch[4]) / 12 : 0);
    if (leftInches > 0 && rightFeet > 0) {
      const feetPerInch = rightFeet / leftInches;
      return {
        feetPerInch,
        feetPerPoint: feetPerInch / 72,
        note: text.trim(),
      };
    }
  }
  const plain = /1\s*(?:["″]|in(?:ch(?:es)?)?)\s*=\s*(\d+(?:\.\d+)?)\s*(?:['′]|ft|feet)\b/i.exec(
    text,
  );
  if (plain) {
    const feetPerInch = Number(plain[1]);
    if (feetPerInch > 0) {
      return { feetPerInch, feetPerPoint: feetPerInch / 72, note: text.trim() };
    }
  }
  return null;
}

/** A dimension written as feet-inches or inches. Bare numbers are ignored. */
export function parseDimensionInches(text: string): number | null {
  const cleaned = text.trim();
  const feet = /(\d+(?:\.\d+)?)\s*['′]\s*-?\s*(\d+(?:\.\d+)?)?\s*(?:["″]|in)?/i.exec(cleaned);
  if (feet && cleaned.length < 24) {
    return Number(feet[1]) * 12 + (feet[2] ? Number(feet[2]) : 0);
  }
  const inches = /^(\d+(?:\.\d+)?)\s*(?:["″]|in)\.?$/i.exec(cleaned);
  if (inches) return Number(inches[1]);
  return null;
}
