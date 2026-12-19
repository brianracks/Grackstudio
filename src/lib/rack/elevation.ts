import { formatInches } from "@/lib/utils";
import type { ConfigGroup } from "./types";
import { resolveBay } from "./bay-config.ts";

/** Wire-deck grid + front waterfall edge color in the front elevation. */
export const WIRE_DECK_COLOR = "#0284c7";

export interface BeamHit {
  idx: number;
  bay?: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ElevationDraw {
  hits: BeamHit[];
  /** Pixels per inch for the frame. Drag math uses this, not a separate estimate. */
  scale: number;
}

interface Layout {
  scale: number;
  uprightPxH: number;
  sideX: number;
  frontX: number;
  sideW: number;
  frontW: number;
  groundY: number;
  colWidth: number;
  roomForSideCallouts: boolean;
}

function layoutElevation(
  width: number,
  height: number,
  group: ConfigGroup,
  showDimensions: boolean,
  showLabels: boolean,
): Layout {
  const upright = Math.max(1, group.uprightHeight);
  const depth = Math.max(1, group.uprightDepth);
  const beam = Math.max(1, group.beamLength);
  const narrow = width < 720;
  const header = 46;
  const caption = 32;
  const pad = narrow ? 6 : Math.max(16, Math.min(40, width * 0.03));
  const dim = showDimensions ? (narrow ? 16 : 36) : 4;
  // On a phone the callouts sit inside the bay, so they do not steal width from the rack.
  const labels = showLabels && !narrow ? 112 : 4;
  // Narrow screens need a little daylight between the side-view post and the
  // front-elevation post. 22px is enough to separate them without a big scale hit.
  const gap = narrow ? 22 : Math.min(56, Math.max(28, width * 0.045));
  const scaleW = Math.max(1, width - pad * 2 - dim - gap - labels) / (depth + beam);
  const scaleH = Math.max(1, height - header - caption - 8) / upright;
  const scale = Math.max(0.35, Math.min(scaleW, scaleH));
  const uprightPxH = upright * scale;
  const sideW = depth * scale;
  const frontW = beam * scale;
  const contentW = dim + sideW + gap + frontW + (showLabels && !narrow ? labels : 0);
  const sideX = Math.max(pad + dim, (width - contentW) / 2 + dim);
  const block = uprightPxH + caption;
  const region = Math.max(block, height - header);
  const frameTop = header + (region - block) / 2;
  return {
    scale,
    uprightPxH,
    sideW,
    frontW,
    sideX,
    frontX: sideX + sideW + gap,
    groundY: frameTop + uprightPxH,
    colWidth: Math.max(4, Math.min(14, 3.2 * scale)),
    roomForSideCallouts: showLabels && !narrow,
  };
}

function drawGround(
  ctx: CanvasRenderingContext2D,
  x0: number,
  x1: number,
  groundY: number,
) {
  ctx.strokeStyle = "#334155";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x0, groundY);
  ctx.lineTo(x1, groundY);
  ctx.stroke();
  ctx.strokeStyle = "#94a3b8";
  ctx.lineWidth = 1;
  for (let x = x0; x < x1 - 4; x += 14) {
    ctx.beginPath();
    ctx.moveTo(x, groundY);
    ctx.lineTo(x - 6, groundY + 8);
    ctx.stroke();
  }
}

function drawUprights(
  ctx: CanvasRenderingContext2D,
  x: number,
  width: number,
  groundY: number,
  uprightPxH: number,
  colWidth: number,
  color: string,
  protectors: boolean,
  scale: number,
) {
  ctx.fillStyle = color;
  ctx.fillRect(x, groundY - uprightPxH, colWidth, uprightPxH);
  ctx.fillRect(x + width - colWidth, groundY - uprightPxH, colWidth, uprightPxH);
  ctx.fillStyle = "#475569";
  ctx.fillRect(x - 3, groundY - 4, colWidth + 6, 4);
  ctx.fillRect(x + width - colWidth - 3, groundY - 4, colWidth + 6, 4);
  if (protectors) {
    const bootH = Math.max(8, 12 * scale);
    ctx.fillStyle = "#eab308";
    ctx.fillRect(x - 2, groundY - bootH, colWidth + 4, bootH);
    ctx.fillRect(x + width - colWidth - 2, groundY - bootH, colWidth + 4, bootH);
  }
}

