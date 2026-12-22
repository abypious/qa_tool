// Builds the server for running on a machine of your own: one file, build/server.cjs, with every
// dependency inside, so the server needs only Node (no npm install of dev tools there).
// Run by `npm run build:server` (after `npm run build`, which makes the web app in dist/).
import { build } from 'esbuild'
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs'

const out = 'build'
rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
await build({
  entryPoints: ['server/production.ts'],
  outfile: `${out}/server.cjs`,
  bundle: true,
  platform: 'node',
  target: `node${process.versions.node.split('.')[0]}`,
  format: 'cjs',
  // Optional native speed-ups of ssh2; it falls back to plain JavaScript without them.
  external: ['cpu-features', '*.node'],
  logLevel: 'warning',
})
// The web app next to it, so build/ is all that has to be copied to the server.
if (existsSync('dist/index.html')) cpSync('dist', `${out}/dist`, { recursive: true })
console.log(`Server ready in ${out}/ (start it with: npm start)`)
