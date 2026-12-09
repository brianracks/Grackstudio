import { jsPDF } from "jspdf";

/**
 * jsPDF's default line height is 1.15, so a "middle" baseline sits
 * `0.5 - 0.15` em above the alphabetic baseline. Rotated labels use the
 * alphabetic anchor and shift by this amount so the glyphs stay centered.
 */
export const JSPDF_MIDDLE_RISE = 0.35;

export function clockwiseTextAnchor(
  cx: number,
  cy: number,
  textWidth: number,
  fontSize: number,
  angleRad: number,
): { x: number; y: number } {
  const midRise = fontSize * JSPDF_MIDDLE_RISE;
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  return {
    x: cx - cos * (textWidth / 2) - sin * midRise,
    y: cy - sin * (textWidth / 2) + cos * midRise,
  };
}

function roundedRectLocal(
  width: number,
  height: number,
  radius: number,
): Array<{ x: number; y: number }> {
  const r = Math.min(Math.max(radius, 0), width / 2, height / 2);
  const hw = width / 2;
  const hh = height / 2;
  const pts: Array<{ x: number; y: number }> = [];
  const arc = (cx: number, cy: number, a0: number, a1: number) => {
    const steps = 4;
    for (let i = 0; i <= steps; i++) {
      const t = a0 + ((a1 - a0) * i) / steps;
      pts.push({ x: cx + Math.cos(t) * r, y: cy + Math.sin(t) * r });
    }
  };
  arc(hw - r, -hh + r, -Math.PI / 2, 0);
  arc(hw - r, hh - r, 0, Math.PI / 2);
  arc(-hw + r, hh - r, Math.PI / 2, Math.PI);
  arc(-hw + r, -hh + r, Math.PI, Math.PI * 1.5);
  return pts;
}

function rotateAbout(
  cx: number,
  cy: number,
  lx: number,
  ly: number,
  angleRad: number,
): { x: number; y: number } {
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  return { x: cx + lx * cos - ly * sin, y: cy + lx * sin + ly * cos };
}

function paintLoop(doc: jsPDF, points: Array<{ x: number; y: number }>, mode: "F" | "S") {
  if (points.length < 3) return;
  doc.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) doc.lineTo(points[i].x, points[i].y);
  doc.close();
  if (mode === "F") doc.fill();
  else doc.stroke();
}

export function courierWidth(doc: jsPDF, text: string, fontPx: number): number {
  doc.setFont("courier", "bold");
  doc.setFontSize(fontPx);
  return doc.getTextWidth(text);
}

/**
 * Monospace label rotated clockwise (y down) around its center.
 * `box` draws the same rounded white tag the floor plan uses on wall lengths.
 */
export function drawRotatedLabel(
  doc: jsPDF,
  center: { x: number; y: number },
  text: string,
  angleRad: number,
  fontPx: number,
  box = false,
  color: [number, number, number] = [15, 23, 32],
): void {
  if (!text) return;
  const textWidth = courierWidth(doc, text, fontPx);
  if (box) {
    const boxW = textWidth + 10;
    const boxH = fontPx + 6;
    const points = roundedRectLocal(boxW, boxH, 4).map((point) =>
      rotateAbout(center.x, center.y, point.x, point.y, angleRad),
    );
    doc.setFillColor(255, 255, 255);
    paintLoop(doc, points, "F");
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.7);
    paintLoop(doc, points, "S");
  }
  const anchor = clockwiseTextAnchor(center.x, center.y, textWidth, fontPx, angleRad);
  doc.setFont("courier", "bold");
  doc.setFontSize(fontPx);
  doc.setTextColor(color[0], color[1], color[2]);
  doc.text(text, anchor.x, anchor.y, {
    align: "left",
    baseline: "alphabetic",
    angle: (angleRad * 180) / Math.PI,
    rotationDirection: 0,
  });
}
