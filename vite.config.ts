import { defineConfig } from 'vite';

export default defineConfig({
  root: 'web',
  base: '/',
  build: {
    outDir: '../dist/web',
    emptyOutDir: true,
    chunkSizeWarningLimit: 1600,
    // The CSP allows fonts from the application only: never inline a font
    // as a data: URI. Other assets keep the default limit.
    assetsInlineLimit: (file) =>
      /\.(?:woff2?|ttf|otf|eot)$/i.test(file) ? false : undefined,
  },
});
