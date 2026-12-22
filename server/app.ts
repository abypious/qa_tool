import Fastify, { type FastifyReply } from 'fastify'
import { ConfigError, describeSftpConfig, loadSftpConfig } from './config.ts'
import { StorageError } from './storage/connect.ts'
import { SftpFs, type RemoteFs } from './storage/remoteFs.ts'
import { EXPORT_NAME, ID, IMAGE_FILE, MIME, SheetStore, type Sheet } from './sheets.ts'
import { ClientStore } from './clients.ts'
import { LibraryStore } from './library.ts'
import { cookieOf, readRequest, readSession, REQUEST_COOKIE, requestCookie, SESSION_COOKIE, sessionCookie, sessionKey, signRequest, signSession, verifyGoogleIdToken } from './auth.ts'
import { AccessRequestStore } from './accessRequests.ts'
import { isAvatarId } from '../src/lib/avatars.ts'
import { ActivityLog, fixedAdmin, UsersStore, type Activity, type User } from './users.ts'
import { allowedOrigins, authUrl, clientSecret, exchangeCode, refreshAccess, TokenStore } from './google.ts'
import { randomBytes } from 'node:crypto'
import { CommentStore } from './comments.ts'
import { forReviewer, reviewerRoute, reviewerScope, reviewerSees } from './access.ts'
import { StepHistory, StepHistoryUnavailable } from './stepHistory.ts'

declare module 'fastify' {
  interface FastifyRequest {
    /** The signed-in person (every /api route except sign-in). */
    user?: User
    /** Set by a route; recorded in the person's activity when the request succeeds. */
    activity?: Omit<Activity, 'at'>
  }
}

/** Routes that work without signing in. */
const PUBLIC = new Set(['/api/ping', '/api/access/request', '/api/auth/login', '/api/auth/me', '/api/auth/logout', '/api/auth/config', '/api/auth/start', '/api/auth/callback'])
const OAUTH_COOKIE = 'qa_oauth'
const HINT_COOKIE = 'qa_hint'

/**
 * The API between the web app and the SFTP folder. The browser never sees the SFTP credentials.
 * Used by server/main.ts (local, long-running) and api/index.ts (Vercel, serverless).
 */
