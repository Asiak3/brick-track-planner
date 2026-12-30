// Vitest fails to start on Windows when the working directory has a lower-case drive
// letter (VS Code terminals often use "e:\"), so start it from the upper-case spelling.
import { spawnSync } from 'node:child_process'
const cwd = process.cwd().replace(/^[a-z]:/, d => d.toUpperCase())
const r = spawnSync(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', ...process.argv.slice(2)], { cwd, stdio: 'inherit' })
process.exit(r.status ?? 1)
