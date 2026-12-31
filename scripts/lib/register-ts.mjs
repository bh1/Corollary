import { registerHooks } from 'node:module'

// src/ imports use bundler-style specifiers (extensionless, or `.js` naming a `.ts` file); this lets plain Node load them for the scripts.
registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context)
    } catch (error) {
      if (error?.code === 'ERR_MODULE_NOT_FOUND' && /^\.{1,2}\//.test(specifier)) {
        const candidates = /\.js$/.test(specifier)
          ? [specifier.replace(/\.js$/, '.ts'), specifier.replace(/\.js$/, '.tsx')]
          : ['.ts', '.tsx', '/index.ts'].map(suffix => specifier + suffix)
        for (const candidate of candidates) {
          try {
            return nextResolve(candidate, context)
          } catch {
            // try the next candidate
          }
        }
      }
      throw error
    }
  },
})
