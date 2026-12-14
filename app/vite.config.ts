import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { VitePWA } from 'vite-plugin-pwa';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));

import { readFileSync } from 'node:fs';
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  root,
  base: '/compas/app/',
  plugins: [
    svelte(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'icons/*.png'],
      manifest: {
        name: 'Compas',
        lang: 'es',
        dir: 'ltr',
        short_name: 'Compas',
        description: 'Marching band drill editor',
        start_url: '/compas/app/',
        scope: '/compas/app/',
        display: 'standalone',
        background_color: '#0b0a14',
        theme_color: '#0b0a14',
        file_handlers: [
          {
            action: '/compas/app/',
            accept: { 'application/x-compas+zip': ['.compas'] },
          },
        ],
        // Android: "Compas" in the system share sheet for .compas files (opens the viewer); see public/share-target-sw.js
        share_target: {
          action: '/compas/app/share-target',
          method: 'POST',
          enctype: 'multipart/form-data',
          params: {
            files: [
              {
                name: 'file',
                accept: [
                  '.compas',
                  'application/x-compas+zip',
                  'application/zip',
                  'application/octet-stream',
                ],
              },
            ],
          },
        },
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,webmanifest}'],
        navigateFallback: 'index.html',
        importScripts: ['share-target-sw.js'],
      },
    }),
  ],
  build: { outDir: fileURLToPath(new URL('../dist/app', import.meta.url)), emptyOutDir: true },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
