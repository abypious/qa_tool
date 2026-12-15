// Builds .vercel/output (Vercel Build Output API v3): the web app as static files, the API as one
// Node function. Run by `npm run vercel-build` — Vercel runs it when it builds the project.
import { build } from 'esbuild'
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'

const out = '.vercel/output'
rmSync(out, { recursive: true, force: true })
cpSync('dist', `${out}/static`, { recursive: true })

const fn = `${out}/functions/api.func`
mkdirSync(fn, { recursive: true })
await build({
  entryPoints: ['api/index.ts'],
  outfile: `${fn}/index.js`,
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  // Optional native speed-ups of ssh2; it falls back to plain JavaScript without them.
  external: ['cpu-features', '*.node'],
  logLevel: 'warning',
})
writeFileSync(`${fn}/package.json`, JSON.stringify({ type: 'commonjs' }))
writeFileSync(`${fn}/.vc-config.json`, JSON.stringify({ runtime: 'nodejs20.x', handler: 'index.js', launcherType: 'Nodejs', maxDuration: 60 }, null, 2))

writeFileSync(`${out}/config.json`, JSON.stringify({
  version: 3,
  routes: [
    { src: '^/api/(.*)$', dest: '/api?__p=$1' },
    { handle: 'filesystem' },
  ],
}, null, 2))
console.log(`Vercel output ready in ${out}`)
