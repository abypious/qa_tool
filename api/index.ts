import type { IncomingMessage, ServerResponse } from 'node:http'
import { buildApp } from '../server/app.ts'

/**
 * Vercel serverless entry. Every /api/* request is routed here as /api?__p=<rest>
 * (see scripts/vercel-output.mjs); the original path is put back and Fastify answers it.
 */
const { app } = buildApp({ serverless: true })
const ready = app.ready()

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? '/', 'http://x')
  const p = url.searchParams.get('__p')
  if (p !== null) {
    url.searchParams.delete('__p')
    const q = url.searchParams.toString()
    req.url = `/api/${p}${q ? `?${q}` : ''}`
  }
  await ready
  app.server.emit('request', req, res)
}
