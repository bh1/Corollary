import { defineConfig } from 'vite'
import { configDefaults } from 'vitest/config'
import react from '@vitejs/plugin-react'
import pkg from './package.json' with { type: 'json' }

// Dev server is only ever started by `tauri dev` (beforeDevCommand)
export default defineConfig({
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __BUILD_ID__: JSON.stringify(Date.now().toString(36)),
  },
  clearScreen: false,
  build: {
    // The main bundle holds React, the Dashboard with chart.js and the dialogs (~1,120 kB); the other tabs load on demand. The default 500 kB limit warned on every build, hiding real regressions.
    chunkSizeWarningLimit: 1200,
  },
  server: {
    open: false,
    port: 5173,
    strictPort: true,
  },
  test: {
    // The plan-optimizer searches take about 5 s, the default limit, on a CI runner.
    testTimeout: 20_000,
    environment: 'node',
    exclude: [...configDefaults.exclude, 'tests/e2e/**', '.*/**'],
    reporters: ['default', './scripts/progressReporter.ts'],
    setupFiles: ['./src/test/setupLocalStorage.ts'],
    // CSS imports are empty in tests unless listed; tokens.contrast.test.ts and kpiRows.test.ts read these as text.
    css: { include: [/tokens\.css/, /src\/style\.css/] },
    // Opt-in only (`npm run test:coverage`); no thresholds, so it never fails a run.
    coverage: {
      provider: 'v8',
      include: ['src/calc/**/*.ts'],
      exclude: ['**/*.test.ts', '**/*.bench.ts', '**/__fixtures__/**', 'src/calc/statute/**'],
      reporter: ['text-summary', 'html', 'json-summary'],
      reportsDirectory: './coverage',
    },
  },
})
