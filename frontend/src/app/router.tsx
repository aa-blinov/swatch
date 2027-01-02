import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Stack from "@mui/material/Stack";
import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  redirect,
  type ErrorComponentProps,
} from "@tanstack/react-router";

import { AppShell } from "../components/AppShell";
import { BrandLoader } from "../components/BrandLoader";
import { LoadFailed } from "../components/LoadFailed";
import { ApiError, get } from "../lib/api";
import { coalesceBootstrap } from "../lib/bootstrap";
import i18n from "../lib/i18n";
import { preloadImageBatch } from "../lib/imagePreload";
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
  document: () => import("../features/projects/OrderDocument"),
};

const isStaff = () => queryClient.getQueryData<{ role?: string }>(["me"])?.role === "staff";

export function preloadRouteChunk(target: string) {
  if (target === "/") {
    void loaders.materials();
  } else if (target === "/login") {
    void loaders.login();
  } else if (target === "/materials/$id") {
    void loaders.materialDetail();
  } else if (target === "/collections" || target === "/collections/$id") {
    void loaders.collections();
  } else if (target === "/projects") {
    void loaders.projects();
  } else if (target === "/projects/$id") {
    void loaders.projectDetail();
  } else if (target === "/orders") {
    void loaders.projects();
    void loaders.orders();
  } else if (target === "/profile") {
    void loaders.profile();
  }
}