export function drawElevation(
  ctx: CanvasRenderingContext2D,
  opts: {
    width: number;
    height: number;
    group: ConfigGroup;
    showDimensions: boolean;
    showLabels: boolean;
    selectedBeamIdx?: number | null;
  },
): ElevationDraw {
  const { width, height, group, showDimensions, showLabels, selectedBeamIdx = null } = opts;
  const hits: BeamHit[] = [];
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "#e8eef4";
  ctx.fillRect(0, 0, width, height);

  const layout = layoutElevation(width, height, group, showDimensions, showLabels);
  const {
    scale,
    uprightPxH,
    sideX,
    frontX,
    sideW,
    frontW,
    groundY,
    colWidth,
    roomForSideCallouts,
  } = layout;
  const groundSide = groundY;
  const groundFront = groundY;

  ctx.fillStyle = "#0f1720";
  ctx.font = "700 12px 'Source Sans 3', sans-serif";
  ctx.textAlign = "left";
  ctx.fillText("SOURCE 4 INDUSTRIES  ·  RACKCRAFT", 12, 18);
  ctx.font = "500 11px 'Source Code Pro', monospace";
  ctx.fillStyle = "#64748b";
  ctx.fillText(`${group.manufacturer}  ·  ${group.basePlate}  ·  1-bay profile`, 12, 34);

  drawGround(ctx, sideX - 6, frontX + frontW + 8, groundY);

  drawUprights(
    ctx,
    sideX,
    sideW,
    groundSide,
    uprightPxH,
    colWidth,
    group.uprightColor,
    group.hasColumnProtectors,
    scale,
  );

  ctx.strokeStyle = "#475569";
  ctx.lineWidth = Math.max(1.5, Math.min(3, scale * 0.8));
  const botHorizY = groundSide - 6 * scale;
  const topHorizY = groundSide - uprightPxH + 6 * scale;
  ctx.beginPath();
  ctx.moveTo(sideX + colWidth, botHorizY);
  ctx.lineTo(sideX + sideW - colWidth, botHorizY);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(sideX + colWidth, topHorizY);
  ctx.lineTo(sideX + sideW - colWidth, topHorizY);
  ctx.stroke();

  const braceSpanPx = botHorizY - topHorizY;
  const numPanels = Math.max(2, Math.round(group.uprightHeight / 48));
  const panelHeightPx = braceSpanPx / numPanels;
  let currY = botHorizY;
  let currentX = sideX + sideW - colWidth;
  let nextX = sideX + colWidth;
  for (let i = 0; i < numPanels; i++) {
    const nextY = i === numPanels - 1 ? topHorizY : currY - panelHeightPx;
    ctx.beginPath();
    ctx.moveTo(currentX, currY);
    ctx.lineTo(nextX, nextY);
    ctx.stroke();
    if (i < numPanels - 1) {
      ctx.beginPath();
      ctx.moveTo(sideX + colWidth, nextY);
      ctx.lineTo(sideX + sideW - colWidth, nextY);
      ctx.stroke();
    }
    currY = nextY;
    const tmp = currentX;
    currentX = nextX;
    nextX = tmp;
  }

  const sideTitle = "SIDE VIEW";
  const sideSub = `${group.uprightDepth}" FRAME DEPTH`;
  const frontTitle = `FRONT ELEVATION (${group.id})`;
  const frontSub = `${group.beamLength}" CLEAR (${Math.round(group.beamLength / 12)} FT)`;
  ctx.font = "600 12px 'Source Sans 3', sans-serif";
  const sideTitleW = ctx.measureText(sideTitle).width;
  const frontTitleW = ctx.measureText(frontTitle).width;
  ctx.font = "500 11px 'Source Code Pro', monospace";
  const sideSubW = ctx.measureText(sideSub).width;
  const frontSubW = ctx.measureText(frontSub).width;
  const sideHalf = Math.max(sideTitleW, sideSubW) / 2;
  const frontHalf = Math.max(frontTitleW, frontSubW) / 2;
  let sideCaptionX = sideX + sideW / 2;
  let frontCaptionX = frontX + frontW / 2;
  const captionGap = 10;
  if (sideCaptionX + sideHalf + captionGap > frontCaptionX - frontHalf) {
    const overlap = sideCaptionX + sideHalf + captionGap - (frontCaptionX - frontHalf);
    sideCaptionX -= overlap / 2;
    frontCaptionX += overlap / 2;
  }
  sideCaptionX = Math.max(sideHalf + 4, Math.min(sideCaptionX, width - sideHalf - 4));
  frontCaptionX = Math.max(frontHalf + 4, Math.min(frontCaptionX, width - frontHalf - 4));

  ctx.fillStyle = "#0f1720";
  ctx.font = "600 12px 'Source Sans 3', sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(sideTitle, sideCaptionX, groundSide + 16);
  ctx.font = "500 11px 'Source Code Pro', monospace";
  ctx.fillStyle = "#0e7490";
  ctx.fillText(sideSub, sideCaptionX, groundSide + 30);

  drawUprights(
    ctx,
    frontX,
    frontW,
    groundFront,
    uprightPxH,
    colWidth,
    group.uprightColor,
    group.hasColumnProtectors,
    scale,
  );

  const externalLabels = roomForSideCallouts && frontX + frontW + 100 < width;
  const levels = group.beamLevels.map((lvl, idx) => ({ lvl, idx }));
  const occupied: Array<{ y: number; h: number }> = [];

  for (const { lvl, idx } of [...levels].sort((a, b) => b.lvl.height - a.lvl.height)) {
    const beamY = groundFront - lvl.height * scale;
    const faceInches = Number.parseFloat(lvl.faceHeight) || 5;
    const beamPxH = Math.max(6, faceInches * scale);
    const isSel = selectedBeamIdx === idx;

    hits.push({
      idx,
      x: frontX,
      y: beamY - 10,
      w: frontW,
      h: beamPxH + 20,
    });

    if (isSel) {
      ctx.fillStyle = "rgba(45, 138, 78, 0.18)";
      ctx.fillRect(frontX - 6, beamY - 6, frontW + 12, beamPxH + 12);
      ctx.strokeStyle = "#2d8a4e";
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(frontX - 6, beamY - 6, frontW + 12, beamPxH + 12);
      ctx.setLineDash([]);
    }

    ctx.fillStyle = group.beamColor;
    ctx.fillRect(frontX + colWidth, beamY, frontW - colWidth * 2, beamPxH);
    ctx.fillStyle = "#475569";
    ctx.fillRect(frontX, beamY - 2, colWidth + 2, beamPxH + 4);
    ctx.fillRect(frontX + frontW - colWidth - 2, beamY - 2, colWidth + 2, beamPxH + 4);

    if (group.deckingType === "Wire Decking" || group.deckingType === "ProDeck (Punched Steel)") {
      const deckThickness = Math.max(3, Math.min(8, 1.25 * scale));
      const deckY = beamY - deckThickness;
      const deckX = frontX + colWidth;
      const deckW = frontW - colWidth * 2;
      ctx.fillStyle = "rgba(2, 132, 199, 0.16)";
      ctx.fillRect(deckX, deckY, deckW, deckThickness);
      ctx.strokeStyle = WIRE_DECK_COLOR;
      ctx.lineWidth = 1.4;
      ctx.strokeRect(deckX, deckY, deckW, deckThickness);
      // Front waterfall edge: the deck wraps over the beam face, so the
      // vertical wires drop in front of the beam and end in one horizontal
      // wire running the full bay width.
      const waterfallY = beamY + beamPxH * 0.45;
      const wireSpacing = Math.max(8, 8 * Math.min(scale, 2));
      for (let wx = deckX + 6; wx < deckX + deckW - 4; wx += wireSpacing) {
        ctx.beginPath();
        ctx.moveTo(wx, deckY);
        ctx.lineTo(wx, waterfallY);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(deckX, waterfallY);
      ctx.lineTo(deckX + deckW, waterfallY);
      ctx.stroke();
    } else if (group.deckingType === "Pallet Supports") {
      const numSupports = group.beamLength >= 144 ? 4 : 3;
      const suppSpacing = (frontW - colWidth * 2) / (numSupports + 1);
      ctx.fillStyle = "#334155";
      for (let s = 1; s <= numSupports; s++) {
        const sx = frontX + colWidth + s * suppSpacing - 3;
        ctx.fillRect(sx, beamY - 3, 6, beamPxH + 3);
      }
    } else if (group.deckingType === "Wood Decking") {
      ctx.fillStyle = "#b45309";
      ctx.fillRect(frontX + colWidth, beamY - 4, frontW - colWidth * 2, 4);
    }

    if (!showLabels) continue;
    const text = `${lvl.faceHeight} ${lvl.pinType} @ ${lvl.height}"`;
    if (externalLabels) {
      const badgeX = frontX + frontW + 14;
      ctx.fillStyle = isSel ? "#dcfce7" : "#ffffff";
      ctx.strokeStyle = isSel ? "#2d8a4e" : "#0284c7";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(badgeX, beamY - 10, 100, 20, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = isSel ? "#166534" : "#0284c7";
      ctx.font = "700 11px 'Source Code Pro', monospace";
      ctx.textAlign = "left";
      ctx.fillText(text, badgeX + 6, beamY + 4);
      ctx.strokeStyle = isSel ? "#2d8a4e" : "#0284c7";
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(frontX + frontW, beamY + beamPxH / 2);
      ctx.lineTo(badgeX, beamY);
      ctx.stroke();
      ctx.setLineDash([]);
      continue;
    }

    const badgeH = 18;
    const badgeW = Math.min(frontW - 12, 128);
    const badgeX = frontX + (frontW - badgeW) / 2;
    let badgeY = beamY - badgeH - 6;
    for (const box of occupied) {
      if (badgeY < box.y + box.h + 2 && badgeY + badgeH > box.y) {
        badgeY = box.y + box.h + 2;
      }
    }
    if (badgeY < groundFront - uprightPxH + 4) badgeY = beamY + beamPxH + 4;
    if (badgeY + badgeH > groundFront - 4) continue;
    occupied.push({ y: badgeY, h: badgeH });
    ctx.fillStyle = isSel ? "#dcfce7" : "#ffffff";
    ctx.strokeStyle = isSel ? "#2d8a4e" : "#0284c7";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(badgeX, badgeY, badgeW, badgeH, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = isSel ? "#166534" : "#0284c7";
    ctx.font = "700 11px 'Source Code Pro', monospace";
    ctx.textAlign = "center";
    ctx.fillText(text, badgeX + badgeW / 2, badgeY + 13);
  }

  ctx.fillStyle = "#0f1720";
  ctx.font = "600 12px 'Source Sans 3', sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(frontTitle, frontCaptionX, groundFront + 16);
  ctx.font = "500 11px 'Source Code Pro', monospace";
  ctx.fillStyle = "#0e7490";
  ctx.fillText(frontSub, frontCaptionX, groundFront + 30);

  if (showDimensions) {
    ctx.strokeStyle = "#b45309";
    ctx.fillStyle = "#b45309";
    ctx.lineWidth = 1.2;
    ctx.font = "700 11px 'Source Code Pro', monospace";
    const dimLabel = `${group.uprightHeight}" (${formatInches(group.uprightHeight)} FRAME)`;
    const dimMetrics = ctx.measureText(dimLabel);
    const dimAscent = dimMetrics.actualBoundingBoxAscent || 9;
    const dimX = sideX - 14;
    ctx.beginPath();
    ctx.moveTo(dimX, groundSide);
    ctx.lineTo(dimX, groundSide - uprightPxH);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(dimX - 4, groundSide);
    ctx.lineTo(dimX + 4, groundSide);
    ctx.moveTo(dimX - 4, groundSide - uprightPxH);
    ctx.lineTo(dimX + 4, groundSide - uprightPxH);
    ctx.stroke();
    ctx.save();
    // Rotated text grows to the left of the anchor. Keep that edge on the canvas.
    ctx.translate(Math.max(dimAscent + 3, dimX - 11), groundSide - uprightPxH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = "center";
    ctx.fillText(dimLabel, 0, 0);
    ctx.restore();
  }

  return { hits, scale };
}

export interface BayHit {
  bay: number;
  x: number;
  w: number;
}

export interface RowElevationDraw extends ElevationDraw {
  bayHits: BayHit[];
  visibleBays: number;
  /** Full content width in px (canvas may extend past the viewport). */
  contentWidth: number;
  /** Bay span x positions in canvas px, left to right (length = bays + 1). */
  postXs: number[];
}

export type ElevationZoomMode = "bay" | "fit";

export interface RowElevationMetrics {
  scale: number;
  contentWidth: number;
  /** Left edge of bay 1 in canvas px. */
  frontX: number;
  rowIn: number;
  bayLengths: number[];
}

/**
 * Scale/content width for a row elevation. "bay" mode uses the single-bay
 * scale (one default-length bay fills the viewport width, capped by height)
 * so connected bays run off the right edge and scroll; "fit" scales the
 * whole row into the viewport.
 */
export function rowElevationMetrics(opts: {
  viewportWidth: number;
  height: number;
  group: ConfigGroup;
  rowIndex: number;
  showDimensions: boolean;
  mode: ElevationZoomMode;
}): RowElevationMetrics {
  const { viewportWidth, height, group, rowIndex, showDimensions, mode } = opts;
  const bays = Array.from({ length: Math.max(1, group.baysPerRow) }, (_, b) =>
    resolveBay(group, rowIndex, b),
  );
  const bayLengths = bays.map((b) => b.beamLength);
  const rowIn = bayLengths.reduce((sum, len) => sum + len, 0);
  const upright = Math.max(1, group.uprightHeight);
  const depth = Math.max(1, group.uprightDepth);
  const wide = viewportWidth >= 900;
  const header = 42;
  const caption = 30;
  const pad = viewportWidth < 720 ? 6 : 18;
  const dim = showDimensions ? 26 : 4;
  const gap = wide && mode === "fit" ? 44 : 0;
  const sideIn = wide && mode === "fit" ? depth : 0;
  const scaleH = Math.max(1, height - header - caption - 8) / upright;
  const refIn = mode === "fit" ? sideIn + rowIn : Math.max(1, group.beamLength);
  const scaleW = Math.max(1, viewportWidth - pad * 2 - dim - gap) / Math.max(1, refIn);
  const scale = Math.max(0.05, Math.min(scaleW, scaleH));
  const frontX = pad + dim + sideIn * scale + gap;
  const contentWidth = mode === "fit" ? viewportWidth : Math.max(viewportWidth, frontX + rowIn * scale + pad + 8);
  return { scale, contentWidth, frontX, rowIn, bayLengths };
}

/**
 * Front elevation of one full row: every bay at its own beam length with
 * its own beam elevations, fit to the canvas width so long rows stay
 * readable on a phone. The side frame view only appears on wide screens.
 */
export function drawRowElevation(
  ctx: CanvasRenderingContext2D,
  opts: {
    width: number;
    height: number;
    group: ConfigGroup;
    rowIndex: number;
    showDimensions: boolean;
    showLabels: boolean;
    selectedBay?: number;
    selectedBeamIdx?: number | null;
    /** Visible viewport width; canvas `width` may be wider in bay mode. */
    viewportWidth?: number;
    mode?: ElevationZoomMode;
  },
): RowElevationDraw {
  const { width, height, group, rowIndex, showDimensions, showLabels } = opts;
  const viewportWidth = opts.viewportWidth ?? width;
  const mode = opts.mode ?? "fit";
  const selectedBay = opts.selectedBay ?? 0;
  const selectedBeamIdx = opts.selectedBeamIdx ?? null;
  const hits: BeamHit[] = [];
  const bayHits: BayHit[] = [];
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "#e8eef4";
  ctx.fillRect(0, 0, width, height);

  const bays = Array.from({ length: Math.max(1, group.baysPerRow) }, (_, b) =>
    resolveBay(group, rowIndex, b),
  );
  const metrics = rowElevationMetrics({ viewportWidth, height, group, rowIndex, showDimensions, mode });
  const rowIn = metrics.rowIn;
  const upright = Math.max(1, group.uprightHeight);
  const depth = Math.max(1, group.uprightDepth);
  const wide = viewportWidth >= 900 && mode === "fit";
  const header = 42;
  const caption = 30;
  const scale = metrics.scale;
  const uprightPxH = upright * scale;
  const sideW = wide ? depth * scale : 0;
  const rowW = rowIn * scale;
  const frontX = metrics.frontX;
  const startX = frontX - sideW - (wide ? 44 : 0);
  const sideX = startX;
  const block = uprightPxH + caption;
  const region = Math.max(block, height - header);
  const groundY = header + (region - block) / 2 + uprightPxH;
  const colWidth = Math.max(2.5, Math.min(12, 3.2 * scale));

  ctx.fillStyle = "#0f1720";
  ctx.font = "700 12px 'Source Sans 3', sans-serif";
  ctx.textAlign = "left";
  ctx.fillText("SOURCE 4 INDUSTRIES  ·  RACKCRAFT", 12, 18);
  ctx.font = "500 11px 'Source Code Pro', monospace";
  ctx.fillStyle = "#64748b";
  ctx.fillText(
    viewportWidth < 720
      ? `${group.manufacturer}  ·  Row ${rowIndex + 1} of ${group.numRows}  ·  ${bays.length} bays  ·  ${Math.round(rowIn / 12)} ft`
      : `${group.manufacturer}  ·  ${group.basePlate}  ·  Row ${rowIndex + 1} of ${group.numRows}  ·  ${bays.length} bays  ·  ${Math.round(rowIn / 12)} ft row`,
    12,
    34,
  );

  drawGround(ctx, startX - 6, frontX + rowW + 8, groundY);

  if (wide) {
    drawUprights(ctx, sideX, sideW, groundY, uprightPxH, colWidth, group.uprightColor, group.hasColumnProtectors, scale);
    ctx.strokeStyle = "#475569";
    ctx.lineWidth = Math.max(1.5, Math.min(3, scale * 0.8));
    const botY = groundY - 6 * scale;
    const topY = groundY - uprightPxH + 6 * scale;
    const panels = Math.max(2, Math.round(upright / 48));
    let currY = botY;
    let currX = sideX + sideW - colWidth;
    let nextX = sideX + colWidth;
    for (let i = 0; i < panels; i++) {
      const nextY = i === panels - 1 ? topY : currY - (botY - topY) / panels;
      ctx.beginPath();
      ctx.moveTo(currX, currY);
      ctx.lineTo(nextX, nextY);
      ctx.stroke();
      if (i < panels - 1) {
        ctx.beginPath();
        ctx.moveTo(sideX + colWidth, nextY);
        ctx.lineTo(sideX + sideW - colWidth, nextY);
        ctx.stroke();
      }
      currY = nextY;
      [currX, nextX] = [nextX, currX];
    }
    ctx.fillStyle = "#0f1720";
    ctx.font = "600 12px 'Source Sans 3', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("SIDE VIEW", sideX + sideW / 2, groundY + 16);
    ctx.font = "500 11px 'Source Code Pro', monospace";
    ctx.fillStyle = "#0e7490";
    ctx.fillText(`${group.uprightDepth}" FRAME DEPTH`, sideX + sideW / 2, groundY + 30);
  }

  // Bay spans, left to right.
  const postXs: number[] = [frontX];
  for (const bay of bays) postXs.push(postXs[postXs.length - 1] + bay.beamLength * scale);

  // Selected bay highlight behind everything.
  if (bays[selectedBay]) {
    ctx.fillStyle = "rgba(45, 138, 78, 0.10)";
    ctx.fillRect(postXs[selectedBay], groundY - uprightPxH, postXs[selectedBay + 1] - postXs[selectedBay], uprightPxH);
    ctx.strokeStyle = "#2d8a4e";
    ctx.lineWidth = 1.6;
    ctx.setLineDash([5, 4]);
    ctx.strokeRect(postXs[selectedBay], groundY - uprightPxH, postXs[selectedBay + 1] - postXs[selectedBay], uprightPxH);
    ctx.setLineDash([]);
  }

  // Beams per bay (each bay has its own levels/elevations).
  bays.forEach((bay, b) => {
    const x0 = postXs[b];
    const bayW = postXs[b + 1] - x0;
    bayHits.push({ bay: b, x: x0, w: bayW });
    bay.beamLevels.forEach((lvl, idx) => {
      const beamY = groundY - lvl.height * scale;
      const faceInches = Number.parseFloat(lvl.faceHeight) || 5;
      const beamPxH = Math.max(4, faceInches * scale);
      const isSel = b === selectedBay && selectedBeamIdx === idx;
      hits.push({ idx, bay: b, x: x0, y: beamY - 10, w: bayW, h: beamPxH + 20 } as BeamHit);
      if (isSel) {
        ctx.fillStyle = "rgba(45, 138, 78, 0.20)";
        ctx.fillRect(x0 - 3, beamY - 5, bayW + 6, beamPxH + 10);
      }
      ctx.fillStyle = group.beamColor;
      ctx.fillRect(x0 + colWidth / 2, beamY, Math.max(2, bayW - colWidth), beamPxH);
      if (group.deckingType === "Wire Decking" || group.deckingType === "ProDeck (Punched Steel)") {
        ctx.fillStyle = "rgba(2, 132, 199, 0.35)";
        ctx.fillRect(x0 + colWidth / 2, beamY - Math.max(2, 1.25 * scale), Math.max(2, bayW - colWidth), Math.max(2, 1.25 * scale));
      } else if (group.deckingType === "Wood Decking") {
        ctx.fillStyle = "#b45309";
        ctx.fillRect(x0 + colWidth / 2, beamY - 3, Math.max(2, bayW - colWidth), 3);
      }
      if (showLabels && b === selectedBay && idx === selectedBeamIdx && bayW > 44) {
        const text = `${lvl.faceHeight} @ ${lvl.height}"`;
        ctx.font = "700 10px 'Source Code Pro', monospace";
        const tw = ctx.measureText(text).width + 10;
        const bx = x0 + (bayW - tw) / 2;
        const by = Math.max(groundY - uprightPxH + 2, beamY - 20);
        ctx.fillStyle = isSel ? "#dcfce7" : "#ffffff";
        ctx.strokeStyle = isSel ? "#2d8a4e" : "#0284c7";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(bx, by, tw, 16, 4);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = isSel ? "#166534" : "#0284c7";
        ctx.textAlign = "center";
        ctx.fillText(text, bx + tw / 2, by + 12);
      }
    });
  });

  // Shared upright posts.
  for (const x of postXs) {
    ctx.fillStyle = group.uprightColor;
    ctx.fillRect(x - colWidth / 2, groundY - uprightPxH, colWidth, uprightPxH);
    ctx.fillStyle = "#475569";
    ctx.fillRect(x - colWidth / 2 - 3, groundY - 4, colWidth + 6, 4);
    if (group.hasColumnProtectors) {
      const bootH = Math.max(8, 12 * scale);
      ctx.fillStyle = "#eab308";
      ctx.fillRect(x - colWidth / 2 - 2, groundY - bootH, colWidth + 4, bootH);
    }
  }

  // Bay captions.
  ctx.textAlign = "center";
  bays.forEach((bay, b) => {
    const cx = (postXs[b] + postXs[b + 1]) / 2;
    const bayW = postXs[b + 1] - postXs[b];
    ctx.fillStyle = b === selectedBay ? "#166534" : "#0f1720";
    ctx.font = `${b === selectedBay ? "700" : "600"} 11px 'Source Sans 3', sans-serif`;
    if (bayW >= 26) ctx.fillText(`B${b + 1}`, cx, groundY + 15);
    ctx.font = "500 10px 'Source Code Pro', monospace";
    ctx.fillStyle = "#0e7490";
    if (bayW >= 40) ctx.fillText(`${bay.beamLength}"`, cx, groundY + 28);
  });

  if (showDimensions) {
    ctx.strokeStyle = "#b45309";
    ctx.fillStyle = "#b45309";
    ctx.lineWidth = 1.2;
    ctx.font = "700 11px 'Source Code Pro', monospace";
    const dimLabel = `${group.uprightHeight}" FRAME`;
    const dimX = startX - 12;
    ctx.beginPath();
    ctx.moveTo(dimX, groundY);
    ctx.lineTo(dimX, groundY - uprightPxH);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(dimX - 4, groundY);
    ctx.lineTo(dimX + 4, groundY);
    ctx.moveTo(dimX - 4, groundY - uprightPxH);
    ctx.lineTo(dimX + 4, groundY - uprightPxH);
    ctx.stroke();
    ctx.save();
    ctx.translate(Math.max(14, dimX - 10), groundY - uprightPxH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = "center";
    ctx.fillText(dimLabel, 0, 0);
    ctx.restore();
  }

  return { hits, bayHits, scale, visibleBays: bays.length, contentWidth: metrics.contentWidth, postXs };
}
