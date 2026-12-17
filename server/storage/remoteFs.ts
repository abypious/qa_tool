// Copied from OIP Mapping Studio (~/Documents/Mapping/server/src/storage). Keep the two in step.
import { Readable } from 'node:stream'
import type SftpClient from 'ssh2-sftp-client'
import type { SftpConfig } from '../config.ts'
import { connectSftp, StorageError } from './connect.ts'

/**
 * The storage operations the app needs, over one reused SFTP connection.
 *
 * Behaviour verified on the real server (AWS Transfer Family, probe 2026-12-02):
 *   - renaming onto an existing file is refused;
 *   - a create-only upload ('wx') onto an existing file is refused;
 *   - read-after-write returns the new content;
 *   - names are case-sensitive.
 * Single uploads land whole (S3 objects), so no ".tmp then rename" dance is needed.
 *
 * Transient failures are retried with backoff. If the server stays unreachable, a StorageError
 * ('UNREACHABLE') is thrown and `healthy` turns false — callers block saves; nothing is ever
 * written locally instead.
 */

export interface DirEntry {
  name: string
  isDir: boolean
  size: number
}

export interface RemoteFs {
  readonly healthy: boolean
  list(dir: string): Promise<DirEntry[]>
  exists(path: string): Promise<'file' | 'dir' | false>
  mkdirp(dir: string): Promise<void>
  read(path: string): Promise<Buffer>
  /** Fails with StorageError('CONFLICT') if the file already exists. */
  writeNew(path: string, data: Buffer | string): Promise<void>
  /** Creates or replaces. */
  writeReplace(path: string, data: Buffer | string): Promise<void>
  /** Deletes one file. (Added for QA Tool.) */
  remove(path: string): Promise<void>
  /** Deletes a folder and everything in it; no error if it is already gone. (Added for QA Tool.) */
  rmdirAll(dir: string): Promise<void>
  close(): Promise<void>
}

const TRANSIENT = /ECONNRESET|ETIMEDOUT|EPIPE|ECONNREFUSED|EHOSTUNREACH|ENOTCONN|Timed out|No SFTP connection|not connected|connection lost|socket|closed/i
const NOT_FOUND = /No such file|ENOENT|does not exist|not found/i

export interface SftpFsOptions {
  retries?: number
  backoffMs?: number[]
  timeoutMs?: number
  /** Longest one operation (list, read, write…) may take before the connection is treated as dead and retried. */
  opTimeoutMs?: number
  log?: (msg: string, err?: unknown) => void
}

export class SftpFs implements RemoteFs {
  #client: SftpClient | null = null
  #connecting: Promise<SftpClient> | null = null
  #healthy = true
  readonly #cfg: SftpConfig
  readonly #opts: Required<SftpFsOptions>

