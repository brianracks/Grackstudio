import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        "h-9 w-full rounded-md border border-border bg-background px-2.5 text-sm text-foreground outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-muted focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-ring/40",
        className,
      )}
      {...props}
    />
  );
}

export function NativeSelect({
  className,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(
        "h-9 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground outline-none transition-[border-color,box-shadow] duration-150 focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-ring/40",
        className,
      )}
      {...props}
    />
  );
}

function clampNumber(value: number, min: number, max: number) {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

const stepperButton =
  "inline-flex size-11 shrink-0 items-center justify-center rounded-md border border-border bg-surface text-lg font-semibold text-foreground hover:bg-surface-elevated disabled:opacity-40";

/** +/- around a number field. Typed values stay as entered; the buttons add or subtract `step` and clamp. */
export function NumberStepper({
  value,
  min,
  max,
  step,
  onValue,
  label,
  suffix,
  inputClassName,
}: {
  value: number;
  min: number;
  max: number;
  step: number;
  onValue: (next: number) => void;
  label: string;
  suffix?: string;
  inputClassName?: string;
}) {
  const nudge = (direction: -1 | 1) => {
    const next = Math.round((value + direction * step) * 1000) / 1000;
    onValue(clampNumber(next, min, max));
  };
  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        className={stepperButton}
        aria-label={`Decrease ${label}`}
        disabled={value <= min}
        onClick={() => nudge(-1)}
      >
        −
      </button>
      <Input
        type="number"
        inputMode="decimal"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        onChange={(e) => {
          const next = Number.parseFloat(e.target.value);
          if (!Number.isFinite(next)) return;
          onValue(clampNumber(next, min, max));
        }}
        className={cn("h-11 text-center font-mono", inputClassName)}
      />
      <button
        type="button"
        className={stepperButton}
        aria-label={`Increase ${label}`}
        disabled={value >= max}
        onClick={() => nudge(1)}
      >
        +
      </button>
      {suffix ? <span className="shrink-0 font-mono text-xs text-muted">{suffix}</span> : null}
    </div>
  );
}

/** +/- that walks a fixed list, with the select still usable. */
export function ChoiceStepper({
  value,
  options,
  onValue,
  label,
}: {
  value: number;
  options: Array<{ value: number; label: string }>;
  onValue: (next: number) => void;
  label: string;
}) {
  const index = options.findIndex((option) => option.value === value);
  const at = index < 0 ? 0 : index;
  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        className={stepperButton}
        aria-label={`Decrease ${label}`}
        disabled={at <= 0}
        onClick={() => onValue(options[Math.max(0, at - 1)]!.value)}
      >
        −
      </button>
      <NativeSelect
        aria-label={label}
        className="h-11"
        value={options.some((option) => option.value === value) ? value : options[at]?.value}
        onChange={(e) => onValue(Number.parseFloat(e.target.value))}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </NativeSelect>
      <button
        type="button"
        className={stepperButton}
        aria-label={`Increase ${label}`}
        disabled={at >= options.length - 1}
        onClick={() => onValue(options[Math.min(options.length - 1, at + 1)]!.value)}
      >
        +
      </button>
    </div>
  );
}

export function FieldLabel({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={cn("mb-1 block text-xs font-medium text-muted", className)}>
      {children}
    </label>
  );
}
