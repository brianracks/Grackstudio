import type { ProjectPayload } from "./types.ts";

export const LAYOUT_PREFIX = "rackcraft-layout-v1:";

export function encodeLayoutKeyword(payload: ProjectPayload): string {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return LAYOUT_PREFIX + btoa(binary);
}

export function decodeLayoutKeyword(keywords: string | null | undefined): ProjectPayload | null {
  if (!keywords) return null;
  const start = keywords.indexOf(LAYOUT_PREFIX);
  if (start < 0) return null;
  const encoded = keywords.slice(start + LAYOUT_PREFIX.length).split(/[\s)]/)[0];
  if (!encoded) return null;
  try {
    const binary = atob(encoded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as ProjectPayload;
    if (!parsed || !Array.isArray(parsed.groups) || parsed.groups.length === 0) return null;
    return parsed;
  } catch {
    return null;
  }
}
