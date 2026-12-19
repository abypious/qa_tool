import { readIfExists, type RemoteFs } from './storage/remoteFs.ts'
import { StorageError } from './storage/connect.ts'
import { normEmail } from './auth.ts'

/**
 * Who may sign in (<base>/users.json) and what each person did (<base>/activity/<person>/<yyyy-mm>.json).
 * Only the emails in the list can sign in; admins manage the list on the Users page.
 */

/** reviewer: someone from a client who may only read their client's sheets and comment on them. */
export type Role = 'admin' | 'member' | 'reviewer'
export interface User {
  email: string
  /** Shown as owner name on sheets and library steps. */
  name: string
  role: Role
  /** Reviewers only: the clients whose sheets they may see (names as in the client list). */
  clients?: string[]
  /** Reviewers only: every client in these environments of the client list (e.g. "New Prod"). */
  envs?: string[]
  addedBy: string
  addedAt: string
  lastLogin?: string
  /** Picture they chose on the Profile page (one of src/lib/avatars.ts); none: picked from their email. */
  avatar?: string
}
export interface UserList { version: number; users: User[] }

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/

/** Admins named in the server's ADMIN_EMAILS setting: always admins, whatever users.json says. */
export const fixedAdmin = (email: string) => (process.env.ADMIN_EMAILS ?? '').split(',').map(normEmail).includes(normEmail(email))

export class UsersStore {
  readonly #fs: RemoteFs
  readonly #path: string
  readonly #fresh: boolean
  #cache: { list: UserList; at: number } | null = null
  #lock: Promise<unknown> = Promise.resolve()

  /** fresh: the list is re-read after 30 s (serverless: other copies of the server may have changed it). */
  constructor(fs: RemoteFs, basePath: string, opts: { fresh?: boolean } = {}) {
    this.#fs = fs
    this.#path = `${basePath}/users.json`
    this.#fresh = !!opts.fresh
  }

  async get(force = false): Promise<UserList> {
    if (this.#cache && !force && (!this.#fresh || Date.now() - this.#cache.at < 30_000)) return this.#cache.list
    let list: UserList = { version: 0, users: [] }
    const buf = await readIfExists(this.#fs, this.#path)
    if (buf) {
      const raw = JSON.parse(buf.toString('utf8')) as Partial<UserList>
      list = { version: Number(raw.version) || 0, users: (raw.users ?? []).filter((u) => u && EMAIL.test(String(u.email))) }
    }
    // Admins named in ADMIN_EMAILS can always sign in, so nobody gets locked out.
    for (const e of (process.env.ADMIN_EMAILS ?? '').split(',').map(normEmail).filter((x) => EMAIL.test(x))) {
      const u = list.users.find((x) => x.email === e)
      if (u) u.role = 'admin'
      else list.users.push({ email: e, name: e.split('@')[0]!, role: 'admin', addedBy: 'ADMIN_EMAILS', addedAt: '' })
    }
    this.#cache = { list, at: Date.now() }
    return list
  }

  async find(email: string): Promise<User | undefined> {
    return (await this.get()).users.find((u) => u.email === normEmail(email))
  }

  #change(fn: (users: User[]) => User[]): Promise<UserList> {
    const run = async () => {
      const cur = await this.get(true)
      const users = fn(cur.users.map((u) => ({ ...u })))
      if (!users.some((u) => u.role === 'admin')) throw new StorageError('CONFLICT', 'There must always be at least one admin.')
      const saved: UserList = { version: cur.version + 1, users }
      await this.#fs.writeReplace(this.#path, JSON.stringify(saved, null, 1))
      this.#cache = { list: saved, at: Date.now() }
      return saved
    }
    const p = this.#lock.catch(() => undefined).then(run)
    this.#lock = p
    return p
  }

  /** Adds a person, or updates their name / role. */
  async upsert(input: { email: string; name: string; role: Role; clients?: string[]; envs?: string[] }, by: string): Promise<UserList> {
    const email = normEmail(input.email)
    const name = input.name.trim().slice(0, 80)
    if (!EMAIL.test(email)) throw new StorageError('IO', 'That is not a valid email address.')
    if (!name) throw new StorageError('IO', 'Give the person a name (it is used as the owner name).')
    const role: Role = input.role === 'admin' ? 'admin' : input.role === 'reviewer' ? 'reviewer' : 'member'
    const clients = role === 'reviewer' ? [...new Set((input.clients ?? []).map((c) => String(c).trim()).filter(Boolean))].slice(0, 50) : undefined
    const envs = role === 'reviewer' ? [...new Set((input.envs ?? []).map((e) => String(e).trim()).filter(Boolean))].slice(0, 20) : undefined
    if (role === 'reviewer' && !clients!.length && !envs!.length) throw new StorageError('IO', 'Choose the clients or environments whose sheets this reviewer may see.')
    return this.#change((users) => {
      if (users.some((u) => u.email !== email && u.name.toLowerCase() === name.toLowerCase())) throw new StorageError('IO', `Another person is already called “${name}”.`)
      const u = users.find((x) => x.email === email)
      if (u) { u.name = name; u.role = role; if (clients) u.clients = clients; else delete u.clients; if (envs) u.envs = envs; else delete u.envs; return users }
      return [...users, { email, name, role, ...(clients ? { clients } : {}), ...(envs ? { envs } : {}), addedBy: by, addedAt: new Date().toISOString() }]
    })
  }

  remove(email: string, by: string): Promise<UserList> {
    const e = normEmail(email)
    if (e === normEmail(by)) return Promise.reject(new StorageError('CONFLICT', 'You cannot remove yourself.'))
    return this.#change((users) => users.filter((u) => u.email !== e))
  }

  /** The person deletes their own entry (Profile page). The last admin cannot: someone must manage the list. */
  forget(email: string): Promise<UserList> {
    const e = normEmail(email)
    return this.#change((users) => users.filter((u) => u.email !== e)).catch((err: unknown) => {
      throw err instanceof StorageError && err.code === 'CONFLICT' ? new StorageError('CONFLICT', 'You are the only admin. Make someone else an admin first, then delete your details.') : err
    })
  }

  /** Your own picture (Profile page). */
  setAvatar(email: string, avatar: string): Promise<UserList> {
    const e = normEmail(email)
    return this.#change((users) => users.map((u) => (u.email === e ? { ...u, avatar } : u)))
  }

  /** Remembers the time of the last sign-in (best effort). */
  async touch(email: string): Promise<void> {
    await this.#change((users) => users.map((u) => (u.email === normEmail(email) ? { ...u, lastLogin: new Date().toISOString() } : u))).catch(() => undefined)
  }
}

