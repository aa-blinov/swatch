import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  redirect,
} from "@tanstack/react-router";

import { AppShell } from "../components/AppShell";
import { BrandLoader } from "../components/BrandLoader";
import { ApiError, get } from "../lib/api";
import { queryClient } from "../lib/query-client";

const loaders = {
  login: () => import("../features/auth/LoginPage"),
  materials: () => import("../features/materials/MaterialsPage"),
  materialDetail: () => import("../features/materials/MaterialDetailPage"),
  collections: () => import("../features/collections/CollectionsPage"),
  projects: () => import("../features/projects/ProjectsPage"),
  orders: () => import("../features/projects/OrdersSection"),
  projectDetail: () => import("../features/projects/ProjectDetailPage"),
  profile: () => import("../features/profile/ProfilePage"),
};

export function prefetchRoute(target: string) {
  if (target === "/") {
    void loaders.materials();
    void queryClient.prefetchInfiniteQuery({
      queryKey: ["materials", "page_size=48&sort=created_desc"],
      initialPageParam: 1,
      queryFn: ({ pageParam }) =>
        get<{ items?: unknown[]; total?: number; page?: number }>(
          `/api/v1/materials?page_size=48&sort=created_desc&page=${pageParam}`,
        ),
      getNextPageParam: (lastPage, allPages) => {
        const loaded = allPages.reduce((sum, pg) => sum + (pg.items || []).length, 0);
        return loaded < Number(lastPage.total || 0) ? Number(lastPage.page || allPages.length) + 1 : undefined;
      },
      staleTime: 60_000,
    });
  } else if (target === "/materials/$id") {
    void loaders.materialDetail();
  } else if (target === "/collections") {
    void loaders.collections();
    void queryClient.prefetchQuery({
      queryKey: ["collections"],
      queryFn: () => get("/api/v1/collections"),
      staleTime: 60_000,
    });
  } else if (target === "/collections/$id") {
    void loaders.collections();
  } else if (target === "/projects") {
    void loaders.projects();
    void queryClient.prefetchQuery({
      queryKey: ["projects", "", "", false],
      queryFn: () => get("/api/v1/projects?page_size=100"),
      staleTime: 60_000,
    });
  } else if (target === "/projects/$id") {
    void loaders.projectDetail();
  } else if (target === "/orders") {
    void loaders.projects();
    void loaders.orders();
  } else if (target === "/profile") {
    void loaders.profile();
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
    prefetchRoute("/profile");
    void loaders.orders();
    window.setTimeout(() => {
      if (!navigator.onLine) return;
      void loaders.materialDetail();
      void loaders.projectDetail();
    }, 600);
  };
  const win = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  };
  if (typeof win.requestIdleCallback === "function") {
    win.requestIdleCallback(run, { timeout: 1200 });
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
  component: lazyRouteComponent(loaders.login, "LoginPage"),
});

const materialsRoute = createRoute({
  getParentRoute: () => layoutRoute,
  path: "/",
  component: lazyRouteComponent(loaders.materials, "MaterialsPage"),
});

const materialRoute = createRoute({
  getParentRoute: () => layoutRoute,
  path: "/materials/$id",
  component: lazyRouteComponent(loaders.materialDetail, "MaterialDetailRoute"),
});

const collectionsRoute = createRoute({
  getParentRoute: () => layoutRoute,
  path: "/collections",
  component: lazyRouteComponent(loaders.collections, "CollectionsPage"),
});

const collectionRoute = createRoute({
  getParentRoute: () => layoutRoute,
  path: "/collections/$id",
  component: lazyRouteComponent(loaders.collections, "CollectionDetailRoute"),
});

const projectsRoute = createRoute({
  getParentRoute: () => layoutRoute,
  path: "/projects",
  component: lazyRouteComponent(loaders.projects, "ProjectsPage"),
});

const projectRoute = createRoute({
  getParentRoute: () => layoutRoute,
  path: "/projects/$id",
  component: lazyRouteComponent(loaders.projectDetail, "ProjectDetailRoute"),
});

const profileRoute = createRoute({
  getParentRoute: () => layoutRoute,
  path: "/profile",
  component: lazyRouteComponent(loaders.profile, "ProfilePage"),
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
  defaultPendingMs: 250,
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
