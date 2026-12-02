import { formatInches } from "@/lib/utils";
import type { ConfigGroup } from "./types";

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
  stacked: boolean;
  scale: number;
  uprightPxH: number;
  sideX: number;
  frontX: number;
  sideW: number;
  frontW: number;
  groundSide: number;
  groundFront: number;
  colWidth: number;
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
  const header = 46;
  const caption = 34;
  const stacked = width < 720;

  if (stacked) {
    const padX = 8;
    const dim = showDimensions ? 22 : 4;
    const gap = 14;
    const innerW = Math.max(40, width - padX * 2 - dim);
    const innerH = Math.max(80, height - header - 6);
    const scaleW = innerW / Math.max(depth, beam);
    const scaleH = (innerH - caption * 2 - gap) / (upright * 2);
    const scale = Math.max(0.4, Math.min(scaleW, scaleH));
    const uprightPxH = upright * scale;
    const used = uprightPxH * 2 + caption * 2 + gap;
    const extra = Math.max(0, innerH - used);
    const top = header + extra / 2;
    const sideW = depth * scale;
    const frontW = beam * scale;
    return {
      stacked: true,
      scale,
      uprightPxH,
      sideW,
      frontW,
      sideX: padX + dim + (innerW - sideW) / 2,
      frontX: padX + dim + (innerW - frontW) / 2,
      groundSide: top + uprightPxH,
      groundFront: top + uprightPxH + caption + gap + uprightPxH,
      colWidth: Math.max(5, Math.min(16, 3.2 * scale)),
    };
  }

  const pad = Math.max(16, Math.min(40, width * 0.03));
  const dim = showDimensions ? 36 : 8;
  const labels = showLabels ? 112 : 10;
  const gap = Math.min(56, Math.max(24, width * 0.045));
  const scaleW = (width - pad * 2 - dim - gap - labels) / (depth + beam);
  const scaleH = (height - header - caption - 10) / upright;
  const scale = Math.max(0.4, Math.min(scaleW, scaleH));
  const uprightPxH = upright * scale;
  const extra = Math.max(0, height - header - caption - 10 - uprightPxH);
  const ground = header + extra / 2 + uprightPxH;
  const sideW = depth * scale;
  const frontW = beam * scale;
  const sideX = pad + dim;
  return {
    stacked: false,
    scale,
    uprightPxH,
    sideW,
    frontW,
    sideX,
    frontX: sideX + sideW + gap,
    groundSide: ground,
    groundFront: ground,
    colWidth: Math.max(4, Math.min(14, 3.2 * scale)),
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
    stacked,
    scale,
    uprightPxH,
    sideX,
    frontX,
    sideW,
    frontW,
    groundSide,
    groundFront,
    colWidth,
  } = layout;

  ctx.fillStyle = "#0f1720";
  ctx.font = "700 12px 'Source Sans 3', sans-serif";
  ctx.textAlign = "left";
  ctx.fillText("SOURCE 4 INDUSTRIES  ·  RACKCRAFT", 12, 18);
  ctx.font = "500 11px 'Source Code Pro', monospace";
  ctx.fillStyle = "#64748b";
  ctx.fillText(`${group.manufacturer}  ·  ${group.basePlate}  ·  1-bay profile`, 12, 34);

  drawGround(ctx, sideX - 8, sideX + sideW + 8, groundSide);
  if (stacked || Math.abs(groundFront - groundSide) > 1) {
    drawGround(ctx, frontX - 8, frontX + frontW + 8, groundFront);
  } else {
    drawGround(ctx, sideX - 8, frontX + frontW + 8, groundFront);
  }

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

  ctx.fillStyle = "#0f1720";
  ctx.font = "600 12px 'Source Sans 3', sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("SIDE VIEW", sideX + sideW / 2, groundSide + 16);
  ctx.font = "500 11px 'Source Code Pro', monospace";
  ctx.fillStyle = "#0e7490";
  ctx.fillText(`${group.uprightDepth}" FRAME DEPTH`, sideX + sideW / 2, groundSide + 30);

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

  const externalLabels = showLabels && !stacked && frontX + frontW + 100 < width;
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
      ctx.strokeStyle = "#0284c7";
      ctx.lineWidth = 1.4;
      ctx.strokeRect(deckX, deckY, deckW, deckThickness);
      const wireSpacing = Math.max(8, 8 * Math.min(scale, 2));
      for (let wx = deckX + 6; wx < deckX + deckW - 4; wx += wireSpacing) {
        ctx.beginPath();
        ctx.moveTo(wx, deckY);
        ctx.lineTo(wx, beamY + beamPxH * 0.45);
        ctx.stroke();
      }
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
  ctx.fillText(`FRONT ELEVATION (${group.id})`, frontX + frontW / 2, groundFront + 16);
  ctx.font = "500 11px 'Source Code Pro', monospace";
  ctx.fillStyle = "#0e7490";
  ctx.fillText(
    `${group.beamLength}" CLEAR (${Math.round(group.beamLength / 12)} FT)`,
    frontX + frontW / 2,
    groundFront + 30,
  );

  if (showDimensions) {
    ctx.strokeStyle = "#b45309";
    ctx.fillStyle = "#b45309";
    ctx.lineWidth = 1.2;
    ctx.font = "700 11px 'Source Code Pro', monospace";
    const dimX = sideX - 16;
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
    ctx.translate(Math.max(11, dimX - 12), groundSide - uprightPxH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = "center";
    ctx.fillText(`${group.uprightHeight}" (${formatInches(group.uprightHeight)} FRAME)`, 0, 0);
    ctx.restore();
  }

  return { hits, scale };
}
