import { pathToFileURL } from 'node:url'
import { loadSftpConfig } from './config.ts'
import { ClientStore, cleanClient, type ClientRow } from './clients.ts'
import { SftpFs } from './storage/remoteFs.ts'

/**
 * One-time import of the OIP Work Tracker client master into <base>/clients.json.
 *   npm run clients:import -- "/path/to/Work Tracker/public/js/client-master.js" [--me "Name"] [--replace]
 * Without --replace it refuses to overwrite a list that already has clients.
 */
const args = process.argv.slice(2)
const file = args.find((a) => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--me')
const me = args.includes('--me') ? args[args.indexOf('--me') + 1] ?? '' : ''
if (!file) { console.error('Give the path to client-master.js'); process.exit(1) }

const mod = (await import(pathToFileURL(file).href)) as { CLIENT_MASTER?: Record<string, unknown>[] }
if (!Array.isArray(mod.CLIENT_MASTER)) { console.error('That file has no CLIENT_MASTER list.'); process.exit(1) }
const rows = mod.CLIENT_MASTER.map(cleanClient).filter((c): c is ClientRow => !!c)
const unique = [...new Map(rows.map((c) => [c.name.toLowerCase(), c])).values()]

const cfg = loadSftpConfig()
const fs = new SftpFs(cfg)
try {
  const store = new ClientStore(fs, cfg.basePath)
  const cur = await store.get()
  if (cur.clients.length && !args.includes('--replace')) {
    console.error(`The server already has ${cur.clients.length} clients. Add --replace to overwrite them.`)
    process.exitCode = 1
  } else {
    const saved = await store.save({ me: me || cur.me, clients: unique }, cur.version)
    console.log(`Imported ${saved.clients.length} clients${rows.length !== unique.length ? ` (${rows.length - unique.length} duplicate names merged)` : ''}.`)
  }
} finally {
  await fs.close()
}
