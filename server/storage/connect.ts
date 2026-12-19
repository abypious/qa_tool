// Copied from OIP Mapping Studio (~/Documents/Mapping/server/src/storage). Keep the two in step.
import { createHash } from 'node:crypto'
import SftpClient from 'ssh2-sftp-client'
import type { SftpConfig } from '../config.ts'

/** Plain-language storage errors; the original error is kept as `cause` for the server log. */
export class StorageError extends Error {
  override name = 'StorageError'
  readonly code: 'HOST_KEY_MISMATCH' | 'UNREACHABLE' | 'AUTH_FAILED' | 'NOT_FOUND' | 'CONFLICT' | 'IO'
  constructor(code: StorageError['code'], message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.code = code
  }
}

export const fingerprintOf = (key: Buffer) => `SHA256:${createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}`

/**
 * Opens an SFTP session. Refuses to connect if the server's host key does not match the pinned
 * fingerprint (protects against a man-in-the-middle presenting a different server).
 */
export async function connectSftp(cfg: SftpConfig, opts: { timeoutMs?: number } = {}): Promise<SftpClient> {
  const client = new SftpClient('qa-tool')
  let seenFingerprint: string | undefined
  try {
    await client.connect({
      host: cfg.host,
      port: cfg.port,
      username: cfg.username,
      password: cfg.password,
      readyTimeout: opts.timeoutMs ?? 20_000,
      retries: 0,
      // The server drops idle sessions without telling us; keep-alives notice a dead link (and keep a live one open).
      keepaliveInterval: 15_000,
      keepaliveCountMax: 3,
      hostVerifier: (key: Buffer) => {
        seenFingerprint = fingerprintOf(key)
        return seenFingerprint === cfg.hostFingerprint
      },
    })
    // Each operation in flight adds a few listeners; the sheet list keeps up to 16 reads going at once.
    ;(client as unknown as { client?: { setMaxListeners(n: number): void } }).client?.setMaxListeners(64)
    return client
  } catch (err) {
    await client.end().catch(() => undefined) // connection never opened; nothing to report
    if (seenFingerprint && seenFingerprint !== cfg.hostFingerprint) {
      throw new StorageError('HOST_KEY_MISMATCH',
        `The storage server presented a different identity (${seenFingerprint}) than expected. Connection refused for safety; ask an Admin to confirm the server's fingerprint.`, { cause: err })
    }
    const msg = String((err as Error)?.message ?? err)
    if (/authentication|auth fail|All configured authentication methods failed/i.test(msg)) {
      throw new StorageError('AUTH_FAILED', 'The storage server rejected the username or password in .env.', { cause: err })
    }
    throw new StorageError('UNREACHABLE', `Could not reach the storage server ${cfg.host}:${cfg.port}. Saving is paused until it is back.`, { cause: err })
  }
}
