import { formatInches } from "@/lib/utils";
import type { ConfigGroup } from "./types";

/** Wire-deck grid + front waterfall edge color in the front elevation. */
export const WIRE_DECK_COLOR = "#0284c7";

export interface BeamHit {
  idx: number;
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
