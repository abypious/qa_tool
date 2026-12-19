import { readIfExists, type RemoteFs } from './storage/remoteFs.ts'
import { StorageError } from './storage/connect.ts'

/**
 * The client list (same fields as the OIP Work Tracker client master), kept in <base>/clients.json.
 * It is company data, so it lives only on the SFTP folder and never in git.
 */

export interface ClientRow {
  name: string
  priority: string
  env: string
  oipPoc: string
  oipSpoc: string
  bizomPoc: string
  bizomSpoc: string
  status: string
  interfaces: string[]
}

export interface ClientList {
  /** Bumped on every save; a save based on an older version is refused (someone else saved first). */
  version: number
  /** "My clients" = clients whose OIP POC is this person. */
  me: string
  clients: ClientRow[]
}

const FIELDS = ['priority', 'env', 'oipPoc', 'oipSpoc', 'bizomPoc', 'bizomSpoc', 'status'] as const

export function cleanClient(raw: Record<string, unknown>): ClientRow | null {
  const name = String(raw.name ?? '').trim()
  if (!name) return null
  const row = { name, interfaces: [] as string[] } as ClientRow
  for (const k of FIELDS) row[k] = String(raw[k] ?? '').trim()
  const ifs = Array.isArray(raw.interfaces) ? raw.interfaces : []
  row.interfaces = [...new Set(ifs.map((x) => String(x).trim()).filter(Boolean))]
  return row
}

export class ClientStore {
  readonly #fs: RemoteFs
  readonly #path: string
  readonly #fresh: boolean
  #cache: ClientList | null = null
  #lock: Promise<unknown> = Promise.resolve()

  /** fresh: read the file on every request (serverless, where several copies of the API run). */
  constructor(fs: RemoteFs, basePath: string, opts: { fresh?: boolean } = {}) {
    this.#fs = fs
    this.#path = `${basePath}/clients.json`
    this.#fresh = !!opts.fresh
  }

  async get(): Promise<ClientList> {
    if (this.#cache && !this.#fresh) return this.#cache
    const buf = await readIfExists(this.#fs, this.#path)
    if (!buf) return { version: 0, me: '', clients: [] }
    const parsed = JSON.parse(buf.toString('utf8')) as Partial<ClientList>
    this.#cache = {
      version: Number(parsed.version) || 0,
      me: String(parsed.me ?? ''),
      clients: (parsed.clients ?? []).map((c) => cleanClient(c as unknown as Record<string, unknown>)).filter((c): c is ClientRow => !!c),
    }
    return this.#cache
  }

  /** Replaces the list if `baseVersion` is still the current one. */
  save(next: { me: string; clients: unknown[] }, baseVersion: number): Promise<ClientList> {
    const run = async () => {
      const cur = await this.get()
      if (cur.version !== baseVersion) throw new StorageError('CONFLICT', 'The client list was changed somewhere else. Reload the page and try again.')
      const seen = new Set<string>()
      const clients: ClientRow[] = []
      for (const raw of next.clients) {
        const c = cleanClient(raw as Record<string, unknown>)
        if (!c) continue
        const key = c.name.toLowerCase()
        if (seen.has(key)) throw new StorageError('IO', `“${c.name}” is in the list twice.`)
        seen.add(key)
        clients.push(c)
      }
      const saved: ClientList = { version: cur.version + 1, me: String(next.me ?? '').trim(), clients }
      await this.#fs.writeReplace(this.#path, JSON.stringify(saved, null, 1))
      this.#cache = saved
      return saved
    }
    const p = this.#lock.catch(() => undefined).then(run)
    this.#lock = p
    return p
  }
}
