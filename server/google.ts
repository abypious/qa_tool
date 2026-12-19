import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto'
import { readIfExists, type RemoteFs } from './storage/remoteFs.ts'
import { GOOGLE_CLIENT_ID, normEmail } from './auth.ts'

/**
 * Google sign-in with a redirect (no popups), plus Drive access kept on the server: at sign-in Google
 * gives a long-lived "refresh token" (first time: after asking for Drive access); the server keeps it
 * encrypted and hands the browser a fresh one-hour Drive token whenever it needs one.
 *
 * Needs GOOGLE_CLIENT_SECRET (server only). Without it the app uses the popup sign-in instead.
 */

export const SCOPES = 'openid email profile https://www.googleapis.com/auth/drive.file'
export const clientSecret = () => (process.env.GOOGLE_CLIENT_SECRET ?? '').trim()

/** Addresses the app runs at; Google sends people back only to these. */
export function allowedOrigins(): string[] {
  const extra = (process.env.APP_ORIGINS ?? '').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean)
  return ['http://localhost:5173', 'https://qatool-nine.vercel.app', ...extra]
}

export function authUrl(o: { redirectUri: string; state: string; hint?: string; prompt?: string }): string {
  const q = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    redirect_uri: o.redirectUri,
    response_type: 'code',
    scope: SCOPES,
    access_type: 'offline',
    include_granted_scopes: 'true',
    state: o.state,
  })
  if (o.hint) q.set('login_hint', o.hint)
  if (o.prompt) q.set('prompt', o.prompt)
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`
}

interface TokenAnswer { access_token: string; expires_in: number; refresh_token?: string; id_token?: string; scope?: string; error?: string; error_description?: string }

async function tokenCall(params: Record<string, string>): Promise<TokenAnswer> {
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: GOOGLE_CLIENT_ID, client_secret: clientSecret(), ...params }),
  })
  const j = (await r.json().catch(() => ({}))) as TokenAnswer
  if (!r.ok) {
    const e = new Error(j.error_description || j.error || `Google refused (${r.status}).`) as Error & { code?: string }
    e.code = j.error
    throw e
  }
  return j
}

export const exchangeCode = (code: string, redirectUri: string) => tokenCall({ code, redirect_uri: redirectUri, grant_type: 'authorization_code' })
export const refreshAccess = (refreshToken: string) => tokenCall({ refresh_token: refreshToken, grant_type: 'refresh_token' })

/** Drive permissions (refresh tokens), one encrypted file per person: <base>/tokens/<person>.json */
export class TokenStore {
  readonly #fs: RemoteFs
  readonly #dir: string
  readonly #key: Buffer

  constructor(fs: RemoteFs, basePath: string, sessionKey: Buffer) {
    this.#fs = fs
    this.#dir = `${basePath}/tokens`
    this.#key = createHmac('sha256', sessionKey).update('qa-tool drive tokens v1').digest()
  }

  #path = (email: string) => `${this.#dir}/${normEmail(email).replace('@', '_at_').replace(/[^\w.-]/g, '_')}.json`

  async get(email: string): Promise<string | null> {
    const p = this.#path(email)
    const buf = await readIfExists(this.#fs, p)
    if (!buf) return null
    try {
      const { iv, tag, data } = JSON.parse(buf.toString('utf8')) as { iv: string; tag: string; data: string }
      const d = createDecipheriv('aes-256-gcm', this.#key, Buffer.from(iv, 'base64'))
      d.setAuthTag(Buffer.from(tag, 'base64'))
      return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8')
    } catch {
      return null // other key (e.g. the SFTP password changed): the person connects Drive again at sign-in
    }
  }

  async put(email: string, token: string): Promise<void> {
    const iv = randomBytes(12)
    const c = createCipheriv('aes-256-gcm', this.#key, iv)
    const data = Buffer.concat([c.update(token, 'utf8'), c.final()])
    if (!(await this.#fs.exists(this.#dir))) await this.#fs.mkdirp(this.#dir)
    await this.#fs.writeReplace(this.#path(email), JSON.stringify({ iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') }))
  }

  async remove(email: string): Promise<void> {
    await this.#fs.remove(this.#path(email)).catch(() => undefined)
  }
}
