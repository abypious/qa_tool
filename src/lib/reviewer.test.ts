import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../../server/app.ts'
import { sessionKey, signSession } from '../../server/auth.ts'
import type { RemoteFs } from '../../server/storage/remoteFs.ts'

/** In-memory storage with folders, so the whole API runs without SFTP. */
function memFs(): RemoteFs {
  const files = new Map<string, Buffer>()
  return {
    healthy: true,
    list: async (dir) => {
      const names = new Map<string, boolean>()
      for (const k of files.keys()) if (k.startsWith(`${dir}/`)) { const [n, ...rest] = k.slice(dir.length + 1).split('/'); names.set(n!, rest.length > 0 || names.get(n!) === true) }
      return [...names].map(([name, isDir]) => ({ name, isDir, size: 0 }))
    },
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
  id, client, interfaceName: `Iface_${id}`, date: '01-01-2026', ticketNo: '1', flow: 'API to API', ticketNotes: 'internal notes', drive: { link: 'x' },
  steps: [{ id: 's1', presetId: 'file-read', title: 'File', apiUsed: 'ftpuser01|S3cretPass|sftp.example.com|22|/in|', cases: [{ id: `c-${id}`, tcId: 'TC_BZ_API_001', input: '{"password":"hunter2"}', expected: '', actual: '', remarks: '' }] }],
  evidence: [], createdAt: '2026-01-01', updatedAt: '2026-01-01T00:00:00.000Z',
})

