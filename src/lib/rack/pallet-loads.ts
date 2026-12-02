export interface PalletLevel {
  height: number;
  /** Step-beam face height in inches. The pallet sits on the top of that face. */
  faceH: number;
}

export interface PalletLoad {
  /** Pallet bottom: the floor, or the top of the beam face. */
  seatY: number;
  cargoH: number;
}

export const PALLET_HEIGHT_IN = 5.5;

/**
 * One load on the floor and one on every beam, including the top beam.
 * The pallet bottom is the seat. Cargo starts on top of the 5.5 in pallet
 * and stops short of the beam above. The top load can stand above the frame.
 */
export function palletLoads(levelsIn: PalletLevel[]): PalletLoad[] {
  const levels = levelsIn
    .filter((level) => Number.isFinite(level.height))
    .map((level) => ({
      height: level.height,
      faceH: Number.isFinite(level.faceH) && level.faceH > 0 ? level.faceH : 4,
    }))
    .sort((a, b) => a.height - b.height);
  const loads: PalletLoad[] = [];
  for (let k = 0; k < levels.length + 1; k++) {
    const seatY = k === 0 ? 0 : levels[k - 1].height + levels[k - 1].faceH / 2;
    let cargoTop: number;
    if (k < levels.length) {
      const next = levels[k];
      cargoTop = next.height - next.faceH / 2 - 1;
    } else {
      const opening = k >= 2 ? levels[k - 1].height - levels[k - 2].height : 48;
      cargoTop = seatY + PALLET_HEIGHT_IN + Math.max(18, opening - PALLET_HEIGHT_IN - 6);
    }
    const cargoH = cargoTop - (seatY + PALLET_HEIGHT_IN);
    if (cargoH < 6) continue;
    loads.push({ seatY, cargoH });
  }
  return loads;
}
