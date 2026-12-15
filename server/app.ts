import Fastify, { type FastifyReply } from 'fastify'
import { ConfigError, describeSftpConfig, loadSftpConfig } from './config.ts'
import { StorageError } from './storage/connect.ts'
import { SftpFs } from './storage/remoteFs.ts'
import { EXPORT_NAME, ID, IMAGE_FILE, MIME, SheetStore, type Sheet } from './sheets.ts'
import { ClientStore } from './clients.ts'

/**
 * The API between the web app and the SFTP folder. The browser never sees the SFTP credentials.
 * Used by server/main.ts (local, long-running) and api/index.ts (Vercel, serverless).
 */
export function buildApp(opts: { serverless?: boolean } = {}) {
  const serverless = !!opts.serverless
  // Vercel takes at most 4.5 MB per request, so there screenshots and exports travel one piece at a time.
  const app = Fastify({ bodyLimit: (serverless ? 5 : 80) * 1024 * 1024, logger: { level: 'info' } })
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_req, body, done) => done(null, body))

  let cfg: ReturnType<typeof loadSftpConfig> | undefined
  let configError = ''
  try {
    cfg = loadSftpConfig()
  } catch (err) {
    configError = (err as ConfigError).message
    app.log.error(configError)
  }
  const fs = cfg ? new SftpFs(cfg) : undefined
  const store = cfg && fs ? new SheetStore(fs, cfg.basePath, { fresh: serverless }) : undefined
  const clients = cfg && fs ? new ClientStore(fs, cfg.basePath) : undefined
  if (cfg) app.log.info(`Storage: ${describeSftpConfig(cfg)}`)

  function fail(reply: FastifyReply, err: unknown) {
    const status = err instanceof StorageError ? ({ NOT_FOUND: 404, CONFLICT: 409, UNREACHABLE: 503, AUTH_FAILED: 503, HOST_KEY_MISMATCH: 503, IO: 502 } as const)[err.code] : 500
    app.log.error({ err: (err as Error)?.cause ?? err }, (err as Error)?.message)
    return reply.code(status).send({ message: err instanceof StorageError ? err.message : 'Unexpected server error; see the server log.' })
  }

  // Without valid SFTP settings every route answers with what is missing instead of crashing.
  app.addHook('onRequest', async (_req, reply) => {
    if (!store) return reply.code(500).send({ message: `The server's storage settings are incomplete: ${configError}` })
  })

  app.get('/api/health', async () => ({ storage: `${cfg!.host}:${cfg!.basePath}`, healthy: fs!.healthy, chunked: serverless }))

  app.get('/api/sheets', async (_req, reply) => {
    try { return await store!.list() } catch (e) { return fail(reply, e) }
  })

  app.get<{ Params: { id: string }; Querystring: { images?: string } }>('/api/sheets/:id', async (req, reply) => {
    if (!ID.test(req.params.id)) return reply.code(400).send({ message: 'Bad sheet id.' })
    try {
      // ?images=0: screenshots by file name only; the browser fetches them one by one.
      const s = req.query.images === '0' ? await store!.meta(req.params.id) : await store!.get(req.params.id)
      return s ?? reply.code(404).send({ message: 'This QA sheet was not found on the server.' })
    } catch (e) { return fail(reply, e) }
  })

  app.get<{ Params: { id: string; file: string } }>('/api/sheets/:id/images/:file', async (req, reply) => {
    const { id, file } = req.params
    if (!ID.test(id) || !IMAGE_FILE.test(file)) return reply.code(400).send({ message: 'Bad screenshot name.' })
    try {
      const data = await store!.image(id, file)
      return reply.type(MIME[file.split('.').pop()!]).header('cache-control', 'private, max-age=31536000, immutable').send(data)
    } catch (e) { return fail(reply, e) }
  })

  app.put<{ Params: { id: string; file: string }; Body: Buffer }>('/api/sheets/:id/images/:file', async (req, reply) => {
    const { id, file } = req.params
    if (!ID.test(id) || !IMAGE_FILE.test(file) || !Buffer.isBuffer(req.body) || !req.body.length) return reply.code(400).send({ message: 'Bad screenshot.' })
    try { await store!.putImage(id, file, req.body); return { file } } catch (e) { return fail(reply, e) }
  })

  app.put<{ Params: { id: string }; Body: Sheet }>('/api/sheets/:id', async (req, reply) => {
    const s = req.body
    if (!ID.test(req.params.id) || !s || s.id !== req.params.id || !Array.isArray(s.evidence) || typeof s.updatedAt !== 'string') {
      return reply.code(400).send({ message: 'The sheet sent to the server is not valid.' })
    }
    try { return await store!.put(s) } catch (e) { return fail(reply, e) }
  })

  app.delete<{ Params: { id: string } }>('/api/sheets/:id', async (req, reply) => {
    if (!ID.test(req.params.id)) return reply.code(400).send({ message: 'Bad sheet id.' })
    try { await store!.remove(req.params.id); return reply.code(204).send() } catch (e) { return fail(reply, e) }
  })

  app.put<{ Params: { name: string }; Querystring: { part?: string; parts?: string }; Body: Buffer }>('/api/exports/:name', async (req, reply) => {
    const part = Number(req.query.part ?? 0)
    const parts = Number(req.query.parts ?? 1)
    if (!EXPORT_NAME.test(req.params.name) || !Buffer.isBuffer(req.body) || !Number.isInteger(part) || !Number.isInteger(parts) || parts < 1 || parts > 50 || part < 0 || part >= parts) {
      return reply.code(400).send({ message: 'Bad export file.' })
    }
    try { return { path: await store!.saveExportPart(req.params.name, part, parts, req.body) } } catch (e) { return fail(reply, e) }
  })

  app.get('/api/clients', async (_req, reply) => {
    try { return await clients!.get() } catch (e) { return fail(reply, e) }
  })

  app.put<{ Body: { version: number; me: string; clients: unknown[] } }>('/api/clients', async (req, reply) => {
    const b = req.body
    if (!b || !Array.isArray(b.clients) || typeof b.version !== 'number') return reply.code(400).send({ message: 'The client list sent to the server is not valid.' })
    try { return await clients!.save(b, b.version) } catch (e) { return fail(reply, e) }
  })

  return { app, close: async () => { await app.close(); await fs?.close().catch(() => undefined) }, configError }
}
