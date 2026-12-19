// Builds .vercel/output (Vercel Build Output API v3): the web app as static files, the API as one
// Node function. Run by `npm run vercel-build` — Vercel runs it when it builds the project.
import { build } from 'esbuild'
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'

const out = '.vercel/output'
// The function runs on the same Node major version Vercel builds with (Project Settings → Node.js Version),
// so it never names a runtime Vercel has retired.
const node = process.versions.node.split('.')[0]
rmSync(out, { recursive: true, force: true })
cpSync('dist', `${out}/static`, { recursive: true })

const fn = `${out}/functions/api.func`
mkdirSync(fn, { recursive: true })
await build({
  entryPoints: ['api/index.ts'],
  outfile: `${fn}/index.js`,
  bundle: true,
  platform: 'node',
  target: `node${node}`,
  format: 'cjs',
  // Optional native speed-ups of ssh2; it falls back to plain JavaScript without them.
  external: ['cpu-features', '*.node'],
  // Smaller file: a cold start reads and parses it faster.
  minify: true,
  logLevel: 'warning',
})
writeFileSync(`${fn}/package.json`, JSON.stringify({ type: 'commonjs' }))
writeFileSync(`${fn}/.vc-config.json`, JSON.stringify({ runtime: `nodejs${node}.x`, handler: 'index.js', launcherType: 'Nodejs', maxDuration: 60, regions: ['bom1'] } /* run next to the SFTP server (AWS Mumbai); the default, Washington, adds ~200 ms to every SFTP step */, null, 2))

writeFileSync(`${out}/config.json`, JSON.stringify({
  version: 3,
  routes: [
    // Built files have a content hash in their name, so they never change: browsers keep them for a year.
    { src: '^/assets/(.*)$', headers: { 'cache-control': 'public, max-age=31536000, immutable' }, continue: true },
    // The OCR engine (11 MB) changes only with a new tesseract.js version.
    { src: '^/ocr/(.*)$', headers: { 'cache-control': 'public, max-age=604800, stale-while-revalidate=86400' }, continue: true },
    { src: '^/api/(.*)$', dest: '/api?__p=$1' },
    { handle: 'filesystem' },
  ],
}, null, 2))
console.log(`Vercel output ready in ${out}`)
