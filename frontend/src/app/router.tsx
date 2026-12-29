import {
  createRootRoute,
  createRoute,
  createRouter,
  redirect,
  useParams,
} from "@tanstack/react-router";

import { AppShell } from "../components/AppShell";
import { BrandLoader } from "../components/BrandLoader";
import { LoginPage } from "../features/auth/LoginPage";
import { CollectionDetailPage, CollectionsPage } from "../features/collections/CollectionsPage";
import { MaterialDetailPage } from "../features/materials/MaterialDetailPage";
import { MaterialsPage } from "../features/materials/MaterialsPage";
import { ProfilePage } from "../features/profile/ProfilePage";
import { ProjectDetailPage } from "../features/projects/ProjectDetailPage";
import { ProjectsPage } from "../features/projects/ProjectsPage";
import { ApiError, get } from "../lib/api";
import { queryClient } from "../lib/query-client";

export function prefetchRoute(target: string) {
  if (target === "/") {
    void queryClient.prefetchInfiniteQuery({
      queryKey: ["materials", "page_size=48&sort=created_desc"],
      initialPageParam: 1,
      queryFn: ({ pageParam }) => get<{ items?: unknown[]; total?: number; page?: number }>(`/api/v1/materials?page_size=48&sort=created_desc&page=${pageParam}`),
      getNextPageParam: (lastPage, allPages) => {
        const loaded = allPages.reduce((sum, pg) => sum + (pg.items || []).length, 0);
        return loaded < Number(lastPage.total || 0) ? Number(lastPage.page || allPages.length) + 1 : undefined;
      },
      staleTime: 60_000,
    });
  } else if (target === "/collections") {
    void queryClient.prefetchQuery({
      queryKey: ["collections"],
      queryFn: () => get("/api/v1/collections"),
      staleTime: 60_000,
    });
  } else if (target === "/projects") {
    void queryClient.prefetchQuery({
      queryKey: ["projects", "", "", false],
      queryFn: () => get("/api/v1/projects?page_size=100"),
      staleTime: 60_000,
    });
  } else if (target === "/orders") {
    void queryClient.prefetchQuery({
      queryKey: ["orders", "", "", "deadline"],
      queryFn: () => get("/api/v1/orders?page_size=100&sort=deadline"),
      staleTime: 60_000,
    });
  } else if (target === "/profile") {
    void queryClient.prefetchQuery({
      queryKey: ["analytics", "/api/v1/analytics?period=month"],
      queryFn: () => get("/api/v1/analytics?period=month"),
      staleTime: 60_000,
    });
  }
}

export function scheduleIdlePrefetch() {
  const run = () => {
    if (typeof navigator !== "undefined" && !navigator.onLine) return;
    prefetchRoute("/collections");
    prefetchRoute("/projects");
    prefetchRoute("/orders");
    prefetchRoute("/profile");
  };
  const win = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  };
  if (typeof win.requestIdleCallback === "function") {
    win.requestIdleCallback(run, { timeout: 1000 });
  } else {
    setTimeout(run, 150);
  }
}

const AUTH_TTL = 5 * 60 * 1000;

async function requireAuth() {
  try {
    await queryClient.fetchQuery({
      queryKey: ["me"],
      queryFn: () => get("/api/v1/auth/me"),
      staleTime: AUTH_TTL,
    });
  } catch (e) {
    if (e instanceof ApiError && e.status === 0) return;
    throw redirect({ to: "/login" });
  }
}

const rootRoute = createRootRoute();

const layoutRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "app",
  beforeLoad: requireAuth,
  component: AppShell,
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/login",
  beforeLoad: async () => {
    try {
      await queryClient.ensureQueryData({
        queryKey: ["auth-state"],
        queryFn: () => get("/api/v1/auth/state"),
        staleTime: 60_000,
      });
    } catch {
      /* offline fallback */
    }
  },
  component: LoginPage,
});

function useIdParam(): string {
  return (useParams({ strict: false }) as { id: string }).id;
}

function MaterialDetailRoute() {
  return <MaterialDetailPage id={useIdParam()} />;
}

function CollectionDetailRoute() {
  return <CollectionDetailPage id={useIdParam()} />;
}

function ProjectDetailRoute() {
  return <ProjectDetailPage id={useIdParam()} />;
}

const materialsRoute = createRoute({
  getParentRoute: () => layoutRoute,
  path: "/",
  component: MaterialsPage,
});

const materialRoute = createRoute({
  getParentRoute: () => layoutRoute,
  path: "/materials/$id",
  component: MaterialDetailRoute,
});

const collectionsRoute = createRoute({
  getParentRoute: () => layoutRoute,
  path: "/collections",
  component: CollectionsPage,
});

const collectionRoute = createRoute({
  getParentRoute: () => layoutRoute,
  path: "/collections/$id",
  component: CollectionDetailRoute,
});

const projectsRoute = createRoute({
  getParentRoute: () => layoutRoute,
  path: "/projects",
  component: ProjectsPage,
});

const projectRoute = createRoute({
  getParentRoute: () => layoutRoute,
  path: "/projects/$id",
  component: ProjectDetailRoute,
});

const profileRoute = createRoute({
  getParentRoute: () => layoutRoute,
  path: "/profile",
  component: ProfilePage,
});

const routeTree = rootRoute.addChildren([
  loginRoute,
  layoutRoute.addChildren([
    materialsRoute,
    materialRoute,
    collectionsRoute,
    collectionRoute,
    projectsRoute,
    projectRoute,
    profileRoute,
  ]),
]);

// Без defaultViewTransition: исключает AbortError «Transition was skipped» при быстрой навигации.
export const router = createRouter({
  routeTree,
  defaultPreload: "intent",
  defaultPendingComponent: BrandLoader,
  defaultPendingMs: 120,
});

window.addEventListener("swatch-unauthorized", () => {
  queryClient.removeQueries({ queryKey: ["me"] });
  if (router.state.location.pathname !== "/login") {
    void router.navigate({ to: "/login" });
  }
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
