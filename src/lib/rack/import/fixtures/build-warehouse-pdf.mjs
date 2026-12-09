import { writeFileSync } from "node:fs";
import { jsPDF } from "jspdf";

/** 1 inch on the page = 20 feet. Letter landscape, origin top-left (jsPDF). */
const PT_PER_FT = 72 / 20;

const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "letter", compress: false });
doc.setDrawColor(15, 23, 32);
doc.setLineWidth(1.4);
doc.rect(72, 72, 100 * PT_PER_FT, 80 * PT_PER_FT);
doc.rect(72 + 15 * PT_PER_FT, 72 + 12 * PT_PER_FT, 32 * PT_PER_FT, 3.5 * PT_PER_FT);
doc.rect(72 + 15 * PT_PER_FT, 72 + 40 * PT_PER_FT, 36 * PT_PER_FT, 4 * PT_PER_FT);
doc.line(72 + 15 * PT_PER_FT, 300, 72 + 55 * PT_PER_FT, 300);
doc.setFont("helvetica", "normal");
doc.setFontSize(10);
doc.text("SCALE 1 in = 20 ft", 72, 40);
doc.text("100'-0\"", 220, 348);
doc.text("80'-0\"", 48, 200);
doc.text('96" BEAM', 72 + 15 * PT_PER_FT, 72 + 12 * PT_PER_FT - 16);
doc.text('42"x192" FRAME', 72 + 28 * PT_PER_FT, 72 + 12 * PT_PER_FT - 16);
doc.text('3 LEVELS @ 60", 120", 180"', 72 + 15 * PT_PER_FT, 72 + 12 * PT_PER_FT - 28);
doc.text('144" BEAM', 72 + 15 * PT_PER_FT, 72 + 40 * PT_PER_FT - 16);
doc.text('48"x240" FRAME', 72 + 28 * PT_PER_FT, 72 + 40 * PT_PER_FT - 16);
doc.text('2 LEVELS @ 72", 144"', 72 + 15 * PT_PER_FT, 72 + 40 * PT_PER_FT - 28);

const bytes = Buffer.from(doc.output("arraybuffer"));
const out = new URL("./warehouse.pdf", import.meta.url);
writeFileSync(out, bytes);
console.log("wrote", out.pathname, bytes.length);
