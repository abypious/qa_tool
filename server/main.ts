import { buildApp } from './app.ts'

/** Local API server: listens on 127.0.0.1 only — it is for this computer, not the network. */
const PORT = Number(process.env.API_PORT ?? 8788)

const { app, close, configError } = buildApp()
if (configError) process.exit(1)
await app.listen({ host: '127.0.0.1', port: PORT })

const shutdown = async () => { await close(); process.exit(0) }
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
