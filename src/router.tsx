import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { RouteSpinner } from "@/components/route-spinner";
import { routeTree } from "./routeTree.gen";

// After a new version is published, an already-open tab may ask for page files
// that no longer exist. Reload once to pick up the new version instead of a blank screen.
if (typeof window !== "undefined" && !(window as any).__chunkReloadInstalled) {
  (window as any).__chunkReloadInstalled = true;
  const KEY = "chunk-reload-at";
  const reloadOnce = () => {
    const last = Number(sessionStorage.getItem(KEY) || 0);
    if (Date.now() - last < 10_000) return; // avoid reload loops
    sessionStorage.setItem(KEY, String(Date.now()));
    window.location.reload();
  };
  const isChunkError = (msg: unknown) =>
    /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(
      String(msg ?? ""),
    );
  window.addEventListener("vite:preloadError", (e) => {
    e.preventDefault();
    reloadOnce();
  });
  window.addEventListener("unhandledrejection", (e) => {
    if (isChunkError((e.reason as any)?.message ?? e.reason)) reloadOnce();
  });
  window.addEventListener("error", (e) => {
    if (isChunkError(e.message)) reloadOnce();
  });
}

export const getRouter = () => {
  const queryClient = new QueryClient();

  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    defaultPreloadStaleTime: 0,
    // Show a spinner (not a blank page) while a route loads, including the dashboard.
    defaultPendingComponent: RouteSpinner,
    defaultPendingMs: 200,
  });

  return router;
};