// ───────── Activity ─────────

export interface Activity {
  at: string
  action: string
  /** What it was about, e.g. the sheet name. */
  target?: string
  sheetId?: string
  /** Edits of the same sheet within half an hour are counted in one entry. */
  count?: number
}

const KEEP = 3000
const MERGE_MS = 30 * 60 * 1000

const EDIT_EVERY_MS = 2 * 60 * 1000

export class ActivityLog {
  readonly #fs: RemoteFs
  readonly #root: string
  #locks = new Map<string, Promise<unknown>>()
  /** Folders known to exist, and when this copy last wrote an edit of each sheet (to skip rewriting the log on every autosave). */
  #dirs = new Set<string>()
  #lastEdit = new Map<string, number>()

  constructor(fs: RemoteFs, basePath: string) {
    this.#fs = fs
    this.#root = `${basePath}/activity`
  }

  #dir = (email: string) => `${this.#root}/${normEmail(email).replace('@', '_at_').replace(/[^\w.-]/g, '_')}`
  #file = (email: string, d: Date) => `${this.#dir(email)}/${d.toISOString().slice(0, 7)}.json`

  async #read(path: string): Promise<Activity[]> {
    // One read instead of exists + read; a missing file is simply an empty log.
    try { return JSON.parse((await this.#fs.read(path)).toString('utf8')) as Activity[] } catch { return [] }
  }

  add(email: string, a: Omit<Activity, 'at'>, now = new Date()): Promise<void> {
    const key = normEmail(email)
    // Autosave sends an edit every few seconds; the log needs it at most once every 2 minutes per sheet.
    if (a.action === 'edited sheet' && a.sheetId) {
      const k = `${key} ${a.sheetId}`
      const t = this.#lastEdit.get(k)
      if (t !== undefined && now.getTime() - t >= 0 && now.getTime() - t < EDIT_EVERY_MS) return Promise.resolve()
      this.#lastEdit.set(k, now.getTime())
    }
    const run = async () => {
      const path = this.#file(key, now)
      const list = await this.#read(path)
      const last = list[list.length - 1]
      if (last && a.action === 'edited sheet' && last.action === a.action && last.sheetId === a.sheetId && now.getTime() - Date.parse(last.at) < MERGE_MS) {
        last.at = now.toISOString()
        last.count = (last.count ?? 1) + 1
        if (a.target) last.target = a.target
      } else {
        list.push({ at: now.toISOString(), ...a })
      }
      const dir = this.#dir(key)
      if (!this.#dirs.has(dir)) {
        if (!(await this.#fs.exists(dir))) await this.#fs.mkdirp(dir)
        this.#dirs.add(dir)
      }
      await this.#fs.writeReplace(path, JSON.stringify(list.slice(-KEEP)))
    }
    const p = (this.#locks.get(key) ?? Promise.resolve()).catch(() => undefined).then(run)
    this.#locks.set(key, p)
    return p
  }

  /** Deletes everything logged for this person (all months). */
  async forget(email: string): Promise<void> {
    const key = normEmail(email)
    await (this.#locks.get(key) ?? Promise.resolve()).catch(() => undefined)
    const dir = this.#dir(key)
    await this.#fs.rmdirAll(dir)
    this.#dirs.delete(dir)
    for (const k of [...this.#lastEdit.keys()]) if (k.startsWith(`${key} `)) this.#lastEdit.delete(k)
  }

  /** Newest first, this month and the one before. */
  async recent(email: string, now = new Date()): Promise<Activity[]> {
    const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1))
    const [a, b] = await Promise.all([this.#read(this.#file(email, prev)), this.#read(this.#file(email, now))])
    return [...a, ...b].reverse()
  }
}
