import { describeSftpConfig, loadSftpConfig } from './config.ts'
import { SftpFs } from './storage/remoteFs.ts'

/** npm run sftp:check — connects, makes sure the base folder exists, lists it. */
const cfg = loadSftpConfig()
console.log('Connecting to', describeSftpConfig(cfg))
const fs = new SftpFs(cfg, { retries: 1 })
try {
  const e = await fs.exists(cfg.basePath)
  console.log('Base path:', e || 'missing')
  if (!e) { await fs.mkdirp(cfg.basePath); console.log('Created base path') }
  const items = await fs.list(cfg.basePath)
  console.log('Contents:', items.map((i) => (i.isDir ? i.name + '/' : i.name)).join(', ') || '(empty)')
  console.log('OK')
} catch (err) {
  console.error('FAILED:', (err as Error).message)
  process.exitCode = 1
} finally {
  await fs.close()
}
