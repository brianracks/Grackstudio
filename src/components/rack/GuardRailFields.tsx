import { ChoiceStepper, FieldLabel, NumberStepper } from "@/components/ui/input";
import {
  GUARD_RAIL_LENGTH_OPTIONS,
  normalizeRailLength,
  normalizeSectionCount,
} from "@/lib/rack/guard-rail";
import { useRackStore } from "@/lib/rack/store";

export function GuardRailFields({
  index,
  sectionLengthFt,
  numSections,
}: {
  index: number;
  sectionLengthFt: number;
  numSections: number;
}) {
  const patchSafetyElement = useRackStore((s) => s.patchSafetyElement);
  return (
    <div className="grid w-full gap-2 sm:grid-cols-2">
      <div className="min-w-0">
        <FieldLabel>Section length</FieldLabel>
        <ChoiceStepper
          label="guard rail section length"
          value={normalizeRailLength(sectionLengthFt)}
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
          value={normalizeSectionCount(numSections)}
          onValue={(count) => patchSafetyElement(index, { numSections: count })}
        />
      </div>
    </div>
  );
}
