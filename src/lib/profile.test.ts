import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../../server/app.ts'
import { sessionKey, signSession } from '../../server/auth.ts'
import type { RemoteFs } from '../../server/storage/remoteFs.ts'
import { StepHistory } from '../../server/stepHistory.ts'

function memFs(): RemoteFs {
  const files = new Map<string, Buffer>()
  return {
    healthy: true,
    list: async (dir) => [...new Set([...files.keys()].filter((k) => k.startsWith(`${dir}/`)).map((k) => k.slice(dir.length + 1).split('/')[0]!))].map((name) => ({ name, isDir: true, size: 0 })),
    exists: async (p) => (files.has(p) ? 'file' : [...files.keys()].some((k) => k.startsWith(`${p}/`)) ? 'dir' : false),
    mkdirp: async () => undefined,
    read: async (p) => { const f = files.get(p); if (!f) throw new Error('missing'); return f },
    writeNew: async (p, d) => { files.set(p, Buffer.from(d)) },
    writeReplace: async (p, d) => { files.set(p, Buffer.from(d)) },
    remove: async (p) => { files.delete(p) },
    rmdirAll: async (d) => { for (const k of [...files.keys()]) if (k.startsWith(`${d}/`)) files.delete(k) },
    close: async () => undefined,
  }
}

const sheet = (id: string, client: string) => ({
  id, client, interfaceName: `Iface_${id}`, date: '01-01-2026', ticketNo: '1', flow: 'API to API', ticketNotes: '',
  steps: [{ id: 's1', presetId: 'file-read', title: 'File', apiUsed: '', cases: [{ id: `c-${id}`, tcId: 'TC_REQ_001', input: '', expected: '', actual: '', remarks: '' }] }],
  evidence: [], createdAt: '2026-01-01', updatedAt: '2026-01-01T00:00:00.000Z',
})

