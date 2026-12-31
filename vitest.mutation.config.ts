import { defineConfig } from 'vite'
import base from './vite.config'

// Test set for `npm run test:mutation` (Stryker). Many calc suites run projections while
// collecting their tests, which Stryker marks as "static" coverage and answers by running
// every test for every mutant; keeping this to the calc suites holds a mutant to ~20 s
// instead of the whole ~17k-test run. MUTATION_TESTS="glob,glob" widens or narrows it.
const include = process.env.MUTATION_TESTS?.split(',').map(s => s.trim()).filter(Boolean)
  ?? ['src/calc/**/*.test.ts']

export default defineConfig({
  ...base,
  test: { ...base.test, include, reporters: ['default'] },
})