  constructor(cfg: SftpConfig, opts: SftpFsOptions = {}) {
    this.#cfg = cfg
    this.#opts = {
      retries: opts.retries ?? 3,
      backoffMs: opts.backoffMs ?? [200, 800, 2000],
      timeoutMs: opts.timeoutMs ?? 15_000,
      opTimeoutMs: opts.opTimeoutMs ?? 30_000,
      log: opts.log ?? ((m, e) => console.warn(`[storage] ${m}`, e ?? '')),
    }
  }

  get healthy() {
    return this.#healthy
  }

  async #conn(): Promise<SftpClient> {
    if (this.#client) return this.#client
    this.#connecting ??= connectSftp(this.#cfg, { timeoutMs: this.#opts.timeoutMs }).then((c) => {
      this.#client = c
      c.on('close', () => { this.#client = null })
      c.on('error', (e: Error) => { this.#opts.log('connection error', e); this.#client = null })
      return c
    }).finally(() => { this.#connecting = null })
    return this.#connecting
  }

  /** Runs an operation with reconnect + retry on transient errors. */
  async #run<T>(what: string, op: (c: SftpClient) => Promise<T>): Promise<T> {
    let lastErr: unknown
    for (let attempt = 0; attempt <= this.#opts.retries; attempt++) {
      try {
        // A dropped connection can leave an operation waiting forever: give up after opTimeoutMs, reconnect, retry.
        const result = await withTimeout(op(await this.#conn()), this.#opts.opTimeoutMs, what)
        this.#healthy = true
        return result
      } catch (err) {
        lastErr = err
        if (err instanceof StorageError && err.code !== 'UNREACHABLE') throw err // auth / host key: don't retry
        const msg = String((err as Error)?.message ?? err)
        if (!(err instanceof StorageError) && !TRANSIENT.test(msg)) throw toStorageError(what, err)
        this.#opts.log(`${what} failed (attempt ${attempt + 1}), retrying`, err)
        await this.#client?.end().catch((e: unknown) => this.#opts.log('closing broken connection failed', e))
        this.#client = null
        if (attempt < this.#opts.retries) await sleep(this.#opts.backoffMs[Math.min(attempt, this.#opts.backoffMs.length - 1)])
      }
    }
    this.#healthy = false
    throw new StorageError('UNREACHABLE', 'The storage server is not reachable right now. Saving is paused until it is back; nothing was saved.', { cause: lastErr })
  }

  list(dir: string) {
    return this.#run(`list ${dir}`, async (c) =>
      (await c.list(dir)).map((e) => ({ name: e.name, isDir: e.type === 'd', size: e.size })))
  }

  exists(path: string) {
    return this.#run(`exists ${path}`, async (c) => {
      const t = await c.exists(path)
      return t === 'd' ? ('dir' as const) : t ? ('file' as const) : false
    })
  }

  /**
   * Creates a folder and its parents. Saves that need the same folder at once (a new sheet's screenshots
   * upload together) share one request; if another copy of the API is creating it at the same moment, the
   * server answers "permission denied" until it is done, so that is retried briefly.
   */
  mkdirp(dir: string): Promise<void> {
    let p = this.#mkdirs.get(dir)
    if (!p) {
      p = this.#mkdirOnce(dir).finally(() => this.#mkdirs.delete(dir))
      this.#mkdirs.set(dir, p)
    }
    return p
  }

  #mkdirs = new Map<string, Promise<void>>()

  async #mkdirOnce(dir: string) {
    for (let attempt = 0; ; attempt++) {
      try {
        await this.#run(`mkdir ${dir}`, (c) => c.mkdir(dir, true))
        return
      } catch (err) {
        if ((await this.exists(dir).catch(() => false)) === 'dir') return
        if (attempt >= 4 || !(err instanceof StorageError) || err.code !== 'IO') throw err
        await sleep(150 * (attempt + 1))
      }
    }
  }

  read(path: string) {
    return this.#run(`read ${path}`, async (c) => (await c.get(path)) as Buffer)
  }

  async writeNew(path: string, data: Buffer | string) {
    if (await this.exists(path)) throw new StorageError('CONFLICT', `"${path}" already exists and will not be overwritten.`)
    await this.#run(`create ${path}`, (c) =>
      c.put(Readable.from([Buffer.from(data)]), path, { writeStreamOptions: { flags: 'wx' } } as unknown as Parameters<SftpClient['put']>[2]) // 'wx' is valid in ssh2, missing from the typings
        .catch(async (err: unknown) => {
          // The server refuses 'wx' onto an existing file: someone created it between our check and our write.
          if (await c.exists(path)) throw new StorageError('CONFLICT', `"${path}" was created by someone else at the same moment.`, { cause: err })
          throw err
        }))
  }

  async writeReplace(path: string, data: Buffer | string) {
    await this.#run(`write ${path}`, (c) => c.put(Readable.from([Buffer.from(data)]), path))
  }

  async remove(path: string) {
    await this.#run(`delete ${path}`, (c) => c.delete(path))
  }

  async rmdirAll(dir: string) {
    if (!(await this.exists(dir))) return
    await this.#run(`delete folder ${dir}`, (c) => c.rmdir(dir, true))
  }

  async close() {
    await this.#client?.end()
    this.#client = null
  }
}

function toStorageError(what: string, err: unknown): StorageError {
  if (err instanceof StorageError) return err
  const msg = String((err as Error)?.message ?? err)
  if (NOT_FOUND.test(msg)) return new StorageError('NOT_FOUND', `Not found on the storage server (${what}).`, { cause: err })
  return new StorageError('IO', `The storage server could not complete "${what}".`, { cause: err })
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Rejects with a "Timed out" error (treated as transient: reconnect + retry) when `p` takes longer than `ms`. */
function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`Timed out after ${ms / 1000}s: ${what}`)), ms) })
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer))
}
