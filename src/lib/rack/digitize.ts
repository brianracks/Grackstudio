import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { DigitizedSpecs } from "./types";

const InputSchema = z.object({
  imageDataUrl: z.string().min(32).max(3_500_000),
});

const SpecsSchema = z.object({
  manufacturer: z.string().optional(),
  uprightHeight: z.number().optional(),
  uprightDepth: z.number().optional(),
  beamLength: z.number().optional(),
  numRows: z.number().optional(),
  baysPerRow: z.number().optional(),
  isDoubleRow: z.boolean().optional(),
  rowSpacerLength: z.number().optional(),
  beamCapacity: z.number().optional(),
  deckingType: z.string().optional(),
  beamLevels: z
    .array(
      z.object({
        height: z.number(),
        faceHeight: z.string().optional(),
        pinType: z.string().optional(),
      }),
    )
    .optional(),
  notes: z.string().optional(),
});

function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const raw = fenced?.[1] ?? text;
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) {
    throw new Error("The model did not return JSON.");
  }
  return JSON.parse(raw.slice(start, end + 1)) as unknown;
}

const SYSTEM_PROMPT = `You are a pallet-rack takeoff specialist. Read the uploaded elevation, floor plan, spec sheet, or handwritten rack drawing.
Return ONLY a JSON object with whatever you can confidently extract. Units must be inches unless noted.
Schema:
{
  "manufacturer": "UMH" | "Nucor" | "Mecalux" | "Hannibal" | "Ridg-U-Rak" | "Custom",
  "uprightHeight": number (inches),
  "uprightDepth": number (inches, typically 24/30/36/42/48/54/60),
  "beamLength": number (inches, typically 48/72/96/108/120/144/168),
  "numRows": number,
  "baysPerRow": number,
  "isDoubleRow": boolean,
  "rowSpacerLength": number (inches, flue/row spacer),
  "beamCapacity": number (lbs per beam pair),
  "deckingType": "Wire Decking" | "Pallet Supports" | "Wood Decking" | "Open",
  "beamLevels": [{ "height": number (beam elevation inches from floor), "faceHeight": "5.5\\"", "pinType": "3P"|"4P"|"5P" }],
  "notes": "short summary of what you saw"
}
Omit fields you cannot read. Do not invent precise values when the drawing is unreadable — leave them out. Beam levels are listed bottom to top.`;

export const digitizeRackSpec = createServerFn({ method: "POST" })
  .validator((input: unknown) => InputSchema.parse(input))
  .handler(async ({ data }): Promise<
    | { ok: true; specs: DigitizedSpecs; summary: string }
    | { ok: false; error: string }
  > => {
    const apiKey = process.env.XAI_API_KEY;
    if (!apiKey) {
      return { ok: false, error: "AI digitizer is not available in this environment." };
    }

    const res = await fetch("https://api.x.ai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: "grok-4.5",
        temperature: 0,
        max_tokens: 1200,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          {
            role: "user",
            content: [
              {
                type: "image_url",
                image_url: { url: data.imageDataUrl, detail: "high" },
              },
              {
                type: "text",
                text: "Extract pallet rack specifications from this document.",
              },
            ],
          },
        ],
      }),
    });

    if (!res.ok) {
      return { ok: false, error: `Digitizer request failed (${res.status}). Try a clearer scan.` };
    }

    const body = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const text = body.choices?.[0]?.message?.content ?? "";
    if (!text) {
      return { ok: false, error: "No extraction result. Try another image." };
    }

    try {
      const parsed = SpecsSchema.parse(extractJson(text));
      const summary =
        parsed.notes ||
        [
          parsed.manufacturer,
          parsed.uprightHeight ? `${parsed.uprightHeight}" frame` : null,
          parsed.beamLength ? `${parsed.beamLength}" beams` : null,
          parsed.baysPerRow ? `${parsed.baysPerRow} bays` : null,
        ]
          .filter(Boolean)
          .join(" · ");
      return { ok: true, specs: parsed, summary };
    } catch {
      return { ok: false, error: "Could not parse extracted specs. Try a sharper scan." };
    }
  });
