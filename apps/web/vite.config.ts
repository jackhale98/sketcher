import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version: string;
};

function commit(): string {
  const fromCi = process.env.GITHUB_SHA ?? process.env.CF_PAGES_COMMIT_SHA;
  if (fromCi) return fromCi.slice(0, 7);
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
  } catch {
    return 'dev';
  }
}

// Base path for hosting under a sub-path: CI sets /<repo>/ for GitHub Pages; './' for the
// artifact preview; '/' (default) for local dev and the E2E tests.
const base = process.env.BASE_PATH ?? '/';
const version = pkg.version;
const sha = commit();

export default defineConfig({
  base,
  define: {
    __APP_VERSION__: JSON.stringify(version),
    __APP_COMMIT__: JSON.stringify(sha),
    __APP_BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  plugins: [
    svelte(),
    VitePWA({
      // Prompt, never auto-reload: the owner must not be trapped on (or yanked off) a build (plan §17.4).
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['icons/*.svg', 'icons/*.png', 'ink-test/index.html'],
      manifest: {
        id: base,
        name: 'Mechanical Sketchbook',
        short_name: 'MechSketch',
        description: 'Measured mechanical sketching and planar kinematics, offline.',
        start_url: base,
        scope: base,
        display: 'standalone',
        orientation: 'any',
        background_color: '#f3f0e8',
        theme_color: '#f3f0e8',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'icons/icon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      },
      workbox: {
        cacheId: `mechsketch-${version}`,
        globPatterns: ['**/*.{js,css,html,wasm,svg,png,webmanifest}', 'samples/*.mechsketch.json'],
        globIgnores: ['spikes/**', 'about/**'],
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [/\/ink-test\//, /\/spikes\//, /\/about\//],
        cleanupOutdatedCaches: true,
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
      },
    }),
  ],
  worker: { format: 'es' },
  build: { target: 'es2022', sourcemap: true },
  server: { fs: { allow: ['../..'] } },
});
