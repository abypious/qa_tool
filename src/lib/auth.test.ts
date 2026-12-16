import { generateKeyPairSync, createSign } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { readSession, signSession, verifyGoogleIdToken, cookieOf } from '../../server/auth.ts'
import { ActivityLog, UsersStore } from '../../server/users.ts'
import type { RemoteFs } from '../../server/storage/remoteFs.ts'

// ───────── Google ID token ─────────

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const jwk = { ...(publicKey.export({ format: 'jwk' }) as object), kid: 'k1', alg: 'RS256', use: 'sig' }
const fetchJwks = async () => ({ keys: [jwk] }) as never
const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
function idToken(claims: Record<string, unknown>, kid = 'k1') {
  const head = enc({ alg: 'RS256', kid, typ: 'JWT' })
  const body = enc(claims)
  const sig = createSign('RSA-SHA256').update(`${head}.${body}`).sign(privateKey).toString('base64url')
  return `${head}.${body}.${sig}`
}
const NOW = Date.UTC(2026, 11, 16, 12)
const good = { iss: 'https://accounts.google.com', aud: 'my-client', exp: NOW / 1000 + 600, email: 'Aby@Example.com', email_verified: true, name: 'Aby' }
const check = (t: string) => verifyGoogleIdToken(t, { clientId: 'my-client', now: NOW, fetchJwks })

describe('Google sign-in check', () => {
  it('accepts a valid token and lower-cases the email', async () => {
    await expect(check(idToken(good))).resolves.toMatchObject({ email: 'aby@example.com', name: 'Aby' })
  })
  it('refuses tokens for another app, expired, unverified or tampered with', async () => {
    await expect(check(idToken({ ...good, aud: 'other' }))).rejects.toThrow(/another app/)
    await expect(check(idToken({ ...good, exp: NOW / 1000 - 3600 }))).rejects.toThrow(/expired/)
    await expect(check(idToken({ ...good, email_verified: false }))).rejects.toThrow(/not verified/)
    await expect(check(idToken({ ...good, iss: 'evil.com' }))).rejects.toThrow(/not from Google/)
    const t = idToken(good).split('.')
    await expect(check(`${t[0]}.${enc({ ...good, email: 'admin@example.com' })}.${t[2]}`)).rejects.toThrow(/bad signature/)
    await expect(check('not-a-token')).rejects.toThrow()
  })
})

// ───────── Session cookie ─────────

describe('session cookie', () => {
  const key = Buffer.alloc(32, 7)
  it('round-trips and expires after 7 days', () => {
    const v = signSession('A@B.com', key, NOW)
    expect(readSession(v, key, NOW)).toBe('a@b.com')
    expect(readSession(v, key, NOW + 8 * 86400_000)).toBeNull()
  })
  it('rejects a changed email or another key', () => {
    const [, mac] = signSession('a@b.com', key, NOW).split('.')
    expect(readSession(`${enc({ e: 'boss@b.com', x: NOW + 1e9 })}.${mac}`, key, NOW)).toBeNull()
    expect(readSession(signSession('a@b.com', Buffer.alloc(32, 8), NOW), key, NOW)).toBeNull()
  })
  it('reads the cookie header', () => {
    expect(cookieOf('x=1; qa_session=abc%2Edef; y=2', 'qa_session')).toBe('abc.def')
  })
})

// ───────── Users list and activity ─────────

function memFs(): RemoteFs {
  const files = new Map<string, Buffer>()
  return {
    healthy: true,
    list: async () => [],
    exists: async (p) => (files.has(p) ? 'file' : [...files.keys()].some((k) => k.startsWith(`${p}/`)) ? 'dir' : false),
    mkdirp: async () => undefined,
    read: async (p) => { const f = files.get(p); if (!f) throw new Error('missing'); return f },
    writeNew: async (p, d) => { files.set(p, Buffer.from(d)) },
    writeReplace: async (p, d) => { files.set(p, Buffer.from(d)) },
    remove: async (p) => { files.delete(p) },
    rmdirAll: async () => undefined,
    close: async () => undefined,
  }
}

