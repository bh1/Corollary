import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'

const rootDir = import.meta.dirname

// Library build: ESM module + a UMD global (window.CorollaryUI).
export default defineConfig({
  plugins: [react()],
  build: {
    lib: {
      entry: resolve(rootDir, 'src/index.ts'),
      name: 'CorollaryUI',
      formats: ['es', 'umd'],
      fileName: format => (format === 'es' ? 'corollary-ui.js' : 'corollary-ui.umd.cjs'),
    },
    rollupOptions: {
      external: ['react', 'react-dom', 'react/jsx-runtime', 'react-dom/client'],
      output: {
        globals: {
          react: 'React',
          'react-dom': 'ReactDOM',
          'react/jsx-runtime': 'jsxRuntime',
          'react-dom/client': 'ReactDOM',
        },
        assetFileNames: 'styles.css',
      },
    },
    cssCodeSplit: false,
  },
})
