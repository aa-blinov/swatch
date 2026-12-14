import {
  createRootRoute, createRoute, createRouter, redirect, useParams,
} from "@tanstack/react-router";
import { Suspense, lazy } from "react";
import { useTranslation } from "react-i18next";

import { Layout } from "../components/Layout";
import { LoginPage } from "../features/auth/LoginPage";
import { ApiError, get } from "../lib/api";

// Lazy-маршруты: страницы грузятся отдельными чанками по мере навигации
const MaterialsPage = lazy(() => import("../features/materials/MaterialsPage").then((m) => ({ default: m.MaterialsPage })));
const MaterialDetailPage = lazy(() => import("../features/materials/MaterialsPage").then((m) => ({ default: m.MaterialDetailPage })));
const CollectionsPage = lazy(() => import("../features/collections/CollectionsPage").then((m) => ({ default: m.CollectionsPage })));
const CollectionDetailPage = lazy(() => import("../features/collections/CollectionsPage").then((m) => ({ default: m.CollectionDetailPage })));
const ProjectsPage = lazy(() => import("../features/projects/ProjectsPage").then((m) => ({ default: m.ProjectsPage })));
const ProjectDetailPage = lazy(() => import("../features/projects/ProjectDetailPage").then((m) => ({ default: m.ProjectDetailPage })));
const ProfilePage = lazy(() => import("../features/profile/ProfilePage").then((m) => ({ default: m.ProfilePage })));

function PageFallback() {
  const { t } = useTranslation();
  return <div className="p-6 text-[var(--color-muted)]" role="status">{t("Загрузка…")}</div>;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function withSuspense(Comp: any) {
  return function LazyPage(props: any) {
    return (
      <Suspense fallback={<PageFallback />}>
        <Comp {...props} />
      </Suspense>
    );
  };
}

async function requireAuth() {
  try {
    await get("/api/v1/auth/me");
  } catch (e) {
    // Нет сети — показываем кешированную оболочку и таймер; только реальная
    // ошибка авторизации отправляет на форму входа.
    if (e instanceof ApiError && e.status === 0) return;
    throw redirect({ to: "/login" });
  }
}

const rootRoute = createRootRoute();

const layoutRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "app",
  beforeLoad: requireAuth,
  component: Layout,
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/login",
  component: LoginPage,
});

function useIdParam(): string {
  return (useParams({ strict: false }) as { id: string }).id;
}
function MaterialDetailRoute() {
  const id = useIdParam();
  return <Suspense fallback={<PageFallback />}><MaterialDetailPage id={id} /></Suspense>;
}
function CollectionDetailRoute() {
  const id = useIdParam();
  return <Suspense fallback={<PageFallback />}><CollectionDetailPage id={id} /></Suspense>;
}
function ProjectDetailRoute() {
  const id = useIdParam();
  return <Suspense fallback={<PageFallback />}><ProjectDetailPage id={id} /></Suspense>;
}

const materialsRoute = createRoute({
  getParentRoute: () => layoutRoute,
  path: "/",
  component: withSuspense(MaterialsPage),
});

const materialRoute = createRoute({
  getParentRoute: () => layoutRoute,
  path: "/materials/$id",
  component: MaterialDetailRoute,
});

const collectionsRoute = createRoute({
  getParentRoute: () => layoutRoute,
  path: "/collections",
  component: withSuspense(CollectionsPage),
});

const collectionRoute = createRoute({
  getParentRoute: () => layoutRoute,
  path: "/collections/$id",
  component: CollectionDetailRoute,
});

const projectsRoute = createRoute({
  getParentRoute: () => layoutRoute,
  path: "/projects",
  component: withSuspense(ProjectsPage),
});

const projectRoute = createRoute({
  getParentRoute: () => layoutRoute,
  path: "/projects/$id",
  component: ProjectDetailRoute,
});

const profileRoute = createRoute({
  getParentRoute: () => layoutRoute,
  path: "/profile",
  component: withSuspense(ProfilePage),
});

const routeTree = rootRoute.addChildren([
  loginRoute,
  layoutRoute.addChildren([
    materialsRoute, materialRoute, collectionsRoute, collectionRoute,
    projectsRoute, projectRoute, profileRoute,
  ]),
]);

export const router = createRouter({ routeTree, defaultPreload: "intent", defaultViewTransition: true });

declare module "@tanstack/react-router" {
  interface Register { router: typeof router }
}
