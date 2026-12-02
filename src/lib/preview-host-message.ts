export const PREVIEW_BRIDGE_CHANNEL = "grok-preview-bridge" as const;
export const PREVIEW_BRIDGE_VERSION = 1 as const;

export type PreviewHostMessage =
  | { type: "hello" }
  | { type: "navigate"; path: string }
  | { type: "history"; delta: -1 | 1 }
  | { type: "connector-token-ready" };

function isRecord(data: unknown): data is Record<string, unknown> {
  return typeof data === "object" && data !== null && !Array.isArray(data);
}

/**
 * Accept the same host messages the previous zod schemas accepted:
 * a positive integer version, a non-empty type, and the per-type fields.
 * Unknown keys are ignored. Anything else is rejected.
 */
export function parsePreviewHostMessage(data: unknown): PreviewHostMessage | null {
  if (!isRecord(data)) return null;
  if (data.channel !== PREVIEW_BRIDGE_CHANNEL) return null;
  if (typeof data.version !== "number" || !Number.isInteger(data.version) || data.version <= 0) {
    return null;
  }
  if (data.version !== PREVIEW_BRIDGE_VERSION) return null;
  if (typeof data.type !== "string" || data.type.length < 1) return null;

  switch (data.type) {
    case "hello":
      return { type: "hello" };
    case "navigate":
      if (typeof data.path !== "string" || data.path.length < 1) return null;
      return { type: "navigate", path: data.path };
    case "history":
      if (data.delta !== -1 && data.delta !== 1) return null;
      return { type: "history", delta: data.delta };
    case "connector-token-ready":
      return { type: "connector-token-ready" };
    default:
      return null;
  }
}
