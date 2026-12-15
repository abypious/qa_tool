import Fastify, { type FastifyReply } from 'fastify'
import { ConfigError, describeSftpConfig, loadSftpConfig } from './config.ts'
import { StorageError } from './storage/connect.ts'
import { SftpFs } from './storage/remoteFs.ts'
import { EXPORT_NAME, ID, SheetStore, type Sheet } from './sheets.ts'
import { ClientStore } from './clients.ts'

/**
 * Small API between the web app and the SFTP folder. The browser never sees the SFTP credentials.
 * Listens on 127.0.0.1 only: it is for this computer, not the network.
 */

const PORT = Number(process.env.API_PORT ?? 8788)

let cfg
try {
  cfg = loadSftpConfig()
} catch (err) {
  console.error((err as ConfigError).message)
  process.exit(1)
}
const fs = new SftpFs(cfg)
const store = new SheetStore(fs, cfg.basePath)
const clients = new ClientStore(fs, cfg.basePath)
const storageLabel = `${cfg.host}:${cfg.basePath}`

const app = Fastify({ bodyLimit: 80 * 1024 * 1024, logger: { level: 'info' } })
app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_req, body, done) => done(null, body))

function fail(reply: FastifyReply, err: unknown) {
  const status = err instanceof StorageError ? ({ NOT_FOUND: 404, CONFLICT: 409, UNREACHABLE: 503, AUTH_FAILED: 503, HOST_KEY_MISMATCH: 503, IO: 502 } as const)[err.code] : 500
  app.log.error({ err: (err as Error)?.cause ?? err }, (err as Error)?.message)
  return reply.code(status).send({ message: err instanceof StorageError ? err.message : 'Unexpected server error; see the server log.' })
}

app.get('/api/health', async () => ({ storage: storageLabel, healthy: fs.healthy }))

app.get('/api/sheets', async (_req, reply) => {
  try { return await store.list() } catch (e) { return fail(reply, e) }
})

app.get<{ Params: { id: string } }>('/api/sheets/:id', async (req, reply) => {
  if (!ID.test(req.params.id)) return reply.code(400).send({ message: 'Bad sheet id.' })
  try {
    const s = await store.get(req.params.id)
    return s ?? reply.code(404).send({ message: 'This QA sheet was not found on the server.' })
  } catch (e) { return fail(reply, e) }
})

app.put<{ Params: { id: string }; Body: Sheet }>('/api/sheets/:id', async (req, reply) => {
  const s = req.body
  if (!ID.test(req.params.id) || !s || s.id !== req.params.id || !Array.isArray(s.evidence) || typeof s.updatedAt !== 'string') {
    return reply.code(400).send({ message: 'The sheet sent to the server is not valid.' })
  }
  try { return await store.put(s) } catch (e) { return fail(reply, e) }
})

app.delete<{ Params: { id: string } }>('/api/sheets/:id', async (req, reply) => {
  if (!ID.test(req.params.id)) return reply.code(400).send({ message: 'Bad sheet id.' })
  try { await store.remove(req.params.id); return reply.code(204).send() } catch (e) { return fail(reply, e) }
})

app.put<{ Params: { name: string }; Body: Buffer }>('/api/exports/:name', async (req, reply) => {
  if (!EXPORT_NAME.test(req.params.name) || !Buffer.isBuffer(req.body)) return reply.code(400).send({ message: 'Bad export file.' })
  try { return { path: await store.saveExport(req.params.name, req.body) } } catch (e) { return fail(reply, e) }
})

app.get('/api/clients', async (_req, reply) => {
  try { return await clients.get() } catch (e) { return fail(reply, e) }
})

app.put<{ Body: { version: number; me: string; clients: unknown[] } }>('/api/clients', async (req, reply) => {
  const b = req.body
  if (!b || !Array.isArray(b.clients) || typeof b.version !== 'number') return reply.code(400).send({ message: 'The client list sent to the server is not valid.' })
  try { return await clients.save(b, b.version) } catch (e) { return fail(reply, e) }
})

app.log.info(`Storage: ${describeSftpConfig(cfg)}`)
await app.listen({ host: '127.0.0.1', port: PORT })

const shutdown = async () => { await app.close(); await fs.close().catch(() => undefined); process.exit(0) }
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