export function buildApp(opts: { serverless?: boolean; /** tests: storage in memory instead of SFTP */ testFs?: RemoteFs; /** tests: step history source */ stepHistory?: StepHistory } = {}) {
  const serverless = !!opts.serverless
  // Vercel takes at most 4.5 MB per request, so there screenshots and exports travel one piece at a time.
  const app = Fastify({ bodyLimit: (serverless ? 5 : 80) * 1024 * 1024, logger: opts.testFs ? false : { level: 'info' } })
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_req, body, done) => done(null, body))

  let cfg: ReturnType<typeof loadSftpConfig> | undefined
  let configError = ''
  try {
    cfg = opts.testFs ? ({ host: 'test', basePath: '/qa' } as ReturnType<typeof loadSftpConfig>) : loadSftpConfig()
  } catch (err) {
    configError = (err as ConfigError).message
    app.log.error(configError)
  }
  const fs: RemoteFs | undefined = opts.testFs ?? (cfg ? new SftpFs(cfg) : undefined)
  const store = cfg && fs ? new SheetStore(fs, cfg.basePath, { fresh: serverless }) : undefined
  const clients = cfg && fs ? new ClientStore(fs, cfg.basePath, { fresh: serverless }) : undefined
  const library = cfg && fs ? new LibraryStore(fs, cfg.basePath, { fresh: serverless }) : undefined
  const defaults = cfg && fs ? new LibraryStore(fs, cfg.basePath, { fresh: serverless, file: 'library-defaults.json' }) : undefined
  const users = cfg && fs ? new UsersStore(fs, cfg.basePath, { fresh: serverless }) : undefined
  const activity = cfg && fs ? new ActivityLog(fs, cfg.basePath) : undefined
  const requests = cfg && fs ? new AccessRequestStore(fs, cfg.basePath) : undefined
  const comments = cfg && fs ? new CommentStore(fs, cfg.basePath) : undefined
  let key: Buffer | undefined
  try { key = sessionKey() } catch (e) { configError ||= (e as Error).message }
  const tokens = fs && cfg && key ? new TokenStore(fs, cfg.basePath, key) : undefined
  if (cfg && !opts.testFs) app.log.info(`Storage: ${describeSftpConfig(cfg)}`)

  function fail(reply: FastifyReply, err: unknown) {
    const status = err instanceof StorageError ? ({ NOT_FOUND: 404, CONFLICT: 409, UNREACHABLE: 503, AUTH_FAILED: 503, HOST_KEY_MISMATCH: 503, IO: 502 } as const)[err.code] : 500
    app.log.error({ err: (err as Error)?.cause ?? err }, (err as Error)?.message)
    return reply.code(status).send({ message: err instanceof StorageError ? err.message : 'Unexpected server error; see the server log.' })
  }

  // Without valid SFTP settings every route answers with what is missing instead of crashing.
  app.addHook('onRequest', async (req, reply) => {
    // Only the API is guarded here; other paths are the web app's own files (served on a server of your own).
    if (!req.url.startsWith('/api/')) return
    if (!store || !key) return reply.code(500).send({ message: `The server's storage settings are incomplete: ${configError}` })
    // Everything else needs a signed-in person who is still on the users list.
    const path = req.url.split('?')[0]!
    if (PUBLIC.has(path)) return
    const email = readSession(cookieOf(req.headers.cookie, SESSION_COOKIE), key)
    const user = email ? await users!.find(email).catch(() => undefined) : undefined
    if (!user) return reply.code(401).send({ message: 'Please sign in.', signIn: true })
    // Client reviewers may only read their client's sheets and comment: everything else is refused here.
    if (user.role === 'reviewer' && !reviewerRoute(req.method, path)) return reply.code(403).send({ message: 'Reviewers can only read their client’s sheets and comment on them.' })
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
  const pub = (u: User) => ({ email: u.email, name: u.name, role: u.role, ...(u.avatar ? { avatar: u.avatar } : {}), ...(u.role === 'reviewer' ? { clients: u.clients ?? [], envs: u.envs ?? [] } : {}) })
  const isReviewer = (req: { user?: User }) => req.user?.role === 'reviewer'
  /** A reviewer's clients (named ones + those in their environments), worked out once per request. */
  const scopes = new WeakMap<object, Promise<Set<string>>>()
  const scopeOf = (req: { user?: User }) => {
    let s = scopes.get(req)
    if (!s) { s = clients!.get().then((l) => reviewerScope(req.user!, l.clients)); scopes.set(req, s) }
    return s
  }
  /** The sheet, if this person may see it (reviewers: only their clients' sheets; others: any). */
  const visibleMeta = async (req: { user?: User }, id: string) => {
    const m = await store!.meta(id)
    return m && (!isReviewer(req) || reviewerSees(await scopeOf(req), m)) ? m : undefined
  }
  const sheetName = (m: Sheet) => `STCD_${String(m.interfaceName ?? '')}_${String(m.date ?? '')}`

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
      // Not on the list: a pass to ask for access (the email is the one Google confirmed).
      if (!user) return reply.code(403).header('set-cookie', requestCookie(signRequest(who, key!), secure(req))).send({ message: `${who.email} is not on the QA Tool's list of users.`, requestAccess: true })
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
      if (!user) return reply.header('set-cookie', [clear, requestCookie(signRequest(who, key!), secure(req))]).redirect('/?request_access=1#/')
      // Reviewers never use Drive through the tool: their permission is not kept.
      if (t.refresh_token && user.role !== 'reviewer') await tokens!.put(user.email, t.refresh_token)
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

  // ───────── Your own profile ─────────

  /** What the tool keeps about you: your entry in the users list, how many comments you wrote, and (admins only) your recent activity. */
  app.get('/api/me', async (req, reply) => {
    try {
      const u = req.user!
      const list = await users!.get()
      const [recent, written] = await Promise.all([
        u.role === 'admin' ? activity!.recent(u.email).catch(() => []) : Promise.resolve([]),
        comments!.list().then((l) => l.reduce((n, c) => n + (c.by === u.email ? 1 : 0) + c.replies.filter((r) => r.by === u.email).length, 0)).catch(() => 0),
      ])
      const adder = list.users.find((x) => x.email === u.addedBy)
      return {
        ...pub(u),
        addedBy: u.addedBy === 'ADMIN_EMAILS' ? 'server settings' : adder ? adder.name : u.addedBy,
        addedAt: u.addedAt, lastLogin: u.lastLogin ?? null,
        fixedAdmin: fixedAdmin(u.email), comments: written, activity: recent,
      }
    } catch (e) { return fail(reply, e) }
  })

  app.put<{ Body: { avatar?: string } }>('/api/me/avatar', async (req, reply) => {
    const avatar = req.body?.avatar
    if (!isAvatarId(avatar)) return reply.code(400).send({ message: 'Pick one of the pictures.' })
    try { await users!.setAvatar(req.user!.email, avatar); return { avatar } } catch (e) { return fail(reply, e) }
  })

  /**
   * Deletes your details: your users-list entry (you can no longer sign in), your activity history, your
   * saved Google Drive sign-in and any access request. Your comments stay, shown as written by a former user.
   * Sheets and library steps are the team's work and stay as they are.
   */
  app.delete<{ Body: { confirm?: string } }>('/api/me', async (req, reply) => {
    const u = req.user!
    if (String(req.body?.confirm ?? '').trim().toLowerCase() !== u.email) return reply.code(400).send({ message: 'Type your email address to confirm.' })
    if (fixedAdmin(u.email)) return reply.code(409).send({ message: 'Your admin access is set in the server settings (ADMIN_EMAILS), so it cannot be deleted here. Ask whoever runs the server to remove your email from it first.' })
    try {
      await users!.forget(u.email)
      // Signed out at once; the rest is cleaned up after (each part on its own, so one failure does not stop the others).
      const left: string[] = []
      await Promise.all([
        activity!.forget(u.email).catch(() => left.push('activity history')),
        tokens!.remove(u.email).catch(() => left.push('Google Drive sign-in')),
        requests!.remove(u.email).catch(() => left.push('access request')),
        comments!.forget(u.email).catch(() => left.push('names on comments')),
      ])
      app.log.info(`${u.email} deleted their details${left.length ? ` (not cleaned up: ${left.join(', ')})` : ''}`)
      return reply.header('set-cookie', sessionCookie('', secure(req), 0)).send({ deleted: true, notCleaned: left })
    } catch (e) { return fail(reply, e) }
  })

  // ───────── Access requests ─────────

  /** The person's own request pass (from a Google sign-in that was not on the list), if still valid. */
  const passOf = (req: { headers: Record<string, string | string[] | undefined> }) => readRequest(cookieOf(String(req.headers.cookie ?? ''), REQUEST_COOKIE), key!)

  // Always 200 (no pass is a normal answer on the sign-in screen).
  app.get('/api/access/request', async (req, reply) => {
    const who = passOf(req)
    if (!who) return { pass: false }
    try { return { pass: true, email: who.email, name: who.name, request: (await requests!.find(who.email)) ?? null } } catch (e) { return fail(reply, e) }
  })

  app.post<{ Body: { name?: string; reason?: string } }>('/api/access/request', async (req, reply) => {
    const who = passOf(req)
    if (!who) return reply.code(401).send({ message: 'Sign in with Google again to ask for access (the sign-in is only valid for 30 minutes).' })
    try {
      const name = String(req.body?.name ?? '').trim()
      const reason = String(req.body?.reason ?? '').trim()
      if (!name) return reply.code(400).send({ message: 'Give your name.' })
      if (reason.length < 5) return reply.code(400).send({ message: 'Say briefly why you need access.' })
      if (await users!.find(who.email)) return reply.code(409).send({ message: 'You already have access. Sign in again.' })
      return await requests!.put({ email: who.email, name, reason })
    } catch (e) { return fail(reply, e) }
  })

  app.get('/api/access/requests', async (req, reply) => {
    if (!adminOnly(req, reply)) return reply
    try { return await requests!.list() } catch (e) { return fail(reply, e) }
  })

  app.delete<{ Params: { email: string } }>('/api/access/requests/:email', async (req, reply) => {
    if (!adminOnly(req, reply)) return reply
    try {
      const gone = await requests!.remove(req.params.email)
      if (!gone) return reply.code(404).send({ message: 'That request is no longer open.' })
      req.activity = { action: 'declined access request', target: `${gone.name} (${gone.email})` }
      return reply.code(204).send()
    } catch (e) { return fail(reply, e) }
  })

  // ───────── Users (admins manage; everyone gets the names for the owner list) ─────────

  app.get('/api/people', async (_req, reply) => {
    // Client reviewers are not team members: they are not offered as sheet owners.
    try { return (await users!.get()).users.filter((u) => u.role !== 'reviewer').map((u) => ({ email: u.email, name: u.name, ...(u.avatar ? { avatar: u.avatar } : {}) })) } catch (e) { return fail(reply, e) }
  })

  app.get('/api/users', async (req, reply) => {
    if (!adminOnly(req, reply)) return reply
    try {
      const list = await users!.get(true)
      const withLast = await Promise.all(list.users.map(async (u) => ({ ...u, lastActivity: (await activity!.recent(u.email).catch(() => []))[0] ?? null })))
      return { version: list.version, users: withLast }
    } catch (e) { return fail(reply, e) }
  })

  app.put<{ Body: { email: string; name: string; role: 'admin' | 'member' | 'reviewer'; clients?: string[]; envs?: string[] } }>('/api/users', async (req, reply) => {
    if (!adminOnly(req, reply)) return reply
    const b = req.body
    if (!b || typeof b.email !== 'string' || typeof b.name !== 'string') return reply.code(400).send({ message: 'Give an email and a name.' })
    try {
      const existed = !!(await users!.find(b.email))
      const saved = await users!.upsert(b, req.user!.email)
      // Added: their access request (if any) is done.
      await requests!.remove(b.email).catch((e: unknown) => app.log.warn({ err: e }, 'access request not cleared'))
      req.activity = { action: existed ? 'updated user' : 'added user', target: `${b.name.trim()} (${b.email.trim().toLowerCase()})${b.role === 'admin' ? ' · admin' : b.role === 'reviewer' ? ` · reviewer for ${[...(b.envs ?? []).map((e) => `all ${e}`), ...(b.clients ?? [])].join(', ')}` : ''}` }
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
    // Activity is for admins only (their own included); members and reviewers see none, not even their own.
    if (!adminOnly(req, reply)) return reply
    try { return await activity!.recent(req.params.email) } catch (e) { return fail(reply, e) }
  })

  // For a load balancer or uptime check: says only that the server is up (no sign-in needed).
  app.get('/api/ping', async () => ({ ok: true }))
  app.get('/api/health', async () => ({ storage: `${cfg!.host}:${cfg!.basePath}`, healthy: fs!.healthy, chunked: serverless }))

  app.get('/api/sheets', async (req, reply) => {
    try {
      const all = await store!.list()
      if (!isReviewer(req)) return all
      const scope = await scopeOf(req)
      return all.filter((s) => reviewerSees(scope, s)).map(forReviewer)
    } catch (e) { return fail(reply, e) }
  })

  app.get<{ Params: { id: string }; Querystring: { images?: string } }>('/api/sheets/:id', async (req, reply) => {
    if (!ID.test(req.params.id)) return reply.code(400).send({ message: 'Bad sheet id.' })
    try {
      // ?images=0: screenshots by file name only; the browser fetches them one by one.
      // A reviewer asking for another client's sheet is told it is not there.
      if (isReviewer(req) && !(await visibleMeta(req, req.params.id))) return reply.code(404).send({ message: 'This QA sheet was not found on the server.' })
      const s = req.query.images === '0' ? await store!.meta(req.params.id) : await store!.get(req.params.id)
      if (!s) return reply.code(404).send({ message: 'This QA sheet was not found on the server.' })
      return isReviewer(req) ? forReviewer(s) : s
    } catch (e) { return fail(reply, e) }
  })

  app.get<{ Params: { id: string; file: string } }>('/api/sheets/:id/images/:file', async (req, reply) => {
    const { id, file } = req.params
    if (!ID.test(id) || !IMAGE_FILE.test(file)) return reply.code(400).send({ message: 'Bad screenshot name.' })
    try {
      if (isReviewer(req) && !(await visibleMeta(req, id))) return reply.code(404).send({ message: 'Not found.' })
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

  // ───────── Review comments (client reviewers and the team) ─────────

  app.get<{ Querystring: { sheet?: string } }>('/api/comments', async (req, reply) => {
    try {
      const sheet = req.query.sheet
      if (sheet !== undefined && !ID.test(sheet)) return reply.code(400).send({ message: 'Bad sheet id.' })
      let ids: Set<string> | null = null
      if (isReviewer(req)) { const scope = await scopeOf(req); ids = new Set((await store!.list()).filter((s) => reviewerSees(scope, s)).map((s) => s.id)) }
      return await comments!.list((c) => (!sheet || c.sheetId === sheet) && (!ids || ids.has(c.sheetId)))
    } catch (e) { return fail(reply, e) }
  })

  const who = (req: { user?: User }) => ({ email: req.user!.email, name: req.user!.name, reviewer: isReviewer(req) })

  app.post<{ Body: { sheetId?: string; caseId?: string; text?: string } }>('/api/comments', async (req, reply) => {
    const b = req.body ?? {}
    if (!ID.test(String(b.sheetId ?? ''))) return reply.code(400).send({ message: 'Bad sheet id.' })
    try {
      const m = await visibleMeta(req, b.sheetId!)
      if (!m) return reply.code(404).send({ message: 'This QA sheet was not found on the server.' })
      const steps = (m.steps ?? []) as { cases?: { id: string; tcId: string }[] }[]
      const tc = b.caseId ? steps.flatMap((s) => s.cases ?? []).find((c) => c.id === b.caseId) : undefined
      if (b.caseId && !tc) return reply.code(400).send({ message: 'That test case is no longer in the sheet.' })
      const c = await comments!.add({ sheetId: m.id, sheetName: sheetName(m), client: String(m.client ?? ''), caseId: tc?.id, tcId: tc?.tcId, text: String(b.text ?? '') }, who(req))
      req.activity = { action: 'commented', target: `${sheetName(m)}${tc ? ` · ${tc.tcId}` : ''}`, sheetId: m.id }
      return c
    } catch (e) { return fail(reply, e) }
  })

  app.post<{ Params: { id: string }; Body: { text?: string } }>('/api/comments/:id/replies', async (req, reply) => {
    try {
      const c = await comments!.find(req.params.id)
      if (!c || (isReviewer(req) && !(await visibleMeta(req, c.sheetId)))) return reply.code(404).send({ message: 'That comment is no longer there.' })
      const saved = await comments!.reply(c.id, String(req.body?.text ?? ''), who(req))
      req.activity = { action: 'replied to a comment', target: c.sheetName, sheetId: c.sheetId }
      return saved
    } catch (e) { return fail(reply, e) }
  })

  app.patch<{ Params: { id: string }; Body: { resolved?: boolean } }>('/api/comments/:id', async (req, reply) => {
    try {
      const c = await comments!.setResolved(req.params.id, !!req.body?.resolved, who(req))
      req.activity = { action: req.body?.resolved ? 'resolved a comment' : 'reopened a comment', target: c.sheetName, sheetId: c.sheetId }
      return c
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

  // Admins' edits of the default steps, kept apart from the team entries.
  app.get('/api/library/defaults', async (_req, reply) => {
    try { return await defaults!.get() } catch (e) { return fail(reply, e) }
  })

  app.put<{ Body: { version: number; presets: unknown[]; note?: string } }>('/api/library/defaults', async (req, reply) => {
    if (!adminOnly(req, reply)) return
    const b = req.body
    if (!b || !Array.isArray(b.presets) || typeof b.version !== 'number') return reply.code(400).send({ message: 'The default steps sent to the server are not valid.' })
    try {
      const saved = await defaults!.save(b.presets, b.version)
      req.activity = { action: 'changed default steps', target: String(b.note ?? '').slice(0, 200) || undefined }
      return saved
    } catch (e) { return fail(reply, e) }
  })

  // OIP step history (team only: reviewers never reach here, see access.ts). Read-only, masked by StepHistory.
  const history = opts.stepHistory ?? new StepHistory()
  const historyFail = (reply: FastifyReply, e: unknown) => {
    if (e instanceof StepHistoryUnavailable) return reply.code(503).send({ message: e.message, code: e.code })
    app.log.error({ err: e }, 'step history')
    return reply.code(502).send({ message: 'Step history could not be read; see the server log.', code: 'failed' })
  }
  const NUM = /^\d{1,10}$/
  app.get<{ Params: { jobId: string }; Querystring: { days?: string } }>('/api/step-history/jobs/:jobId', async (req, reply) => {
    if (!NUM.test(req.params.jobId)) return reply.code(400).send({ message: 'A job ID is a number, e.g. 6906.' })
    const days = Math.min(60, Math.max(1, Number(req.query.days) || 30))
    try { return await history.job(Number(req.params.jobId), days) } catch (e) { return historyFail(reply, e) }
  })
  app.get<{ Params: { jobId: string; runId: string } }>('/api/step-history/jobs/:jobId/runs/:runId', async (req, reply) => {
    if (!NUM.test(req.params.jobId) || !NUM.test(req.params.runId)) return reply.code(400).send({ message: 'Job and run IDs are numbers.' })
    try { return { calls: await history.run(Number(req.params.jobId), Number(req.params.runId)) } } catch (e) { return historyFail(reply, e) }
  })

  return { app, close: async () => { await app.close(); await fs?.close().catch(() => undefined) }, configError }
}
