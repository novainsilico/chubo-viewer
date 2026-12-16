import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

// Serves the web modules from the repository root for module tests, without the CLI.
export default defineConfig({
  root: fileURLToPath(new URL('../..', import.meta.url)),
  // MODULES_PORT lets two worktrees run module tests at the same time.
  server: {
    host: '127.0.0.1',
    port: Number(process.env.MODULES_PORT ?? 4174),
    strictPort: true,
    // Module tests need no reload. Watching the repository root would also
    // follow the symlinks of .direnv/ into the Nix store and stall the server.
    watch: null,
  },
  // Bundle every dependency before the first page load, so that a test never
  // sees Vite reload the page after it discovers a new dependency.
  optimizeDeps: { entries: ['web/**/*.ts'] },
});
