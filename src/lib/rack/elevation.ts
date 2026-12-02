import { formatInches } from "@/lib/utils";
import type { ConfigGroup } from "./types";

export interface BeamHit {
  idx: number;
  x: number;
  y: number;
  w: number;
  h: number;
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
): BeamHit[] {
  const { width, height, group, showDimensions, showLabels, selectedBeamIdx = null } = opts;
  const hits: BeamHit[] = [];
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "#e8eef4";
  ctx.fillRect(0, 0, width, height);

  const padding = Math.max(36, Math.min(64, width * 0.05));
  const groundY = height - 52;
  const maxHeightInches = group.uprightHeight * 1.18;
  const scaleFromHeight = (height - padding * 2) / maxHeightInches;
  const gap = 72;
  const labelGutter = showLabels ? 108 : 16;
  const dimGutter = showDimensions ? 36 : 8;
  const scaleFromWidth =
    (width - padding * 2 - gap - labelGutter - dimGutter) /
    (group.uprightDepth + group.beamLength);
  const scale = Math.max(0.15, Math.min(scaleFromHeight, scaleFromWidth));

  const sideViewWidth = group.uprightDepth * scale;
  const frontViewWidth = group.beamLength * scale;
  const startXSide = padding + dimGutter;
  const startXFront = startXSide + sideViewWidth + gap;
  const uprightPxH = group.uprightHeight * scale;
  const colWidth = Math.max(4, Math.min(8, 6 * Math.min(1, scale * 4)));

  ctx.strokeStyle = "#334155";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(padding, groundY);
  ctx.lineTo(width - padding, groundY);
  ctx.stroke();

  ctx.strokeStyle = "#94a3b8";
  ctx.lineWidth = 1;
  for (let x = padding; x < width - padding; x += 14) {
    ctx.beginPath();
    ctx.moveTo(x, groundY);
    ctx.lineTo(x - 7, groundY + 9);
    ctx.stroke();
  }

  ctx.fillStyle = group.uprightColor;
  ctx.fillRect(startXSide, groundY - uprightPxH, colWidth, uprightPxH);
  ctx.fillRect(
    startXSide + sideViewWidth - colWidth,
    groundY - uprightPxH,
    colWidth,
    uprightPxH,
  );

  ctx.fillStyle = "#475569";
  ctx.fillRect(startXSide - 3, groundY - 4, colWidth + 6, 4);
  ctx.fillRect(
    startXSide + sideViewWidth - colWidth - 3,
    groundY - 4,
    colWidth + 6,
    4,
  );

  if (group.hasColumnProtectors) {
    ctx.fillStyle = "#eab308";
    ctx.fillRect(startXSide - 2, groundY - 12 * scale, colWidth + 4, 12 * scale);
    ctx.fillRect(
      startXSide + sideViewWidth - colWidth - 2,
      groundY - 12 * scale,
      colWidth + 4,
      12 * scale,
    );
  }

  ctx.strokeStyle = "#475569";
  ctx.lineWidth = 2;
  const botHorizY = groundY - 6 * scale;
  const topHorizY = groundY - uprightPxH + 6 * scale;
  ctx.beginPath();
  ctx.moveTo(startXSide + colWidth, botHorizY);
  ctx.lineTo(startXSide + sideViewWidth - colWidth, botHorizY);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(startXSide + colWidth, topHorizY);
  ctx.lineTo(startXSide + sideViewWidth - colWidth, topHorizY);
  ctx.stroke();

  const braceSpanPx = botHorizY - topHorizY;
  const numPanels = Math.max(2, Math.round(group.uprightHeight / 48));
  const panelHeightPx = braceSpanPx / numPanels;
  let currY = botHorizY;
  let currentX = startXSide + sideViewWidth - colWidth;
  let nextX = startXSide + colWidth;
  for (let i = 0; i < numPanels; i++) {
    const nextY = i === numPanels - 1 ? topHorizY : currY - panelHeightPx;
    ctx.beginPath();
    ctx.moveTo(currentX, currY);
    ctx.lineTo(nextX, nextY);
    ctx.stroke();
    if (i < numPanels - 1) {
      ctx.beginPath();
      ctx.moveTo(startXSide + colWidth, nextY);
      ctx.lineTo(startXSide + sideViewWidth - colWidth, nextY);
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
  ctx.fillText("SIDE VIEW", startXSide + sideViewWidth / 2, groundY + 20);
  ctx.font = "500 10px 'Source Code Pro', monospace";
  ctx.fillStyle = "#0e7490";
  ctx.fillText(
    `${group.uprightDepth}" FRAME DEPTH`,
    startXSide + sideViewWidth / 2,
    groundY + 34,
  );

  ctx.fillStyle = group.uprightColor;
  ctx.fillRect(startXFront, groundY - uprightPxH, colWidth, uprightPxH);
  ctx.fillRect(
    startXFront + frontViewWidth - colWidth,
    groundY - uprightPxH,
    colWidth,
    uprightPxH,
  );
  ctx.fillStyle = "#475569";
  ctx.fillRect(startXFront - 3, groundY - 4, colWidth + 6, 4);
  ctx.fillRect(
    startXFront + frontViewWidth - colWidth - 3,
    groundY - 4,
    colWidth + 6,
    4,
  );

  if (group.hasColumnProtectors) {
    ctx.fillStyle = "#eab308";
    ctx.fillRect(startXFront - 2, groundY - 12 * scale, colWidth + 4, 12 * scale);
    ctx.fillRect(
      startXFront + frontViewWidth - colWidth - 2,
      groundY - 12 * scale,
      colWidth + 4,
      12 * scale,
    );
  }

  group.beamLevels.forEach((lvl, idx) => {
    const beamY = groundY - lvl.height * scale;
    const faceInches = Number.parseFloat(lvl.faceHeight) || 5;
    const beamPxH = Math.max(5, faceInches * scale);
    const isSel = selectedBeamIdx === idx;

    hits.push({
      idx,
      x: startXFront,
      y: beamY - 8,
      w: frontViewWidth,
      h: beamPxH + 16,
    });

    if (isSel) {
      ctx.fillStyle = "rgba(45, 138, 78, 0.18)";
      ctx.fillRect(startXFront - 6, beamY - 6, frontViewWidth + 12, beamPxH + 12);
      ctx.strokeStyle = "#2d8a4e";
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(startXFront - 6, beamY - 6, frontViewWidth + 12, beamPxH + 12);
      ctx.setLineDash([]);
    }

    ctx.fillStyle = group.beamColor;
    ctx.fillRect(
      startXFront + colWidth,
      beamY,
      frontViewWidth - colWidth * 2,
      beamPxH,
    );
    ctx.fillStyle = "#475569";
    ctx.fillRect(startXFront, beamY - 2, colWidth + 2, beamPxH + 4);
    ctx.fillRect(
      startXFront + frontViewWidth - colWidth - 2,
      beamY - 2,
      colWidth + 2,
      beamPxH + 4,
    );

    if (group.deckingType === "Wire Decking" || group.deckingType === "ProDeck (Punched Steel)") {
      const deckThickness = Math.max(3, 5 * Math.min(1, scale));
      const deckY = beamY - deckThickness;
      const deckX = startXFront + colWidth;
      const deckW = frontViewWidth - colWidth * 2;
      ctx.fillStyle = "rgba(2, 132, 199, 0.16)";
      ctx.fillRect(deckX, deckY, deckW, deckThickness);
      ctx.strokeStyle = "#0284c7";
      ctx.lineWidth = 1.4;
      ctx.strokeRect(deckX, deckY, deckW, deckThickness);
      const wireSpacing = Math.max(8, 10 * scale);
      for (let wx = deckX + 6; wx < deckX + deckW; wx += wireSpacing) {
        ctx.beginPath();
        ctx.moveTo(wx, deckY);
        ctx.lineTo(wx, beamY + beamPxH * 0.45);
        ctx.stroke();
      }
      if (deckW > 80) {
        ctx.fillStyle = "#0284c7";
        ctx.font = "700 8px 'Source Code Pro', monospace";
        ctx.textAlign = "center";
        ctx.fillText(
          group.deckingType === "ProDeck (Punched Steel)" ? "PRODECK" : "WIRE DECK MESH",
          deckX + deckW / 2,
          deckY - 3,
        );
      }
    } else if (group.deckingType === "Pallet Supports") {
      const numSupports = group.beamLength >= 144 ? 4 : 3;
      const suppSpacing = (frontViewWidth - colWidth * 2) / (numSupports + 1);
      ctx.fillStyle = "#334155";
      for (let s = 1; s <= numSupports; s++) {
        const sx = startXFront + colWidth + s * suppSpacing - 3;
        ctx.fillRect(sx, beamY - 3, 6, beamPxH + 3);
      }
    } else if (group.deckingType === "Wood Decking") {
      ctx.fillStyle = "#b45309";
      ctx.fillRect(
        startXFront + colWidth,
        beamY - 4,
        frontViewWidth - colWidth * 2,
        4,
      );
    }

    if (showLabels && startXFront + frontViewWidth + 90 < width) {
      const badgeX = startXFront + frontViewWidth + 18;
      ctx.fillStyle = isSel ? "#dcfce7" : "#ffffff";
      ctx.strokeStyle = isSel ? "#2d8a4e" : "#0284c7";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(badgeX, beamY - 10, 92, 20, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = isSel ? "#166534" : "#0284c7";
      ctx.font = "700 9px 'Source Code Pro', monospace";
      ctx.textAlign = "left";
      ctx.fillText(
        `${lvl.faceHeight} ${lvl.pinType} @ ${lvl.height}"`,
        badgeX + 6,
        beamY + 3,
      );
      ctx.strokeStyle = isSel ? "#2d8a4e" : "#0284c7";
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(startXFront + frontViewWidth, beamY + beamPxH / 2);
      ctx.lineTo(badgeX, beamY + beamPxH / 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  });

  ctx.fillStyle = "#0f1720";
  ctx.font = "600 12px 'Source Sans 3', sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(
    `FRONT ELEVATION (${group.id})`,
    startXFront + frontViewWidth / 2,
    groundY + 20,
  );
  ctx.font = "500 10px 'Source Code Pro', monospace";
  ctx.fillStyle = "#0e7490";
  ctx.fillText(
    `${group.beamLength}" CLEAR (${Math.round(group.beamLength / 12)} FT)`,
    startXFront + frontViewWidth / 2,
    groundY + 34,
  );

  if (showDimensions) {
    ctx.strokeStyle = "#b45309";
    ctx.fillStyle = "#b45309";
    ctx.lineWidth = 1.2;
    ctx.font = "700 10px 'Source Code Pro', monospace";
    const dimX = startXSide - 24;
    ctx.beginPath();
    ctx.moveTo(dimX, groundY);
    ctx.lineTo(dimX, groundY - uprightPxH);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(dimX - 5, groundY);
    ctx.lineTo(dimX + 5, groundY);
    ctx.moveTo(dimX - 5, groundY - uprightPxH);
    ctx.lineTo(dimX + 5, groundY - uprightPxH);
    ctx.stroke();
    ctx.save();
    ctx.translate(dimX - 10, groundY - uprightPxH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = "center";
    ctx.fillText(
      `${group.uprightHeight}" (${formatInches(group.uprightHeight)} FRAME)`,
      0,
      0,
    );
    ctx.restore();
  }

  ctx.textAlign = "left";
  ctx.fillStyle = "#0f1720";
  ctx.font = "700 11px 'Source Sans 3', sans-serif";
  ctx.fillText("SOURCE 4 INDUSTRIES  ·  RACKCRAFT", padding, 20);
  ctx.font = "500 10px 'Source Code Pro', monospace";
  ctx.fillStyle = "#64748b";
  ctx.fillText(
    `${group.manufacturer}  ·  ${group.basePlate}  ·  1-bay profile`,
    padding,
    36,
  );

  return hits;
}
