import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatInches(inches: number): string {
  const ft = Math.floor(inches / 12);
  const rem = Math.round(inches % 12);
  if (rem === 0) return `${ft}'`;
  return `${ft}'-${rem}"`;
}

export function downloadText(filename: string, contents: string, mime = "application/json") {
  const blob = new Blob([contents], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function inchesLabel(inches: number): string {
  return `${inches}" (${Math.round(inches / 12)}')`;
}

/**
 * Canvas backing-store scale. A device pixel ratio of 3 allocates 2.25× the
 * pixels of retina (2×) for a difference that is hard to see on a phone, and
 * it is a common source of canvas memory pressure.
 */
export function backingStoreRatio(): number {
  if (typeof window === "undefined") return 1;
  const dpr = window.devicePixelRatio || 1;
  return Math.min(2, Math.max(1, dpr));
}
