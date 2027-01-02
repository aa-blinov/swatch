import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    {
      // Шрифты качаются вместе с кодом, а не после него
      name: "preload-fonts",
      transformIndexHtml: {
        order: "post",
        handler: (_html, ctx) =>
          Object.keys(ctx.bundle ?? {})
            .filter((f) => /roboto-cyrillic-(400|500)-normal.*\.woff2$/.test(f))
            .map((f) => ({
              tag: "link",
              attrs: { rel: "preload", as: "font", type: "font/woff2", href: `/${f}`, crossorigin: "" },
              injectTo: "head" as const,
            })),
      },
    },
    react(),
    VitePWA({
      registerType: "prompt",
      injectRegister: false, // регистрируем сами в main.tsx
      includeAssets: [
        "favicon.svg",
        "icon-192.png",
        "icon-512.png",
        "icon-maskable-512.png",
        "mascot/cat-body.webp",
        "mascot/cat-tail.webp",
        "mascot/cat-blink.webp",
      ],
      manifest: {
        name: "Лапка — швейная мастерская",
        short_name: "Лапка",
        description: "Ткани, идеи, изделия, таймер и себестоимость пошива",
        lang: "ru",
        theme_color: "#FEF1E8",
        background_color: "#FEF1E8",
        display: "standalone",
        orientation: "portrait",
        start_url: "/",
        icons: [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        clientsClaim: false,
        skipWaiting: false,
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/api\//, /^\/mcp(?:\/|$)/, /^\/oauth\//, /^\/\.well-known\//],
        globIgnores: ["**/i18n-en-*.js", "**/color-utils-*.js", "**/dynamicPalette-*.js"],
        runtimeCaching: [
          {
            urlPattern: ({ url, request }) =>
              request.method === "GET" &&
              request.destination === "image" &&
              /^\/api\/v1\/media\/[^/]+\/content$/.test(url.pathname),
            handler: "CacheFirst",
            options: {
              cacheName: "swatch-images",
              cacheableResponse: { statuses: [200] },
              expiration: { maxEntries: 400, maxAgeSeconds: 86400 * 30, purgeOnQuotaError: true },
            },
          },
          {
            urlPattern: ({ url }) =>
              url.pathname.startsWith("/api/") ||
              url.pathname === "/mcp" ||
              url.pathname.startsWith("/mcp/") ||
              url.pathname.startsWith("/oauth/") ||
              url.pathname.startsWith("/.well-known/"),
            handler: "NetworkOnly",
          },
          {
            urlPattern: ({ url }) => url.pathname.startsWith("/assets/"),
            handler: "CacheFirst",
            options: { cacheName: "swatch-assets", expiration: { maxEntries: 60, maxAgeSeconds: 86400 * 365 } },
          },
          {
            urlPattern: ({ request }) => request.destination === "image",
            handler: "StaleWhileRevalidate",
            options: { cacheName: "swatch-static-images", expiration: { maxEntries: 100, maxAgeSeconds: 86400 * 30 } },
          },
        ],
      },
    }),
  ],
  server: {
    port: 5173,
    proxy: {
      "/api": "http://localhost:8000",
      "/mcp": "http://localhost:8000",
      "/oauth": "http://localhost:8000",
      "/.well-known": "http://localhost:8000",
    },
  },
  preview: {
    port: 5173,
    proxy: {
      "/api": "http://localhost:8000",
      "/mcp": "http://localhost:8000",
      "/oauth": "http://localhost:8000",
      "/.well-known": "http://localhost:8000",
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/@material/material-color-utilities")) {
            return "color-utils";
          }
          if (
            id.includes("node_modules/react/") ||
            id.includes("node_modules/react-dom/") ||
            id.includes("node_modules/scheduler/") ||
            id.includes("node_modules/@tanstack/")
          ) {
            return "react-vendor";
          }
          if (
            id.includes("node_modules/@mui/") ||
            id.includes("node_modules/@emotion/") ||
            id.includes("node_modules/react-transition-group/") ||
            id.includes("node_modules/stylis/")
          ) {
            return "mui-vendor";
          }
          return undefined;
        },
      },
    },
  },
});
