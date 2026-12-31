import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = fileURLToPath(new URL('../../', import.meta.url))

describe('update:annual under plain Node', () => {
  it('loads its whole import graph through register-ts.mjs and reaches argument parsing', () => {
    const run = spawnSync(process.execPath, ['--import', './scripts/lib/register-ts.mjs', 'scripts/annual-update/index.ts', '--year', 'notanumber'], { cwd: root, encoding: 'utf8' })
    expect(run.stderr).not.toContain('ERR_MODULE_NOT_FOUND')
    expect(run.stderr).toContain('--year must be a calendar year')
    expect(run.status).not.toBe(0)
  }, 30_000)
})
