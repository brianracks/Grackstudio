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

/**
 * Normalize OCR look-alikes in dimension text: curly/backtick primes,
 * doubled quotes for inches, comma decimals between digits.
 */
export function normalizeDimensionText(text: string): string {
  return text
    .replace(/[′`´‘’]/g, "'")
    .replace(/[″]/g, '"')
    .replace(/''/g, '"')
    .replace(/(\d),(\d)/g, "$1.$2")
    .trim();
}

function amount(raw: string | undefined): number {
  if (!raw) return 0;
  const fraction = /^(\d+)\s*\/\s*(\d+)$/.exec(raw.trim());
  if (fraction) return Number(fraction[1]) / Number(fraction[2]);
  const mixed = /^(\d+(?:\.\d+)?)\s+(\d+)\s*\/\s*(\d+)$/.exec(raw.trim());
  if (mixed) return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
  return Number(raw) || 0;
}

const NUM = String.raw`\d+(?:\.\d+)?(?:\s+\d+\s*\/\s*\d+)?|\d+\s*\/\s*\d+`;

/**
 * A dimension written as feet/inches in the formats drawings and OCR
 * actually produce: 14.1', 14.1 ft, 20'-0", 20' 0", 20 ft 6 in, 96",
 * 96 in, 8 ft, 10'-6 1/2". Label words around it ("14.1' End Gap") are
 * fine. Bare numbers are ignored.
 */
export function parseDimensionInches(text: string): number | null {
  const cleaned = normalizeDimensionText(text);
  if (cleaned.length > 40) return null;
  const feetInches = new RegExp(
    String.raw`(${NUM})\s*(?:'|ft\.?|feet)(?:\s*-?\s*(${NUM})\s*(?:"|in\.?|inches)?)?(?![\w])`,
    "i",
  ).exec(cleaned);
  if (feetInches) {
    const feet = amount(feetInches[1]);
    // A decimal-feet value (14.1') already includes its inches; only add a
    // separate inches part when feet is whole or inches were explicit.
    const inches = feetInches[2] ? amount(feetInches[2]) : 0;
    const total = feet * 12 + (Number.isInteger(feet) ? inches : 0);
    return total > 0 ? total : null;
  }
  // OCR often drops the feet prime: 20-0" means 20'-0".
  const dashFeet = /^(\d+)\s*-\s*(\d+(?:\.\d+)?)\s*"$/.exec(cleaned);
  if (dashFeet) return Number(dashFeet[1]) * 12 + Number(dashFeet[2]);
  const inches = new RegExp(String.raw`(${NUM})\s*(?:"|in\.?|inches)(?![\w])`, "i").exec(cleaned);
  if (inches) {
    const total = amount(inches[1]);
    return total > 0 ? total : null;
  }
  return null;
}