describe('own profile and deleting your details', () => {
  let app: ReturnType<typeof buildApp>['app']
  let fs: RemoteFs
  const session = (email: string) => ({ cookie: `qa_session=${encodeURIComponent(signSession(email, sessionKey()))}` })
  const admin = () => session('admin@team.com')
  const addUser = (email: string, name: string, role: string, extra: object = {}) =>
    app.inject({ method: 'PUT', url: '/api/users', headers: admin(), payload: { email, name, role, ...extra } })

  beforeAll(async () => {
    process.env.SESSION_SECRET = 'test-secret'
    process.env.ADMIN_EMAILS = 'admin@team.com'
    fs = memFs()
    app = buildApp({ testFs: fs, stepHistory: new StepHistory('') }).app
    expect((await addUser('member@team.com', 'Mia', 'member')).statusCode).toBe(200)
    expect((await addUser('rev@client.com', 'Rita', 'reviewer', { clients: ['Demo Client'] })).statusCode).toBe(200)
    expect((await app.inject({ method: 'PUT', url: '/api/sheets/sheetaa1', headers: admin(), payload: sheet('sheetaa1', 'Demo Client') })).statusCode).toBe(200)
  })
  afterAll(async () => { delete process.env.SESSION_SECRET; delete process.env.ADMIN_EMAILS; await app.close() })

  it('shows you what is kept about you, reviewers too', async () => {
    const r = await app.inject({ url: '/api/me', headers: session('member@team.com') })
    expect(r.statusCode).toBe(200)
    expect(r.json()).toMatchObject({ email: 'member@team.com', name: 'Mia', role: 'member', addedBy: 'admin', fixedAdmin: false, comments: 0 })
    const rv = await app.inject({ url: '/api/me', headers: session('rev@client.com') })
    expect(rv.statusCode).toBe(200)
    expect(rv.json()).toMatchObject({ role: 'reviewer', clients: ['Demo Client'] })
    expect((await app.inject({ url: '/api/me' })).statusCode).toBe(401)
  })

  it('shows activity to admins only, not even your own otherwise', async () => {
    // The admin's own changes (adding people, a sheet) are in their activity.
    expect(((await app.inject({ url: '/api/me', headers: admin() })).json().activity as unknown[]).length).toBeGreaterThan(0)
    expect((await app.inject({ url: '/api/users/admin@team.com/activity', headers: admin() })).statusCode).toBe(200)
    expect((await app.inject({ url: '/api/users/member@team.com/activity', headers: admin() })).statusCode).toBe(200)
    // Members and reviewers: none, their own included.
    for (const who of ['member@team.com', 'rev@client.com']) {
      expect((await app.inject({ url: '/api/me', headers: session(who) })).json().activity).toEqual([])
      expect((await app.inject({ url: `/api/users/${who}/activity`, headers: session(who) })).statusCode).toBe(403)
      expect((await app.inject({ url: '/api/users/admin@team.com/activity', headers: session(who) })).statusCode).toBe(403)
    }
  })

  it('saves your chosen picture (only known ones), shown wherever you appear', async () => {
    const h = session('member@team.com')
    expect((await app.inject({ method: 'PUT', url: '/api/me/avatar', headers: h, payload: { avatar: 'https://evil.example/x.png' } })).statusCode).toBe(400)
    expect((await app.inject({ method: 'PUT', url: '/api/me/avatar', headers: h, payload: { avatar: 'aurora' } })).json()).toEqual({ avatar: 'aurora' })
    expect((await app.inject({ url: '/api/auth/me', headers: h })).json().avatar).toBe('aurora')
    expect(((await app.inject({ url: '/api/people', headers: admin() })).json() as { email: string; avatar?: string }[]).find((p) => p.email === 'member@team.com')?.avatar).toBe('aurora')
    // Reviewers may pick theirs too; an admin from the server settings as well.
    expect((await app.inject({ method: 'PUT', url: '/api/me/avatar', headers: session('rev@client.com'), payload: { avatar: 'waves' } })).statusCode).toBe(200)
    expect((await app.inject({ method: 'PUT', url: '/api/me/avatar', headers: admin(), payload: { avatar: 'planet' } })).statusCode).toBe(200)
    expect((await app.inject({ url: '/api/auth/me', headers: admin() })).json()).toMatchObject({ role: 'admin', avatar: 'planet' })
  })

  it('needs your own email typed to delete, and refuses an admin from the server settings', async () => {
    expect((await app.inject({ method: 'DELETE', url: '/api/me', headers: session('member@team.com'), payload: { confirm: 'someone@else.com' } })).statusCode).toBe(400)
    expect((await app.inject({ method: 'DELETE', url: '/api/me', headers: session('member@team.com'), payload: {} })).statusCode).toBe(400)
    const r = await app.inject({ method: 'DELETE', url: '/api/me', headers: admin(), payload: { confirm: 'admin@team.com' } })
    expect(r.statusCode).toBe(409)
    expect(r.json().message).toMatch(/ADMIN_EMAILS/)
  })

  it('deletes a reviewer: entry, activity and name on comments; signs them out', async () => {
    const rv = session('rev@client.com')
    const c = await app.inject({ method: 'POST', url: '/api/comments', headers: rv, payload: { sheetId: 'sheetaa1', caseId: 'c-sheetaa1', text: 'Please check this' } })
    expect(c.statusCode).toBe(200)
    await app.inject({ method: 'POST', url: `/api/comments/${c.json().id}/replies`, headers: session('member@team.com'), payload: { text: 'Done' } })
    expect((await app.inject({ url: '/api/me', headers: rv })).json().comments).toBe(1)
    const actDir = (await fs.list('/qa/activity')).map((x) => x.name)
    expect(actDir.some((n) => n.startsWith('rev_at_'))).toBe(true)

    const r = await app.inject({ method: 'DELETE', url: '/api/me', headers: rv, payload: { confirm: ' REV@client.com ' } })
    expect(r.statusCode).toBe(200)
    expect(r.json()).toEqual({ deleted: true, notCleaned: [] })
    expect(String(r.headers['set-cookie'])).toMatch(/qa_session=;/)
    // No longer on the list: the old cookie opens nothing.
    expect((await app.inject({ url: '/api/sheets', headers: rv })).statusCode).toBe(401)
    const users = (await app.inject({ url: '/api/users', headers: admin() })).json() as { users: { email: string }[] }
    expect(users.users.map((u) => u.email)).not.toContain('rev@client.com')
    // The comment stays (the thread makes sense) without saying who wrote it; others' replies are untouched.
    const list = (await app.inject({ url: '/api/comments', headers: admin() })).json() as { by: string; byName: string; text: string; replies: { byName: string }[] }[]
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ by: '', byName: 'Former user', text: 'Please check this' })
    expect(list[0]!.replies[0]!.byName).toBe('Mia')
    // Their activity folder is gone; the others' are not.
    const after = (await fs.list('/qa/activity')).map((x) => x.name)
    expect(after.some((n) => n.startsWith('rev_at_'))).toBe(false)
    expect(actDir.filter((n) => !n.startsWith('rev_at_')).every((n) => after.includes(n))).toBe(true)
  })

  it('a member can delete their details; sheets stay', async () => {
    const r = await app.inject({ method: 'DELETE', url: '/api/me', headers: session('member@team.com'), payload: { confirm: 'member@team.com' } })
    expect(r.statusCode).toBe(200)
    expect((await app.inject({ url: '/api/sheets/sheetaa1', headers: admin() })).statusCode).toBe(200)
  })
})

describe('running on a server of your own', () => {
  it('answers /api/ping without sign-in, keeps the rest of the API closed, and leaves other paths to the web app', async () => {
    process.env.SESSION_SECRET = 'test-secret'
    const { app } = buildApp({ testFs: memFs(), stepHistory: new StepHistory('') })
    try {
      const ping = await app.inject({ url: '/api/ping' })
      expect([ping.statusCode, ping.json()]).toEqual([200, { ok: true }])
      expect((await app.inject({ url: '/api/health' })).statusCode).toBe(401) // shows the storage address: signed-in only
      expect((await app.inject({ url: '/api/sheets' })).statusCode).toBe(401)
      expect((await app.inject({ url: '/api/sheets?x=/assets/' })).statusCode).toBe(401)
      // Not an API path: not refused by the sign-in check (the web app's files are served there).
      expect((await app.inject({ url: '/index.html' })).statusCode).toBe(404)
    } finally { delete process.env.SESSION_SECRET; await app.close() }
  })
})
