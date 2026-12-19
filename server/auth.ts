import { createHmac, createPublicKey, timingSafeEqual, verify, type JsonWebKey } from 'node:crypto'
import { TEAM_CLIENT_ID } from '../src/lib/googleClient.ts'

/**
 * Sign-in: the browser gets an ID token from "Sign in with Google"; the server checks it here
 * (Google's signature, this app's client id, not expired, verified email) and then keeps the person
 * signed in with a session cookie signed by the server.
 */

export const GOOGLE_CLIENT_ID = (process.env.GOOGLE_CLIENT_ID || process.env.VITE_GOOGLE_CLIENT_ID || TEAM_CLIENT_ID).trim()
const CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs'
const ISSUERS = ['accounts.google.com', 'https://accounts.google.com']

export interface GoogleIdentity { email: string; name: string; picture: string }

const b64url = (s: string) => Buffer.from(s, 'base64url')

type Jwks = { keys: (JsonWebKey & { kid: string })[] }
let certs: { keys: Jwks['keys']; until: number } | null = null
async function googleKeys(fetchJwks: () => Promise<Jwks>): Promise<Jwks['keys']> {
  if (certs && certs.until > Date.now()) return certs.keys
  const j = await fetchJwks()
  certs = { keys: j.keys, until: Date.now() + 60 * 60 * 1000 }
  return j.keys
}
const defaultFetch = async (): Promise<Jwks> => {
  const r = await fetch(CERTS_URL)
  if (!r.ok) throw new Error(`Google sign-in keys could not be loaded (${r.status}).`)
  return (await r.json()) as Jwks
}

/** Checks a Google ID token. Throws with a plain-language reason when it is not valid. */
export async function verifyGoogleIdToken(
  token: string,
  opts: { clientId?: string; now?: number; fetchJwks?: () => Promise<Jwks> } = {},
): Promise<GoogleIdentity> {
  const parts = token.split('.')
  if (parts.length !== 3) throw new Error('That is not a Google sign-in.')
  const [h, p, sig] = parts as [string, string, string]
  let header: { alg?: string; kid?: string }
  let claims: Record<string, unknown>
  try {
    header = JSON.parse(b64url(h).toString('utf8'))
    claims = JSON.parse(b64url(p).toString('utf8'))
  } catch {
    throw new Error('That is not a Google sign-in.')
  }
  if (header.alg !== 'RS256' || !header.kid) throw new Error('Unexpected Google sign-in format.')
  let keys = await googleKeys(opts.fetchJwks ?? defaultFetch)
  let jwk = keys.find((k) => k.kid === header.kid)
  if (!jwk) { certs = null; keys = await googleKeys(opts.fetchJwks ?? defaultFetch); jwk = keys.find((k) => k.kid === header.kid) } // Google rotated its keys
  if (!jwk) throw new Error('Google sign-in could not be checked (unknown key).')
  const ok = verify('RSA-SHA256', Buffer.from(`${h}.${p}`), createPublicKey({ key: jwk, format: 'jwk' }), b64url(sig))
  if (!ok) throw new Error('Google sign-in could not be checked (bad signature).')

  const now = (opts.now ?? Date.now()) / 1000
  if (!ISSUERS.includes(String(claims.iss))) throw new Error('That sign-in is not from Google.')
  if (claims.aud !== (opts.clientId ?? GOOGLE_CLIENT_ID)) throw new Error('That Google sign-in was made for another app.')
  if (typeof claims.exp !== 'number' || claims.exp < now - 60) throw new Error('The Google sign-in has expired. Try again.')
  if (claims.email_verified !== true || typeof claims.email !== 'string') throw new Error('Your Google account email is not verified.')
  return { email: normEmail(claims.email), name: String(claims.name ?? ''), picture: String(claims.picture ?? '') }
}

export const normEmail = (e: string) => e.trim().toLowerCase()

// ───────── Session cookie ─────────

export const SESSION_COOKIE = 'qa_session'
export const SESSION_DAYS = 7

/**
 * The key that signs session cookies. SESSION_SECRET if set; otherwise derived from the SFTP password,
 * which every copy of the server already has (changing that password signs everyone out).
 */
export function sessionKey(): Buffer {
  const own = process.env.SESSION_SECRET?.trim()
  const base = own || process.env.SFTP_PASSWORD || ''
  if (!base) throw new Error('No SESSION_SECRET or SFTP_PASSWORD: sign-in cannot be secured.')
  return createHmac('sha256', base).update('qa-tool session v1').digest()
}

export function signSession(email: string, key: Buffer, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ e: normEmail(email), x: now + SESSION_DAYS * 86400_000 })).toString('base64url')
  return `${body}.${createHmac('sha256', key).update(body).digest('base64url')}`
}

/** The email in a valid, unexpired session cookie, else null. */
export function readSession(value: string | undefined, key: Buffer, now = Date.now()): string | null {
  if (!value) return null
  const [body, mac] = value.split('.')
  if (!body || !mac) return null
  const want = createHmac('sha256', key).update(body).digest()
  const got = Buffer.from(mac, 'base64url')
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null
  try {
    const s = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as { e?: string; x?: number }
    return typeof s.e === 'string' && typeof s.x === 'number' && s.x > now ? s.e : null
  } catch {
    return null
  }
}

// ───────── Access-request pass ─────────
// Someone who signed in with Google but is not on the users list gets this short-lived pass instead of a
// session. It is signed with a different key than sessions, so it can never be used as one: it only lets
// them send (or update) their own request for access, under the email Google confirmed.

export const REQUEST_COOKIE = 'qa_request'
export const REQUEST_MINUTES = 30
const requestKey = (key: Buffer) => createHmac('sha256', key).update('qa-tool access request v1').digest()

export function signRequest(who: { email: string; name: string }, key: Buffer, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ e: normEmail(who.email), n: who.name.slice(0, 80), x: now + REQUEST_MINUTES * 60_000 })).toString('base64url')
  return `${body}.${createHmac('sha256', requestKey(key)).update(body).digest('base64url')}`
}

export function readRequest(value: string | undefined, key: Buffer, now = Date.now()): { email: string; name: string } | null {
  if (!value) return null
  const [body, mac] = value.split('.')
  if (!body || !mac) return null
  const want = createHmac('sha256', requestKey(key)).update(body).digest()
  const got = Buffer.from(mac, 'base64url')
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null
  try {
    const s = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as { e?: string; n?: string; x?: number }
    return typeof s.e === 'string' && typeof s.x === 'number' && s.x > now ? { email: s.e, name: String(s.n ?? '') } : null
  } catch {
    return null
  }
}

export const requestCookie = (value: string, secure: boolean, maxAgeSeconds = REQUEST_MINUTES * 60) =>
  `${REQUEST_COOKIE}=${encodeURIComponent(value)}; Path=/api/access; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure ? '; Secure' : ''}`

export function cookieOf(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=')
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim())
  }
  return undefined
}

export function sessionCookie(value: string, secure: boolean, maxAgeSeconds = SESSION_DAYS * 86400): string {
  return `${SESSION_COOKIE}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure ? '; Secure' : ''}`
}