describe('client reviewers', () => {
  let app: ReturnType<typeof buildApp>['app']
  const cookie = (email: string) => ({ cookie: `qa_session=${encodeURIComponent(signSession(email, sessionKey()))}` })
  let admin: { cookie: string }, rev: { cookie: string }

  beforeAll(async () => {
    process.env.SESSION_SECRET = 'test-secret'
    process.env.ADMIN_EMAILS = 'admin@team.com'
    admin = cookie('admin@team.com'); rev = cookie('rev@client.com')
    const fs = memFs()
    await fs.writeReplace('/qa/sheets/sheetjk1/sheet.json', JSON.stringify(sheet('sheetjk1', 'JK Cements')))
    await fs.writeReplace('/qa/sheets/sheetok1/sheet.json', JSON.stringify(sheet('sheetok1', 'Okaya')))
    await fs.writeReplace('/qa/sheets/sheetjk1/images/a.png', 'png')
    await fs.writeReplace('/qa/sheets/sheetok1/images/a.png', 'png')
    await fs.writeReplace('/qa/clients.json', JSON.stringify({ version: 1, me: '', clients: [{ name: 'JK Cements', env: 'Staging', interfaces: [] }, { name: 'Okaya', env: 'New Prod, Old Prod', interfaces: [] }] }))
    app = buildApp({ testFs: fs }).app
    const r = await app.inject({ method: 'PUT', url: '/api/users', headers: admin, payload: { email: 'rev@client.com', name: 'JK Reviewer', role: 'reviewer', clients: ['JK Cements'] } })
    expect(r.statusCode).toBe(200)
  })
  afterAll(async () => { delete process.env.SESSION_SECRET; delete process.env.ADMIN_EMAILS; await app.close() })

  it('needs at least one client for a reviewer', async () => {
    const r = await app.inject({ method: 'PUT', url: '/api/users', headers: admin, payload: { email: 'x@client.com', name: 'X', role: 'reviewer', clients: [] } })
    expect(r.statusCode).toBe(502)
  })

  it('sees only their client’s sheets, without the team’s notes', async () => {
    const me = await app.inject({ url: '/api/auth/me', headers: rev })
    expect(me.json()).toMatchObject({ role: 'reviewer', clients: ['JK Cements'] })
    const list = (await app.inject({ url: '/api/sheets', headers: rev })).json() as Record<string, unknown>[]
    expect(list.map((s) => s.id)).toEqual(['sheetjk1'])
    expect(list[0]!.ticketNotes).toBeUndefined()
    expect(list[0]!.drive).toBeUndefined()
    expect(JSON.stringify(list)).not.toMatch(/S3cretPass|hunter2/)
    const one = await app.inject({ url: '/api/sheets/sheetjk1?images=0', headers: rev })
    expect(one.statusCode).toBe(200)
    expect(one.json().ticketNotes).toBeUndefined()
    expect((await app.inject({ url: '/api/sheets/sheetok1?images=0', headers: rev })).statusCode).toBe(404)
    expect((await app.inject({ url: '/api/sheets/sheetjk1/images/a.png', headers: rev })).statusCode).toBe(200)
    expect((await app.inject({ url: '/api/sheets/sheetok1/images/a.png', headers: rev })).statusCode).toBe(404)
    // The team still sees everything.
    expect(((await app.inject({ url: '/api/sheets', headers: admin })).json() as unknown[]).length).toBe(2)
  })

  it('can be given every client of an environment, plus single clients', async () => {
    const prod = cookie('prod@client.com')
    const add = (b: object) => app.inject({ method: 'PUT', url: '/api/users', headers: admin, payload: { email: 'prod@client.com', name: 'Prod Reviewer', role: 'reviewer', ...b } })
    expect((await add({ envs: ['New Prod'] })).statusCode).toBe(200)
    const ids = async () => ((await app.inject({ url: '/api/sheets', headers: prod })).json() as { id: string }[]).map((s) => s.id).sort()
    expect(await ids()).toEqual(['sheetok1']) // Okaya is in "New Prod, Old Prod"
    expect((await app.inject({ url: '/api/sheets/sheetjk1?images=0', headers: prod })).statusCode).toBe(404)
    expect((await add({ envs: ['New Prod'], clients: ['JK Cements'] })).statusCode).toBe(200)
    expect(await ids()).toEqual(['sheetjk1', 'sheetok1'])
    expect((await add({ envs: ['Old Prod', 'Staging'] })).statusCode).toBe(200)
    expect(await ids()).toEqual(['sheetjk1', 'sheetok1'])
    expect((await app.inject({ url: '/api/auth/me', headers: prod })).json()).toMatchObject({ envs: ['Old Prod', 'Staging'], clients: [] })
    expect((await add({ envs: ['BAT Server'] })).statusCode).toBe(200)
    expect(await ids()).toEqual([])
  })

  it('cannot change anything or see anything else', async () => {
    const body = sheet('sheetjk1', 'JK Cements')
    const refused = [
      { method: 'PUT', url: '/api/sheets/sheetjk1', payload: body },
      { method: 'DELETE', url: '/api/sheets/sheetjk1' },
      { method: 'PUT', url: '/api/sheets/sheetjk1/images/b.png', payload: Buffer.from('x'), headers: { 'content-type': 'application/octet-stream' } },
      { method: 'PUT', url: '/api/exports/a.xlsx', payload: Buffer.from('x'), headers: { 'content-type': 'application/octet-stream' } },
      { method: 'GET', url: '/api/clients' },
      { method: 'PUT', url: '/api/clients', payload: { version: 0, me: '', clients: [] } },
      { method: 'GET', url: '/api/library' },
      { method: 'GET', url: '/api/users' },
      { method: 'PUT', url: '/api/users', payload: { email: 'rev@client.com', name: 'JK Reviewer', role: 'admin' } },
      { method: 'GET', url: '/api/people' },
      { method: 'GET', url: '/api/drive/token' },
      { method: 'GET', url: '/api/health' },
      { method: 'GET', url: '/api/users/admin%40team.com/activity' },
      { method: 'PATCH', url: '/api/comments/x', payload: { resolved: true } },
    ] as const
    for (const r of refused) {
      const res = await app.inject({ method: r.method, url: r.url, payload: 'payload' in r ? r.payload : undefined, headers: { ...rev, ...('headers' in r ? r.headers : {}) } })
      expect([r.method, r.url, res.statusCode]).toEqual([r.method, r.url, 403])
    }
  })

  it('comments on their sheets only; the team replies and resolves', async () => {
    const add = await app.inject({ method: 'POST', url: '/api/comments', headers: rev, payload: { sheetId: 'sheetjk1', caseId: 'c-sheetjk1', text: 'Expected output should mention the date.' } })
    expect(add.statusCode).toBe(200)
    const c = add.json()
    expect(c).toMatchObject({ tcId: 'TC_BZ_API_001', reviewer: true, byName: 'JK Reviewer', client: 'JK Cements', resolved: null })
    expect((await app.inject({ method: 'POST', url: '/api/comments', headers: rev, payload: { sheetId: 'sheetok1', text: 'hi' } })).statusCode).toBe(404)
    const team = await app.inject({ method: 'POST', url: '/api/comments', headers: admin, payload: { sheetId: 'sheetok1', text: 'team note' } })
    expect(team.statusCode).toBe(200)
    // The reviewer sees only the comments on their sheets.
    expect(((await app.inject({ url: '/api/comments', headers: rev })).json() as { id: string }[]).map((x) => x.id)).toEqual([c.id])
    expect(((await app.inject({ url: '/api/comments', headers: admin })).json() as unknown[]).length).toBe(2)
    expect((await app.inject({ method: 'POST', url: `/api/comments/${team.json().id}/replies`, headers: rev, payload: { text: 'x' } })).statusCode).toBe(404)
    // Team answers and resolves; a new answer from the reviewer opens it again.
    expect((await app.inject({ method: 'POST', url: `/api/comments/${c.id}/replies`, headers: admin, payload: { text: 'Fixed in the sheet.' } })).statusCode).toBe(200)
    expect((await app.inject({ method: 'PATCH', url: `/api/comments/${c.id}`, headers: admin, payload: { resolved: true } })).json().resolved).toMatchObject({ by: 'admin@team.com' })
    const again = await app.inject({ method: 'POST', url: `/api/comments/${c.id}/replies`, headers: rev, payload: { text: 'Still missing.' } })
    expect(again.json()).toMatchObject({ resolved: null })
    expect(again.json().replies.map((r: { reviewer: boolean }) => r.reviewer)).toEqual([false, true])
    expect((await app.inject({ method: 'POST', url: '/api/comments', headers: rev, payload: { sheetId: 'sheetjk1', text: '   ' } })).statusCode).toBe(502)
  })
})
