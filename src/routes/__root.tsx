import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
import { useEffect } from "react";
import { AuthProvider } from "@/lib/auth/provider";
import { PreviewHostBridge } from "@/components/preview-host-bridge";
import { claimChunkReload } from "@/lib/chunk-reload";
import appCss from "../styles.css?url";

const APP_NAME = "RackCraft Pro";

/**
 * Lazy tabs are hashed chunks. If a redeploy replaced a chunk while this tab
 * was open, the import 404s; reload once so the tab picks up the new build.
 */
function ChunkReloadGuard() {
  useEffect(() => {
    const onPreloadError = (event: Event) => {
      event.preventDefault();
      let storage: Storage | null = null;
      try {
        storage = window.sessionStorage;
      } catch {
        storage = null;
      }
      if (claimChunkReload(storage)) window.location.reload();
    };
    window.addEventListener("vite:preloadError", onPreloadError);
    return () => window.removeEventListener("vite:preloadError", onPreloadError);
  }, []);
  return null;
}

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: APP_NAME },
      {
        name: "description",
        content:
          "Pallet rack elevation, floor plan, 3D studio, and BOM quoting for Source 4 Industries.",
      },
      { name: "theme-color", content: "#0c1014" },
    ],
    links: [
      { rel: "icon", type: "image/svg+xml", href: "/favicon.svg" },
      { rel: "stylesheet", href: appCss },
      { rel: "manifest", href: "/__grok/manifest.webmanifest" },
      { rel: "apple-touch-icon", href: "/__grok/icon-180.png" },
    ],
  }),
  component: () => (
    <html lang="en" className="antialiased" suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body>
        <ChunkReloadGuard />
        <PreviewHostBridge />
        <AuthProvider>
          <Outlet />
        </AuthProvider>
        <Scripts />
      </body>
    </html>
  ),
});
