// Mutation testing for the pure calc modules. Local only: `npm run test:mutation`
// (not in `npm test` or CI). Override the default target with
// `npm run test:mutation -- --mutate src/calc/ss.ts`.
/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
export default {
  testRunner: 'vitest',
  plugins: ['@stryker-mutator/vitest-runner'],
  vitest: { configFile: 'vitest.mutation.config.ts', related: true },
  mutate: ['src/calc/irmaa.ts', 'src/calc/rmd.ts', 'src/calc/aca.ts'],
  coverageAnalysis: 'perTest',
  reporters: ['clear-text', 'progress', 'html', 'json'],
  htmlReporter: { fileName: 'reports/mutation/index.html' },
  jsonReporter: { fileName: 'reports/mutation/mutation.json' },
  tempDirName: '.stryker-tmp',
  ignorePatterns: ['src-tauri/target', 'reports', 'test-results', 'playwright-report', 'dist'],
  concurrency: 6,
  timeoutMS: 60000,
  thresholds: { high: 90, low: 75, break: null },
}
