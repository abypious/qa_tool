import { readIfExists, type RemoteFs } from './storage/remoteFs.ts'
import { StorageError } from './storage/connect.ts'
import { normEmail } from './auth.ts'

/**
 * Requests for access from people who signed in with Google but are not on the users list
 * (<base>/access-requests.json). Admins approve one by adding the person on the Users page, or decline it.
 * The email always comes from the verified Google sign-in, never from what was typed.
 */

export interface AccessRequest { email: string; name: string; reason: string; at: string }

/** Most open requests kept at once, so the file cannot be filled up. */
const MAX_OPEN = 200

export class AccessRequestStore {
  readonly #fs: RemoteFs
  readonly #path: string
  #lock: Promise<unknown> = Promise.resolve()

  constructor(fs: RemoteFs, basePath: string) {
    this.#fs = fs
    this.#path = `${basePath}/access-requests.json`
  }

  /** Read every time: small, and several serverless copies may change it. */
  async list(): Promise<AccessRequest[]> {
    const buf = await readIfExists(this.#fs, this.#path)
    if (!buf) return []
    const raw = JSON.parse(buf.toString('utf8')) as { requests?: AccessRequest[] }
    return (raw.requests ?? []).filter((r) => r && typeof r.email === 'string').sort((a, b) => b.at.localeCompare(a.at))
  }

  async find(email: string): Promise<AccessRequest | undefined> {
    const e = normEmail(email)
    return (await this.list()).find((r) => r.email === e)
  }

  /** One request per person: asking again replaces their earlier one. */
  put(input: { email: string; name: string; reason: string }): Promise<AccessRequest> {
    return this.#locked(async () => {
      const name = String(input.name ?? '').trim().slice(0, 80)
      const reason = String(input.reason ?? '').trim().slice(0, 600)
      if (!name) throw new StorageError('IO', 'Give your name.')
      if (reason.length < 5) throw new StorageError('IO', 'Say briefly why you need access.')
      const email = normEmail(input.email)
      const rest = (await this.list()).filter((r) => r.email !== email)
      if (rest.length >= MAX_OPEN) throw new StorageError('CONFLICT', 'Too many open access requests. Ask an admin directly.')
      const saved: AccessRequest = { email, name, reason, at: new Date().toISOString() }
      await this.#write([saved, ...rest])
      return saved
    })
  }

  /** Removes a person's request (declined, or approved by adding them). */
  remove(email: string): Promise<AccessRequest | undefined> {
    return this.#locked(async () => {
      const e = normEmail(email)
      const all = await this.list()
      const gone = all.find((r) => r.email === e)
      if (gone) await this.#write(all.filter((r) => r.email !== e))
      return gone
    })
  }

  #write(requests: AccessRequest[]) {
    return this.#fs.writeReplace(this.#path, JSON.stringify({ requests }, null, 1))
  }

  #locked<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.#lock.catch(() => undefined).then(fn)
    this.#lock = p
    return p
  }
}
