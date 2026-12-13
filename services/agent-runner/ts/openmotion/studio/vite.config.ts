import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import { openmotionI18nPlugin } from './vite-i18n-plugin';

const local = (file: string) => fileURLToPath(new URL(file, import.meta.url));

export default defineConfig({
  base: '/',
  root: local('./'),
  plugins: [react(), tailwindcss(), openmotionI18nPlugin()],
  define: { __STUDIO_VERSION__: JSON.stringify('0.9.7'), ...(!process.env.VITEST ? { 'import.meta.env.VITE_HYPERFRAMES_NO_TELEMETRY': JSON.stringify('1') } : {}) },
  resolve: { alias: [
    { find: 'open-design-ui', replacement: local('../packages/open-design-ui') },
    { find: 'canvas', replacement: local('./src/shims/canvasBrowserStub.js') },
    { find: /^\/design-system\//, replacement: local('../packages/design-system/') },
  ] },
  build: { outDir: 'build', assetsDir: 'editor-assets', emptyOutDir: true, sourcemap: false, chunkSizeWarningLimit: 4500 },
});
