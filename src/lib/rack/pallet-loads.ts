export interface PalletLoad {
  /** Bottom reference, just above the floor or the beam the pallet sits on. */
  yBottom: number;
  cargoH: number;
}

/**
 * One load for the floor and one for every beam, including the top beam.
 * The top load uses the same opening as the level below it and is not cut
 * off at the upright, so it can stand above the frame the way a real load does.
 */
export function palletLoads(beamHeights: number[]): PalletLoad[] {
  const levels = beamHeights.filter((height) => Number.isFinite(height)).sort((a, b) => a - b);
  const loads: PalletLoad[] = [];
  for (let k = 0; k < levels.length + 1; k++) {
    const yBottom = k === 0 ? 0 : levels[k - 1] + 2.5;
    let yTop: number;
    if (k < levels.length) {
      yTop = levels[k] - 3;
    } else {
      const opening = k >= 2 ? levels[k - 1] - levels[k - 2] : 48;
      yTop = yBottom + Math.max(24, opening) - 5.5;
    }
    const cargoH = yTop - yBottom - 4.5;
    if (cargoH < 6) continue;
    loads.push({ yBottom, cargoH });
  }
  return loads;
}
