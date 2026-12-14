import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "prompt",
      includeAssets: ["icon-192.png", "icon-512.png", "icon-maskable-512.png"],
      manifest: {
        name: "Моя мастерская — швейный дневник",
        short_name: "Мастерская",
        description: "Каждый отрез на счету: ткани, изделия, время и себестоимость пошива",
        lang: "ru",
        theme_color: "#F6FBF2",
        background_color: "#F6FBF2",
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
        // Графики (recharts) не выносим в общий чанк: иначе он preload-ится на каждой странице, а нужен только в профиле
        manualChunks: {
          "react-vendor": ["react", "react-dom", "@tanstack/react-router", "@tanstack/react-query"],
        },
      },
    },
  },
});
