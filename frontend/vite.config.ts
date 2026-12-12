import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["icon-192.png", "icon-512.png", "icon-maskable-512.png"],
      manifest: {
        name: "Swatch — швейная мастерская",
        short_name: "Swatch",
        description: "Ткани, изделия, время и себестоимость пошива",
        lang: "ru",
        theme_color: "#F8F7F4",
        background_color: "#F8F7F4",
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
        clientsClaim: true,
        skipWaiting: true,
        navigateFallback: "/index.html",
        runtimeCaching: [
          {
            // Приватные API не кешируем в общем кеше SW (ТЗ §22)
            urlPattern: ({ url }) => url.pathname.startsWith("/api/"),
            handler: "NetworkOnly",
          },
          {
            urlPattern: ({ request }) => request.destination === "image",
            handler: "StaleWhileRevalidate",
            options: { cacheName: "swatch-images", expiration: { maxEntries: 200, maxAgeSeconds: 86400 * 30 } },
          },
        ],
      },
    }),
  ],
  server: {
    port: 5173,
    proxy: { "/api": "http://localhost:8000" },
  },
  build: {
    rollupOptions: {
      output: {
        // Разделение бандла: тяжёлые вендоры отдельными чанками (P1 perf)
        manualChunks: {
          "react-vendor": ["react", "react-dom", "@tanstack/react-router", "@tanstack/react-query"],
          charts: ["recharts"],
        },
      },
    },
  },
});
