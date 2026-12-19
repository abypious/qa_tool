import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../../server/app.ts'
import { sessionKey, signRequest, signSession } from '../../server/auth.ts'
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

describe('access requests', () => {
  let app: ReturnType<typeof buildApp>['app']
  const session = (email: string) => ({ cookie: `qa_session=${encodeURIComponent(signSession(email, sessionKey()))}` })
  const pass = (email: string, name = 'New Person') => ({ cookie: `qa_request=${encodeURIComponent(signRequest({ email, name }, sessionKey()))}` })
  const admin = () => session('admin@team.com')

  beforeAll(async () => {
    process.env.SESSION_SECRET = 'test-secret'
    process.env.ADMIN_EMAILS = 'admin@team.com'
    app = buildApp({ testFs: memFs(), stepHistory: new StepHistory('') }).app
    expect((await app.inject({ method: 'PUT', url: '/api/users', headers: admin(), payload: { email: 'member@team.com', name: 'Member', role: 'member' } })).statusCode).toBe(200)
  })
  afterAll(async () => { delete process.env.SESSION_SECRET; delete process.env.ADMIN_EMAILS; await app.close() })

  it('needs the pass from a Google sign-in; without it nothing can be sent', async () => {
    expect((await app.inject({ url: '/api/access/request' })).json()).toEqual({ pass: false })
    expect((await app.inject({ method: 'POST', url: '/api/access/request', payload: { name: 'X', reason: 'I need it' } })).statusCode).toBe(401)
  })

  it('the pass is not a session: it opens nothing else', async () => {
    const value = signRequest({ email: 'admin@team.com', name: 'Fake' }, sessionKey())
    expect((await app.inject({ url: '/api/sheets', headers: { cookie: `qa_session=${encodeURIComponent(value)}` } })).statusCode).toBe(401)
    expect((await app.inject({ url: '/api/access/requests', headers: pass('admin@team.com') })).statusCode).toBe(401)
  })

  it('checks the name and reason, then saves the request under the signed-in email', async () => {
    const h = pass('new@x.com')
    expect((await app.inject({ url: '/api/access/request', headers: h })).json()).toMatchObject({ pass: true, email: 'new@x.com', name: 'New Person', request: null })
    expect((await app.inject({ method: 'POST', url: '/api/access/request', headers: h, payload: { name: '', reason: 'Testing interfaces' } })).statusCode).toBe(400)
    expect((await app.inject({ method: 'POST', url: '/api/access/request', headers: h, payload: { name: 'New', reason: 'no' } })).statusCode).toBe(400)
    // An email in the body is ignored: it is always the one from the pass.
    const r = await app.inject({ method: 'POST', url: '/api/access/request', headers: h, payload: { name: 'New Person', reason: 'QA for the QK interfaces', email: 'admin@team.com' } })
    expect(r.statusCode).toBe(200)
    expect(r.json()).toMatchObject({ email: 'new@x.com', name: 'New Person', reason: 'QA for the QK interfaces' })
    // Asking again replaces the earlier request.
    await app.inject({ method: 'POST', url: '/api/access/request', headers: h, payload: { name: 'New Person', reason: 'QA for QK and Zentro' } })
    const list = (await app.inject({ url: '/api/access/requests', headers: admin() })).json() as { email: string; reason: string }[]
    expect(list.filter((x) => x.email === 'new@x.com').map((x) => x.reason)).toEqual(['QA for QK and Zentro'])
  })

  it('only admins see and decline requests', async () => {
    expect((await app.inject({ url: '/api/access/requests', headers: session('member@team.com') })).statusCode).toBe(403)
    await app.inject({ method: 'POST', url: '/api/access/request', headers: pass('nope@x.com'), payload: { name: 'Nope', reason: 'Just looking' } })
    expect((await app.inject({ method: 'DELETE', url: '/api/access/requests/nope%40x.com', headers: session('member@team.com') })).statusCode).toBe(403)
    expect((await app.inject({ method: 'DELETE', url: '/api/access/requests/nope%40x.com', headers: admin() })).statusCode).toBe(204)
    expect((await app.inject({ method: 'DELETE', url: '/api/access/requests/nope%40x.com', headers: admin() })).statusCode).toBe(404)
  })

  it('adding the person closes their request, and they cannot ask again', async () => {
    expect((await app.inject({ method: 'PUT', url: '/api/users', headers: admin(), payload: { email: 'new@x.com', name: 'New Person', role: 'member' } })).statusCode).toBe(200)
    const list = (await app.inject({ url: '/api/access/requests', headers: admin() })).json() as { email: string }[]
    expect(list.some((x) => x.email === 'new@x.com')).toBe(false)
    expect((await app.inject({ method: 'POST', url: '/api/access/request', headers: pass('new@x.com'), payload: { name: 'N', reason: 'again please' } })).statusCode).toBe(409)
  })
})
