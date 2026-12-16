import Fastify, { type FastifyReply } from 'fastify'
import { ConfigError, describeSftpConfig, loadSftpConfig } from './config.ts'
import { StorageError } from './storage/connect.ts'
import { SftpFs } from './storage/remoteFs.ts'
import { EXPORT_NAME, ID, IMAGE_FILE, MIME, SheetStore, type Sheet } from './sheets.ts'
import { ClientStore } from './clients.ts'
import { LibraryStore } from './library.ts'
import { cookieOf, readSession, SESSION_COOKIE, sessionCookie, sessionKey, signSession, verifyGoogleIdToken } from './auth.ts'
import { ActivityLog, UsersStore, type Activity, type User } from './users.ts'
import { allowedOrigins, authUrl, clientSecret, exchangeCode, refreshAccess, TokenStore } from './google.ts'
import { randomBytes } from 'node:crypto'

declare module 'fastify' {
  interface FastifyRequest {
    /** The signed-in person (every /api route except sign-in). */
    user?: User
    /** Set by a route; recorded in the person's activity when the request succeeds. */
    activity?: Omit<Activity, 'at'>
  }
}

/** Routes that work without signing in. */
const PUBLIC = new Set(['/api/auth/login', '/api/auth/me', '/api/auth/logout', '/api/auth/config', '/api/auth/start', '/api/auth/callback'])
const OAUTH_COOKIE = 'qa_oauth'
const HINT_COOKIE = 'qa_hint'

/**
 * The API between the web app and the SFTP folder. The browser never sees the SFTP credentials.
 * Used by server/main.ts (local, long-running) and api/index.ts (Vercel, serverless).
 */
