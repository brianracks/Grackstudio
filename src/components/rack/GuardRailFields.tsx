import { ChoiceStepper, FieldLabel, NumberStepper } from "@/components/ui/input";
import {
  GUARD_RAIL_LENGTH_OPTIONS,
  headingBeforeTurn,
  normalizeRailLength,
  normalizeSectionCount,
  normalizeTurns,
  railHeadingForNext,
  turnChoices,
  turnLabel,
} from "@/lib/rack/guard-rail";
import { useRackStore } from "@/lib/rack/store";
import type { RailTurn } from "@/lib/rack/types";

export function GuardRailFields({ index }: { index: number }) {
  const el = useRackStore((s) => s.safetyElements[index]);
  const patchSafetyElement = useRackStore((s) => s.patchSafetyElement);
  if (!el || el.type === "bollard") return null;
  const sections = normalizeSectionCount(el.numSections);
  const turns = normalizeTurns(el.turns, sections);
  const choices = turnChoices(railHeadingForNext(el));
  const parked = turns.find((turn) => turn.afterSection === sections);

  function setTurn(deltaDeg: RailTurn["deltaDeg"]) {
    const next = turns.filter((turn) => turn.afterSection !== sections);
    next.push({ afterSection: sections, deltaDeg });
    patchSafetyElement(index, { turns: next });
  }

  return (
    <div className="grid w-full gap-2">
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="min-w-0">
          <FieldLabel>Section length</FieldLabel>
          <ChoiceStepper
            label="guard rail section length"
            value={normalizeRailLength(el.sectionLengthFt)}
            options={GUARD_RAIL_LENGTH_OPTIONS}
            onValue={(length) => patchSafetyElement(index, { sectionLengthFt: length })}
          />
        </div>
        <div className="min-w-0">
          <FieldLabel>Sec / Run</FieldLabel>
          <NumberStepper
            label="sections per run"
            min={1}
            max={20}
            step={1}
            value={sections}
            onValue={(count) => patchSafetyElement(index, { numSections: count })}
          />
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          aria-pressed={parked?.deltaDeg === choices.primary.deltaDeg}
          onClick={() => setTurn(choices.primary.deltaDeg)}
          className={`inline-flex h-11 items-center rounded-md border px-3 text-sm font-semibold ${
            parked?.deltaDeg === choices.primary.deltaDeg
              ? "border-accent bg-accent text-accent-foreground"
              : "border-border bg-surface"
          }`}
        >
          {choices.primary.label}
        </button>
        <button
          type="button"
          aria-pressed={parked?.deltaDeg === choices.secondary.deltaDeg}
          onClick={() => setTurn(choices.secondary.deltaDeg)}
          className={`inline-flex h-11 items-center rounded-md border px-3 text-sm font-semibold ${
            parked?.deltaDeg === choices.secondary.deltaDeg
              ? "border-accent bg-accent text-accent-foreground"
              : "border-border bg-surface"
          }`}
        >
          {choices.secondary.label}
        </button>
      </div>
      {turns.length > 0 ? (
        <ul className="space-y-1">
          {turns.map((turn) => (
            <li key={turn.afterSection} className="flex items-center justify-between gap-2 text-xs">
              <span>
                After {turn.afterSection} · {turnLabel(headingBeforeTurn(el, turn.afterSection), turn.deltaDeg)}
              </span>
              <button
                type="button"
                aria-label={`Remove turn after section ${turn.afterSection}`}
                onClick={() =>
                  patchSafetyElement(index, {
                    turns: turns.filter((item) => item.afterSection !== turn.afterSection),
                  })
                }
                className="inline-flex h-11 w-11 items-center justify-center rounded-md border border-border text-base font-semibold"
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
