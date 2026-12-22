import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import fastifyStatic from '@fastify/static'
import { buildApp } from './app.ts'

/**
 * The QA Tool on a server (npm run build:server, then npm start): one process serves the web app
 * (dist/) and the API (/api). Settings come from .env (see .env.example), plus:
 *   PORT     default 8788
 *   HOST     default 127.0.0.1: put an HTTPS proxy (nginx, a load balancer) in front.
 *            0.0.0.0 inside Docker.
 *   WEB_DIR  default ./dist
 * Run one copy only: it keeps the sheet list in memory (it is the only one writing to the QA folder).
 */
const PORT = Number(process.env.PORT ?? process.env.API_PORT ?? 8788)
const HOST = process.env.HOST ?? '127.0.0.1'
const WEB_DIR = resolve(process.env.WEB_DIR ?? 'dist')

if (!existsSync(resolve(WEB_DIR, 'index.html'))) {
  console.error(`No web app in ${WEB_DIR}: run "npm run build" first (or set WEB_DIR).`)
  process.exit(1)
}

async function main() {
  const { app, close, configError } = buildApp()
  if (configError) process.exit(1)

  await app.register(fastifyStatic, {
    root: WEB_DIR,
    wildcard: false,
    // Cache headers are set below, per kind of file.
    cacheControl: false,
    // Built files carry a content hash in their name, so they never change; the page itself must always be fresh.
    setHeaders: (res, path) => {
      if (/[\\/]assets[\\/]/.test(path)) res.setHeader('cache-control', 'public, max-age=31536000, immutable')
      else if (/[\\/]ocr[\\/]/.test(path)) res.setHeader('cache-control', 'public, max-age=604800, stale-while-revalidate=86400')
      else res.setHeader('cache-control', 'no-cache')
    },
  })
  // The app uses #/ links, so only unknown non-API paths need the page; unknown API paths stay 404.
  app.setNotFoundHandler((req, reply) =>
    req.url.startsWith('/api/') ? reply.code(404).send({ message: 'Not found.' }) : reply.header('cache-control', 'no-cache').sendFile('index.html'))

  await app.listen({ host: HOST, port: PORT })

  const shutdown = async () => { await close(); process.exit(0) }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

main().catch((e) => { console.error(e); process.exit(1) })
