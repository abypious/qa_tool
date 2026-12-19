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

/** Quiet for this long: check the connection still answers before using it. */
const IDLE_CHECK_MS = 20_000
const PING_TIMEOUT_MS = 4_000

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
      this.#lastOk = Date.now()
      c.on('close', () => { this.#client = null })
      c.on('error', (e: Error) => { this.#opts.log('connection error', e); this.#client = null })
      return c
    }).finally(() => { this.#connecting = null })
    return this.#connecting
  }

  /** When the connection last answered. */
  #lastOk = 0
  #checking: Promise<void> | null = null

  /**
   * After a quiet spell the connection may be dead without anyone being told (Vercel freezes the function
   * between requests; networks drop idle links). An operation on it would hang until opTimeoutMs (30 s).
   * A one-round-trip check, given a few seconds, finds out first; a dead link is replaced at once.
   */
  async #checkIdle(): Promise<void> {
    const c = this.#client
    if (!c || Date.now() - this.#lastOk < IDLE_CHECK_MS) return
    this.#checking ??= withTimeout(c.realPath('.'), PING_TIMEOUT_MS, 'connection check')
      .then(() => { this.#lastOk = Date.now() })
      .catch(async () => {
        this.#opts.log('connection was idle and no longer answers; reconnecting')
        if (this.#client === c) this.#client = null
        await c.end().catch(() => undefined)
      })
      .finally(() => { this.#checking = null })
    return this.#checking
  }

  /** Runs an operation with reconnect + retry on transient errors. */
  async #run<T>(what: string, op: (c: SftpClient) => Promise<T>): Promise<T> {
    let lastErr: unknown
    await this.#checkIdle()
    for (let attempt = 0; attempt <= this.#opts.retries; attempt++) {
      try {
        // A dropped connection can leave an operation waiting forever: give up after opTimeoutMs, reconnect, retry.
        const result = await withTimeout(op(await this.#conn()), this.#opts.opTimeoutMs, what)
        this.#lastOk = Date.now()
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
    return this.#run(`read ${path}`, (c) => readPipelined(c, path).catch((err: unknown) => {
      if (err instanceof PipelineUnavailable) return c.get(path) as Promise<Buffer>
      throw err
    }))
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

/**
 * A file's content, or null if it is not there: one read instead of "exists?" then "read" (a round trip
 * less). Only when the read fails is existence checked, so a real read error is still reported.
 */
export async function readIfExists(fs: RemoteFs, path: string): Promise<Buffer | null> {
  try {
    return await fs.read(path)
  } catch (err) {
    if (err instanceof StorageError && err.code === 'NOT_FOUND') return null
    if (!(await fs.exists(path))) return null
    throw err
  }
}

// ───────── Faster reads (added for QA Tool) ─────────

class PipelineUnavailable extends Error {}
type RawSftp = {
  _maxReadLen?: number
  open(path: string, flags: string, cb: (err: Error | undefined, handle: Buffer) => void): void
  fstat(handle: Buffer, cb: (err: Error | undefined, st: { size?: number }) => void): void
  read(handle: Buffer, buf: Buffer, off: number, len: number, pos: number, cb: (err: Error | undefined, bytes: number) => void): void
  close(handle: Buffer, cb: (err?: Error) => void): void
}
const call = <T>(fn: (cb: (err: Error | undefined, v: T) => void) => void) =>
  new Promise<T>((resolve, reject) => fn((err, v) => (err ? reject(err) : resolve(v))))

/** Pieces asked for at once per file: enough to fill the line, few enough not to swamp the server. */
const READ_AHEAD = 32

/**
 * Reads a whole file asking for all its pieces at once. ssh2-sftp-client's get() streams it one piece
 * (≈32 KB) after another, a round trip each: a 1.4 MB screenshot took ~6 s from India to Mumbai,
 * a small JSON file 4-5 round trips. Here: open, then size + first piece together, then the rest in
 * parallel; the close is not waited for. Small files: 2 round trips; large ones: about 3.
 */
async function readPipelined(c: SftpClient, path: string): Promise<Buffer> {
  const sftp = (c as unknown as { sftp?: RawSftp }).sftp
  if (!sftp || typeof sftp.read !== 'function' || typeof sftp.open !== 'function') throw new PipelineUnavailable()
  const piece = Math.max(4096, Math.min(sftp._maxReadLen ?? 32_768, 255 * 1024))
  const handle = await call<Buffer>((cb) => sftp.open(path, 'r', cb))
  const readAt = (pos: number, len: number) => new Promise<Buffer>((resolve, reject) => {
    const buf = Buffer.allocUnsafe(len)
    sftp.read(handle, buf, 0, len, pos, (err, n) => {
      // End of file comes back as an error with code 1 (EOF): nothing more there.
      if (err && (err as { code?: unknown }).code !== 1) reject(err)
      else resolve(buf.subarray(0, err ? 0 : n))
    })
  })
  try {
    const [st, first] = await Promise.all([call<{ size?: number }>((cb) => sftp.fstat(handle, cb)), readAt(0, piece)])
    const size = typeof st.size === 'number' ? st.size : -1
    if (size >= 0 && first.length >= size) return first.subarray(0, size)
    if (size < 0) {
      // Size unknown: keep reading one piece at a time until the end (as get() does).
      const parts = [first]
      for (let pos = first.length, got = first; got.length; pos += got.length) parts.push(got = await readAt(pos, piece))
      return Buffer.concat(parts)
    }
    const offsets: number[] = []
    for (let pos = first.length; pos < size; pos += piece) offsets.push(pos)
    const parts: Buffer[] = new Array(offsets.length)
    let next = 0
    await Promise.all(Array.from({ length: Math.min(READ_AHEAD, offsets.length) }, async () => {
      while (next < offsets.length) {
        const i = next++
        const pos = offsets[i]!
        let got = await readAt(pos, Math.min(piece, size - pos))
        // A short answer (the server may send less than asked): fetch the rest of that piece.
        while (got.length < Math.min(piece, size - pos)) {
          const more = await readAt(pos + got.length, Math.min(piece, size - pos) - got.length)
          if (!more.length) break
          got = Buffer.concat([got, more])
        }
        parts[i] = got
      }
    }))
    const out = Buffer.concat([first, ...parts])
    return out.length > size ? out.subarray(0, size) : out
  } finally {
    sftp.close(handle, () => undefined) // not waited for: the data is already here
  }
}

function toStorageError(what: string, err: unknown): StorageError {
  if (err instanceof StorageError) return err
  const msg = String((err as Error)?.message ?? err)
  // SFTP status 2 is "no such file" (the server's message does not always say so).
  const code = (err as { code?: unknown })?.code
  if (NOT_FOUND.test(msg) || code === 2 || code === 'ENOENT') return new StorageError('NOT_FOUND', `Not found on the storage server (${what}).`, { cause: err })
  return new StorageError('IO', `The storage server could not complete "${what}".`, { cause: err })
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Rejects with a "Timed out" error (treated as transient: reconnect + retry) when `p` takes longer than `ms`. */
function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`Timed out after ${ms / 1000}s: ${what}`)), ms) })
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer))
}
