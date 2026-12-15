/**
 * Server configuration from environment variables (loaded from `.env` locally via `--env-file`).
 * Secrets are read here and nowhere else, and are never logged: `describeSftpConfig` is the only
 * thing that may be printed.
 */

export interface SftpConfig {
  host: string
  port: number
  username: string
  password: string
  basePath: string
  /** "SHA256:<base64>" as printed by `ssh-keygen -lf`. */
  hostFingerprint: string
}

export class ConfigError extends Error {
  override name = 'ConfigError'
}

export function loadSftpConfig(env: NodeJS.ProcessEnv = process.env): SftpConfig {
  const missing = ['SFTP_HOST', 'SFTP_USERNAME', 'SFTP_PASSWORD', 'SFTP_BASE_PATH', 'SFTP_HOST_FINGERPRINT'].filter(
    (k) => !env[k]?.trim(),
  )
  if (missing.length) {
    throw new ConfigError(`SFTP is not configured. Fill in ${missing.join(', ')} in the .env file (see .env.example).`)
  }
  const port = Number(env.SFTP_PORT ?? 22)
  if (!Number.isInteger(port) || port <= 0) throw new ConfigError('SFTP_PORT must be a port number.')
  const fp = env.SFTP_HOST_FINGERPRINT!.trim()
  if (!/^SHA256:[A-Za-z0-9+/]{43}$/.test(fp)) {
    throw new ConfigError('SFTP_HOST_FINGERPRINT must look like "SHA256:" followed by 43 characters (output of ssh-keygen -lf).')
  }
  return {
    host: env.SFTP_HOST!.trim(),
    port,
    username: env.SFTP_USERNAME!.trim(),
    password: env.SFTP_PASSWORD!,
    basePath: env.SFTP_BASE_PATH!.trim().replace(/\/+$/, ''),
    hostFingerprint: fp,
  }
}

/** Safe-to-print summary (no username or password). */
export function describeSftpConfig(c: SftpConfig): string {
  return `${c.host}:${c.port}  base path "${c.basePath}"  pinned host key ${c.hostFingerprint}`
}