describe('users list', () => {
  afterEach(() => { delete process.env.ADMIN_EMAILS })
  it('lets ADMIN_EMAILS in as admin, then keeps at least one admin', async () => {
    process.env.ADMIN_EMAILS = 'Boss@x.com'
    const u = new UsersStore(memFs(), '/b')
    expect((await u.find('boss@x.com'))?.role).toBe('admin')
    await u.upsert({ email: 'Sandra@X.com', name: 'Sandra', role: 'member' }, 'boss@x.com')
    expect((await u.find('sandra@x.com'))?.name).toBe('Sandra')
    await expect(u.remove('boss@x.com', 'boss@x.com')).rejects.toThrow(/yourself/)
    await expect(u.upsert({ email: 'x@x.com', name: 'sandra', role: 'member' }, 'boss@x.com')).rejects.toThrow(/already called/)
    await expect(u.upsert({ email: 'bad', name: 'Bad', role: 'member' }, 'boss@x.com')).rejects.toThrow(/valid email/)
  })
  it('refuses to leave nobody as admin', async () => {
    const u = new UsersStore(memFs(), '/b')
    await u.upsert({ email: 'a@x.com', name: 'A', role: 'admin' }, 'setup')
    await expect(u.upsert({ email: 'a@x.com', name: 'A', role: 'member' }, 'a@x.com')).rejects.toThrow(/at least one admin/)
  })
})

describe('activity', () => {
  it('counts repeated edits of a sheet as one entry, newest first', async () => {
    const log = new ActivityLog(memFs(), '/b')
    const t = (m: number) => new Date(NOW + m * 60_000)
    await log.add('a@x.com', { action: 'signed in' }, t(0))
    await log.add('a@x.com', { action: 'edited sheet', target: 'S1', sheetId: 's1' }, t(1))
    await log.add('a@x.com', { action: 'edited sheet', target: 'S1', sheetId: 's1' }, t(5))
    await log.add('a@x.com', { action: 'edited sheet', target: 'S1', sheetId: 's1' }, t(6)) // autosave a minute later: not written again
    await log.add('a@x.com', { action: 'edited sheet', target: 'S1', sheetId: 's1' }, t(60))
    const r = await log.recent('a@x.com', t(61))
    expect(r.map((a) => [a.action, a.count ?? 1])).toEqual([['edited sheet', 1], ['edited sheet', 2], ['signed in', 1]])
  })
})

describe('Drive permission kept by the server', () => {
  it('is stored encrypted and read back only with the same key', async () => {
    const { TokenStore } = await import('../../server/google.ts')
    const fs = memFs()
    const store = new TokenStore(fs, '/b', Buffer.alloc(32, 1))
    await store.put('Aby@X.com', '1//refresh-secret')
    const raw = (await fs.read('/b/tokens/aby_at_x.com.json')).toString()
    expect(raw).not.toContain('refresh-secret')
    expect(await store.get('aby@x.com')).toBe('1//refresh-secret')
    expect(await new TokenStore(fs, '/b', Buffer.alloc(32, 2)).get('aby@x.com')).toBeNull()
    await store.remove('aby@x.com')
    expect(await store.get('aby@x.com')).toBeNull()
  })
  it('asks Google for offline Drive access and sends people back only to the app', async () => {
    const { authUrl, allowedOrigins } = await import('../../server/google.ts')
    const u = new URL(authUrl({ redirectUri: 'https://qatool-nine.vercel.app/api/auth/callback', state: 's1', hint: 'a@x.com' }))
    expect(u.searchParams.get('access_type')).toBe('offline')
    expect(u.searchParams.get('scope')).toContain('drive.file')
    expect(u.searchParams.get('login_hint')).toBe('a@x.com')
    expect(u.searchParams.get('prompt')).toBeNull()
    expect(allowedOrigins()).toEqual(expect.arrayContaining(['http://localhost:5173', 'https://qatool-nine.vercel.app']))
    expect(allowedOrigins()).not.toContain('https://evil.example')
  })
})