export function buildApp(opts: { serverless?: boolean } = {}) {
  const serverless = !!opts.serverless
  // Vercel takes at most 4.5 MB per request, so there screenshots and exports travel one piece at a time.
  const app = Fastify({ bodyLimit: (serverless ? 5 : 80) * 1024 * 1024, logger: { level: 'info' } })
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_req, body, done) => done(null, body))

  let cfg: ReturnType<typeof loadSftpConfig> | undefined
  let configError = ''
  try {
    cfg = loadSftpConfig()
  } catch (err) {
    configError = (err as ConfigError).message
    app.log.error(configError)
  }
  const fs = cfg ? new SftpFs(cfg) : undefined
  const store = cfg && fs ? new SheetStore(fs, cfg.basePath, { fresh: serverless }) : undefined
  const clients = cfg && fs ? new ClientStore(fs, cfg.basePath, { fresh: serverless }) : undefined
  const library = cfg && fs ? new LibraryStore(fs, cfg.basePath, { fresh: serverless }) : undefined
  const users = cfg && fs ? new UsersStore(fs, cfg.basePath, { fresh: serverless }) : undefined
  const activity = cfg && fs ? new ActivityLog(fs, cfg.basePath) : undefined
  let key: Buffer | undefined
  try { key = sessionKey() } catch (e) { configError ||= (e as Error).message }
  const tokens = fs && cfg && key ? new TokenStore(fs, cfg.basePath, key) : undefined
  if (cfg) app.log.info(`Storage: ${describeSftpConfig(cfg)}`)

  function fail(reply: FastifyReply, err: unknown) {
    const status = err instanceof StorageError ? ({ NOT_FOUND: 404, CONFLICT: 409, UNREACHABLE: 503, AUTH_FAILED: 503, HOST_KEY_MISMATCH: 503, IO: 502 } as const)[err.code] : 500
    app.log.error({ err: (err as Error)?.cause ?? err }, (err as Error)?.message)
    return reply.code(status).send({ message: err instanceof StorageError ? err.message : 'Unexpected server error; see the server log.' })
  }

  // Without valid SFTP settings every route answers with what is missing instead of crashing.
  app.addHook('onRequest', async (req, reply) => {
    if (!store || !key) return reply.code(500).send({ message: `The server's storage settings are incomplete: ${configError}` })
    // Everything else needs a signed-in person who is still on the users list.
    const path = req.url.split('?')[0]!
    if (PUBLIC.has(path)) return
    const email = readSession(cookieOf(req.headers.cookie, SESSION_COOKIE), key)
    const user = email ? await users!.find(email).catch(() => undefined) : undefined
    if (!user) return reply.code(401).send({ message: 'Please sign in.', signIn: true })
    req.user = user
  })

  // Successful changes go into the person's activity (before the answer is sent: serverless copies stop after it).
  app.addHook('onSend', async (req, reply, payload) => {
    if (req.user && req.activity && reply.statusCode < 400) await activity!.add(req.user.email, req.activity).catch((e: unknown) => app.log.warn({ err: e }, 'activity not recorded'))
    return payload
  })

  const secure = (req: { headers: Record<string, string | string[] | undefined>; protocol: string }) =>
    req.protocol === 'https' || req.headers['x-forwarded-proto'] === 'https'
  const adminOnly = (req: { user?: User }, reply: FastifyReply) => {
    if (req.user?.role !== 'admin') { void reply.code(403).send({ message: 'Only admins can do this.' }); return false }
    return true
  }
  const pub = (u: User) => ({ email: u.email, name: u.name, role: u.role })

  // ───────── Sign-in ─────────

  app.post<{ Body: { credential?: string } }>('/api/auth/login', async (req, reply) => {
    let who
    try {
      who = await verifyGoogleIdToken(String(req.body?.credential ?? ''))
    } catch (e) {
      return reply.code(401).send({ message: (e as Error).message })
    }
    try {
      const user = await users!.find(who.email)
      if (!user) return reply.code(403).send({ message: `${who.email} is not on the QA Tool's list of users. Ask an admin to add you.` })
      await users!.touch(user.email)
      await activity!.add(user.email, { action: 'signed in' }).catch(() => undefined)
      void reply.header('set-cookie', sessionCookie(signSession(user.email, key!), secure(req)))
      return { ...pub(user), picture: who.picture }
    } catch (e) { return fail(reply, e) }
  })

  // ───────── Sign-in with a redirect + Drive access kept on the server (needs GOOGLE_CLIENT_SECRET) ─────────

  /** The address the browser used, if it is one of the app's own (Google only sends people back there). */
  const originOf = (req: { headers: Record<string, string | string[] | undefined> }) => {
    const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '')
    const proto = String(req.headers['x-forwarded-proto'] ?? (host.startsWith('localhost') || host.startsWith('127.') ? 'http' : 'https')).split(',')[0]
    const origin = `${proto}://${host}`
    return allowedOrigins().includes(origin) ? origin : null
  }
  const tmpCookie = (name: string, value: string, secure: boolean, maxAge: number) =>
    `${name}=${encodeURIComponent(value)}; Path=/api/auth; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`
  const hintCookie = (email: string, secure: boolean) =>
    `${HINT_COOKIE}=${encodeURIComponent(email)}; Path=/api/auth; HttpOnly; SameSite=Lax; Max-Age=${365 * 86400}${secure ? '; Secure' : ''}`
  const backTo = (back: string, error?: string) => `/${error ? `?signin_error=${encodeURIComponent(error)}` : ''}${back}`

  app.get('/api/auth/config', async () => ({ redirect: !!clientSecret() }))

  app.get<{ Querystring: { back?: string; switch?: string; consent?: string } }>('/api/auth/start', async (req, reply) => {
    if (!clientSecret()) return reply.code(404).send({ message: 'Redirect sign-in is not set up (GOOGLE_CLIENT_SECRET).' })
    const origin = originOf(req)
    if (!origin) return reply.code(400).send({ message: 'Sign-in is not allowed from this address. Add it to APP_ORIGINS.' })
    const back = /^#\/[\w\-/?=&%.]*$/.test(req.query.back ?? '') ? req.query.back! : '#/'
    const state = randomBytes(18).toString('base64url')
    const hint = req.query.switch ? '' : (cookieOf(req.headers.cookie, HINT_COOKIE) ?? '')
    // Ask for Drive access again only when the server has none for this person (or when asked to).
    const connected = hint ? !!(await tokens!.get(hint).catch(() => null)) : false
    const prompt = req.query.switch ? 'select_account consent' : req.query.consent || !connected ? 'consent' : undefined
    void reply.header('set-cookie', tmpCookie(OAUTH_COOKIE, JSON.stringify({ state, back, origin }), secure(req), 600))
    return reply.redirect(authUrl({ redirectUri: `${origin}/api/auth/callback`, state, hint: hint || undefined, prompt }))
  })

  app.get<{ Querystring: { code?: string; state?: string; error?: string } }>('/api/auth/callback', async (req, reply) => {
    let saved: { state: string; back: string; origin: string }
    try { saved = JSON.parse(cookieOf(req.headers.cookie, OAUTH_COOKIE) ?? '') } catch { return reply.redirect(backTo('#/', 'The sign-in took too long or came from elsewhere. Try again.')) }
    const clear = tmpCookie(OAUTH_COOKIE, '', secure(req), 0)
    if (req.query.error) return reply.header('set-cookie', clear).redirect(backTo(saved.back, req.query.error === 'access_denied' ? 'Sign-in was cancelled.' : `Google: ${req.query.error}`))
    if (!req.query.code || req.query.state !== saved.state) return reply.header('set-cookie', clear).redirect(backTo('#/', 'The sign-in could not be checked. Try again.'))
    try {
      const t = await exchangeCode(req.query.code, `${saved.origin}/api/auth/callback`)
      const who = await verifyGoogleIdToken(t.id_token ?? '')
      const user = await users!.find(who.email)
      if (!user) return reply.header('set-cookie', clear).redirect(backTo('#/', `${who.email} is not on the QA Tool's list of users. Ask an admin to add you.`))
      if (t.refresh_token) await tokens!.put(user.email, t.refresh_token)
      await users!.touch(user.email)
      await activity!.add(user.email, { action: 'signed in' }).catch(() => undefined)
      return reply
        .header('set-cookie', [clear, sessionCookie(signSession(user.email, key!), secure(req)), hintCookie(user.email, secure(req))])
        .redirect(backTo(saved.back))
    } catch (e) {
      app.log.error({ err: e }, 'sign-in callback failed')
      return reply.header('set-cookie', clear).redirect(backTo('#/', (e as Error).message))
    }
  })

  /** A fresh one-hour Drive token from the permission kept at sign-in; 404 when there is none. */
  app.get('/api/drive/token', async (req, reply) => {
    if (!clientSecret()) return reply.code(404).send({ message: 'Google Drive is connected in the browser on this server.', connect: true })
    try {
      const refresh = await tokens!.get(req.user!.email)
      if (!refresh) return reply.code(404).send({ message: 'Google Drive is not connected yet.', connect: true })
      try {
        const t = await refreshAccess(refresh)
        return { access_token: t.access_token, expires_in: t.expires_in }
      } catch (e) {
        if ((e as { code?: string }).code === 'invalid_grant') { // access was removed in the Google account
          await tokens!.remove(req.user!.email)
          return reply.code(404).send({ message: 'Google Drive access was removed. Sign in again to connect it.', connect: true })
        }
        throw e
      }
    } catch (e) { return fail(reply, e) }
  })

  app.get('/api/auth/me', async (req, reply) => {
    const email = readSession(cookieOf(req.headers.cookie, SESSION_COOKIE), key!)
    try {
      const user = email ? await users!.find(email) : undefined
      // Not signed in is a normal answer here (200), so the browser does not log it as a failed request.
      return user ? pub(user) : { signedIn: false }
    } catch (e) { return fail(reply, e) }
  })

  app.post('/api/auth/logout', async (req, reply) => {
    void reply.header('set-cookie', sessionCookie('', secure(req), 0))
    return { ok: true }
  })

  // ───────── Users (admins manage; everyone gets the names for the owner list) ─────────

  app.get('/api/people', async (_req, reply) => {
    try { return (await users!.get()).users.map((u) => ({ email: u.email, name: u.name })) } catch (e) { return fail(reply, e) }
  })

  app.get('/api/users', async (req, reply) => {
    if (!adminOnly(req, reply)) return reply
    try {
      const list = await users!.get(true)
      const withLast = await Promise.all(list.users.map(async (u) => ({ ...u, lastActivity: (await activity!.recent(u.email).catch(() => []))[0] ?? null })))
      return { version: list.version, users: withLast }
    } catch (e) { return fail(reply, e) }
  })

  app.put<{ Body: { email: string; name: string; role: 'admin' | 'member' } }>('/api/users', async (req, reply) => {
    if (!adminOnly(req, reply)) return reply
    const b = req.body
    if (!b || typeof b.email !== 'string' || typeof b.name !== 'string') return reply.code(400).send({ message: 'Give an email and a name.' })
    try {
      const existed = !!(await users!.find(b.email))
      const saved = await users!.upsert(b, req.user!.email)
      req.activity = { action: existed ? 'updated user' : 'added user', target: `${b.name.trim()} (${b.email.trim().toLowerCase()})${b.role === 'admin' ? ' · admin' : ''}` }
      return saved
    } catch (e) { return fail(reply, e) }
  })

  app.delete<{ Params: { email: string } }>('/api/users/:email', async (req, reply) => {
    if (!adminOnly(req, reply)) return reply
    try {
      const u = await users!.find(req.params.email)
      const saved = await users!.remove(req.params.email, req.user!.email)
      await tokens!.remove(req.params.email)
      req.activity = { action: 'removed user', target: u ? `${u.name} (${u.email})` : req.params.email }
      return saved
    } catch (e) { return fail(reply, e) }
  })

  app.get<{ Params: { email: string } }>('/api/users/:email/activity', async (req, reply) => {
    if (req.user!.email !== req.params.email.toLowerCase() && !adminOnly(req, reply)) return reply
    try { return await activity!.recent(req.params.email) } catch (e) { return fail(reply, e) }
  })

  app.get('/api/health', async () => ({ storage: `${cfg!.host}:${cfg!.basePath}`, healthy: fs!.healthy, chunked: serverless }))

  app.get('/api/sheets', async (_req, reply) => {
    try { return await store!.list() } catch (e) { return fail(reply, e) }
  })

  app.get<{ Params: { id: string }; Querystring: { images?: string } }>('/api/sheets/:id', async (req, reply) => {
    if (!ID.test(req.params.id)) return reply.code(400).send({ message: 'Bad sheet id.' })
    try {
      // ?images=0: screenshots by file name only; the browser fetches them one by one.
      const s = req.query.images === '0' ? await store!.meta(req.params.id) : await store!.get(req.params.id)
      return s ?? reply.code(404).send({ message: 'This QA sheet was not found on the server.' })
    } catch (e) { return fail(reply, e) }
  })

  app.get<{ Params: { id: string; file: string } }>('/api/sheets/:id/images/:file', async (req, reply) => {
    const { id, file } = req.params
    if (!ID.test(id) || !IMAGE_FILE.test(file)) return reply.code(400).send({ message: 'Bad screenshot name.' })
    try {
      const data = await store!.image(id, file)
      return reply.type(MIME[file.split('.').pop()!]).header('cache-control', 'private, max-age=31536000, immutable').send(data)
    } catch (e) { return fail(reply, e) }
  })

  app.put<{ Params: { id: string; file: string }; Body: Buffer }>('/api/sheets/:id/images/:file', async (req, reply) => {
    const { id, file } = req.params
    if (!ID.test(id) || !IMAGE_FILE.test(file) || !Buffer.isBuffer(req.body) || !req.body.length) return reply.code(400).send({ message: 'Bad screenshot.' })
    try { await store!.putImage(id, file, req.body); return { file } } catch (e) { return fail(reply, e) }
  })

  app.put<{ Params: { id: string }; Body: Sheet }>('/api/sheets/:id', async (req, reply) => {
    const s = req.body
    if (!ID.test(req.params.id) || !s || s.id !== req.params.id || !Array.isArray(s.evidence) || typeof s.updatedAt !== 'string') {
      return reply.code(400).send({ message: 'The sheet sent to the server is not valid.' })
    }
    try {
      const r = await store!.put(s)
      req.activity = { action: r.created ? 'created sheet' : 'edited sheet', target: String((s as { interfaceName?: string }).interfaceName ?? ''), sheetId: s.id }
      return { updatedAt: r.updatedAt }
    } catch (e) { return fail(reply, e) }
  })

  app.delete<{ Params: { id: string } }>('/api/sheets/:id', async (req, reply) => {
    if (!ID.test(req.params.id)) return reply.code(400).send({ message: 'Bad sheet id.' })
    try {
      const before = await store!.meta(req.params.id)
      await store!.remove(req.params.id)
      req.activity = { action: 'deleted sheet', target: String((before as { interfaceName?: string } | undefined)?.interfaceName ?? req.params.id), sheetId: req.params.id }
      return reply.code(204).send()
    } catch (e) { return fail(reply, e) }
  })

  app.put<{ Params: { name: string }; Querystring: { part?: string; parts?: string }; Body: Buffer }>('/api/exports/:name', async (req, reply) => {
    const part = Number(req.query.part ?? 0)
    const parts = Number(req.query.parts ?? 1)
    if (!EXPORT_NAME.test(req.params.name) || !Buffer.isBuffer(req.body) || !Number.isInteger(part) || !Number.isInteger(parts) || parts < 1 || parts > 50 || part < 0 || part >= parts) {
      return reply.code(400).send({ message: 'Bad export file.' })
    }
    try {
      const path = await store!.saveExportPart(req.params.name, part, parts, req.body)
      if (path) req.activity = { action: 'exported sheet', target: req.params.name }
      return { path }
    } catch (e) { return fail(reply, e) }
  })

  app.get('/api/clients', async (_req, reply) => {
    try { return await clients!.get() } catch (e) { return fail(reply, e) }
  })

  app.put<{ Body: { version: number; me: string; clients: unknown[] } }>('/api/clients', async (req, reply) => {
    const b = req.body
    if (!b || !Array.isArray(b.clients) || typeof b.version !== 'number') return reply.code(400).send({ message: 'The client list sent to the server is not valid.' })
    try {
      const saved = await clients!.save(b, b.version)
      req.activity = { action: 'saved client list' }
      return saved
    } catch (e) { return fail(reply, e) }
  })

  app.get('/api/library', async (_req, reply) => {
    try { return await library!.get() } catch (e) { return fail(reply, e) }
  })

  app.put<{ Body: { version: number; presets: unknown[]; note?: string } }>('/api/library', async (req, reply) => {
    const b = req.body
    if (!b || !Array.isArray(b.presets) || typeof b.version !== 'number') return reply.code(400).send({ message: 'The step library sent to the server is not valid.' })
    try {
      const saved = await library!.save(b.presets, b.version)
      req.activity = { action: 'changed step library', target: String(b.note ?? '').slice(0, 200) || undefined }
      return saved
    } catch (e) { return fail(reply, e) }
  })

  return { app, close: async () => { await app.close(); await fs?.close().catch(() => undefined) }, configError }
}