export function prefetchRoute(target: string) {
  if (target === "/login") {
    void loaders.login();
  } else if (target === "/") {
    void loaders.materials();
    void queryClient
      .prefetchInfiniteQuery({
        queryKey: ["materials", "page_size=48&sort=created_desc"],
        initialPageParam: 1,
        queryFn: ({ pageParam }) =>
          get<{ items?: { primary_media_url?: string }[]; total?: number; page?: number }>(
            `/api/v1/materials?page_size=48&sort=created_desc&page=${pageParam}`,
          ),
        getNextPageParam: (lastPage, allPages) => {
          const loaded = allPages.reduce((sum, pg) => sum + (pg.items || []).length, 0);
          return loaded < Number(lastPage.total || 0) ? Number(lastPage.page || allPages.length) + 1 : undefined;
        },
        staleTime: 60_000,
      })
      .then(() => {
        const data = queryClient.getQueryData<{
          pages?: { items?: { primary_media_url?: string }[] }[];
        }>(["materials", "page_size=48&sort=created_desc"]);
        const urls = (data?.pages?.[0]?.items || []).slice(0, 4).map((it) => it.primary_media_url);
        if (urls.length) void preloadImageBatch(urls, { priority: "low", concurrency: 2 });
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
    void queryClient
      .prefetchInfiniteQuery({
        queryKey: ["collections-feed", "", ""],
        initialPageParam: 1,
        queryFn: ({ pageParam }) =>
          get<{ items?: { thumb_url?: string }[]; has_more?: boolean; page?: number }>(
            `/api/v1/collections/feed?page=${pageParam}&page_size=60`,
          ),
        getNextPageParam: (lastPage) => (lastPage.has_more ? Number(lastPage.page || 1) + 1 : undefined),
        staleTime: 60_000,
      })
      .then(() => {
        const data = queryClient.getQueryData<{
          pages?: { items?: { thumb_url?: string }[] }[];
        }>(["collections-feed", "", ""]);
        const urls = (data?.pages?.[0]?.items || []).slice(0, 6).map((it) => it.thumb_url);
        if (urls.length) void preloadImageBatch(urls, { priority: "low", concurrency: 3 });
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
    void queryClient.prefetchQuery({
      queryKey: ["orders", "", "", "", "deadline"],
      queryFn: () => get("/api/v1/orders?page_size=100&sort=deadline"),
      staleTime: 60_000,
    });
  } else if (target === "/profile") {
    void loaders.profile();
    if (isStaff()) return;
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
    const path = window.location.pathname;
    const isOrdersTab = path === "/projects" && new URLSearchParams(window.location.search).get("tab") === "orders";
    if (isStaff()) return prefetchRoute("/orders");
    if (path !== "/collections") prefetchRoute("/collections");
    if (path !== "/projects" || isOrdersTab) prefetchRoute("/projects");
    if (!isOrdersTab) prefetchRoute("/orders");
    if (path !== "/profile") void loaders.profile();
    window.setTimeout(() => {
      if (!navigator.onLine) return;
      if (!path.startsWith("/materials/")) void loaders.materialDetail();
      if (!path.startsWith("/projects/")) void loaders.projectDetail();
    }, 600);
  };
  const win = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  };
  window.setTimeout(() => {
    if (typeof win.requestIdleCallback === "function") {
      win.requestIdleCallback(run, { timeout: 2000 });
    } else {
      run();
    }
  }, 1500);
}

const AUTH_TTL = 5 * 60 * 1000;

async function requireAuth() {
  // Вход уже был: не ждём сеть. Если сессия кончилась, первый же запрос данных вернёт на вход
  if (queryClient.getQueryData(["me"])) return;
  try {
    await queryClient.fetchQuery({
      queryKey: ["me"],
      queryFn: () => coalesceBootstrap((d) => d.me, () => get("/api/v1/auth/me")),
      staleTime: AUTH_TTL,
    });
  } catch (e) {
    // Сервер на минуту недоступен: это не повод отправлять на вход
    if (!(e instanceof ApiError && (e.status === 401 || e.status === 403))) return;
    throw redirect({ to: "/login" });
  }
}

const STARTED = "swatch.started";

/** Кто работает на заказ, открывает приложение сразу на заказах. Дальше вкладки ведут куда обычно. */
function startOnOrders({ location, preload }: { location: { pathname: string; searchStr: string }; preload: boolean }) {
  if (preload || sessionStorage.getItem(STARTED)) return;
  sessionStorage.setItem(STARTED, "1");
  const me = queryClient.getQueryData<{ settings?: { work_mode?: string } }>(["me"]);
  if (location.pathname === "/" && !location.searchStr && me?.settings?.work_mode === "orders") {
    throw redirect({ to: "/projects", search: { tab: "orders" } as never, replace: true });
  }
}

/** Помощнику открыты заказы и профиль, остальное сервер всё равно не отдаст. */
function keepStaffOnOrders({ location }: { location: { pathname: string } }) {
  if (isStaff() && !["/projects", "/profile"].includes(location.pathname)) {
    throw redirect({ to: "/projects", search: { tab: "orders" } as never, replace: true });
  }
}

const rootRoute = createRootRoute();

const layoutRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "app",
  beforeLoad: async (ctx) => {
    await requireAuth();
    keepStaffOnOrders(ctx);
    startOnOrders(ctx);
  },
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

// Вне общей оболочки: на лист не должны попасть меню и шапка
const documentRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/documents/$id",
  beforeLoad: requireAuth,
  component: lazyRouteComponent(loaders.document, "OrderDocument"),
});

const routeTree = rootRoute.addChildren([
  loginRoute,
  documentRoute,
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

function RouteErrorFallback({ error, reset }: ErrorComponentProps) {
  const message =
    error instanceof Error && error.message ? error.message : i18n.t("Ошибка загрузки");
  return (
    <Box sx={{ p: { xs: 2, md: 4 }, maxWidth: 520, mx: "auto", mt: 4 }}>
      <Alert severity="error" sx={{ mb: 2 }}>
        {message}
      </Alert>
      <Stack direction="row" spacing={1} justifyContent="flex-end">
        <Button variant="outlined" onClick={() => void router.navigate({ to: "/" })}>
          {i18n.t("nav.materials")}
        </Button>
        <Button
          variant="contained"
          onClick={() => {
            reset();
            void router.invalidate();
          }}
        >
          {i18n.t("common.retry")}
        </Button>
      </Stack>
    </Box>
  );
}

// Без defaultViewTransition: исключает AbortError «Transition was skipped» при быстрой навигации.
export const router = createRouter({
  routeTree,
  defaultPreload: "intent",
  defaultPendingComponent: BrandLoader,
  defaultPendingMs: 250,
  defaultPendingMinMs: 0, // по умолчанию заставка висит не меньше 500 мс, даже если всё готово
  defaultErrorComponent: RouteErrorFallback,
  defaultNotFoundComponent: () => (
    <Box sx={{ p: 2, maxWidth: 520, mx: "auto", mt: 4 }}>
      <LoadFailed title={i18n.t("Такой страницы нет")} to="/" toLabel={i18n.t("nav.materials")} />
    </Box>
  ),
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
