import { afterEach, describe, expect, it, vi } from 'vitest'
import { StepHistory } from '../../server/stepHistory.ts'
import { stepFromPreset } from './library.ts'
import { bestRun, fillFromRun, guessStep, matchSteps, parseJobRef, planFromJob, sheetSteps, type OipCall, type OipRun, type OipStep } from './stepHistory.ts'

// Synthetic calls shaped like OIP step history (no real data).
const tokenCall = { request: '<User>\n<username>demo_01</username>\n<password>Secr3tPw</password>\n</User>', response: '{"Result":"true","Reason":"","Token":"tok123456","client_secret":"cs98765"}' }
const getCall = { request: 'https://erp.example.com/sap/opu/odata/PRICE_SRV?sap-client=100&from=2026-12-01', response: JSON.stringify({ d: { results: Array.from({ length: 20 }, (_, i) => ({ material: `M${i}`, price: i * 10 })) } }) }
const postCall = { request: '<Warehouseskunits><Warehouseskunit><warehouseERPID>W1</warehouseERPID><skunitERPID>S1</skunitERPID></Warehouseskunit></Warehouseskunits>', response: '{"Result":true,"Reason":"Saved","Response":[]}' }

describe('job links', () => {
  it('reads a job ID or the admin link', () => {
    expect(parseJobRef('6906')).toEqual({ jobId: 6906 })
    expect(parseJobRef(' #6906 ')).toEqual({ jobId: 6906 })
    expect(parseJobRef('http://10.0.0.1:9080/projectagwebadmin/admin/jobDetail/6906/edit?clientId=301&searched=true')).toEqual({ jobId: 6906, clientId: 301 })
    expect(parseJobRef('not a job')).toBeUndefined()
  })
})

describe('what kind of step made a call', () => {
  it('tells token, source and destination calls apart, and Bizom from the client', () => {
    expect(guessStep(tokenCall)).toMatchObject({ role: 'token', bizom: true })
    expect(guessStep(getCall)).toMatchObject({ role: 'source', bizom: false, url: getCall.request })
    expect(guessStep(postCall)).toMatchObject({ role: 'destination', bizom: true })
    expect(guessStep(tokenCall).why).toBe('Sends a username and password, gets a token back')
    expect(guessStep(getCall)).toMatchObject({ kind: 'API', endpoint: 'erp.example.com/sap/opu/odata/PRICE_SRV', why: 'Calls erp.example.com and gets 20 records back' })
    expect(guessStep(postCall).why).toBe('Sends <Warehouseskunits> with 1 record; Bizom answers Result / Reason')
    expect(guessStep({ request: '"SELECT CODE, QTY FROM STOCK_HIST WHERE CODE = \'A\'"', response: '[["A","1"],["A","2"]]' })).toMatchObject({ role: 'source', kind: 'DB', endpoint: 'table STOCK_HIST', why: 'Runs SQL (SELECT on STOCK_HIST) and gets 2 records back' })
    expect(guessStep({ request: '', response: '"Empty file detected. Upload skipped."' })).toMatchObject({ role: 'destination', kind: 'SFTP' })
    expect(guessStep({ request: '', response: '{"result":true,"reason":"Data found","data":{"filenamehash":"x","s3URL":"y"}}' })).toMatchObject({ role: 'source', kind: 'Report', bizom: true })
    expect(guessStep({ request: 'null', response: '"Didn\'t try rest, validation error:No url"' })).toMatchObject({ role: 'unknown', kind: '?' })
    // "BIZOM" in a client URL's path does not make it a Bizom API.
    expect(guessStep({ request: 'https://erp.example.com/odata/ZI_BIZOM_PRICE', response: '{"value":[1,2,3,4,5,6,7,8,9]}' }).bizom).toBe(false)
  })
})

describe('matching OIP steps to sheet steps', () => {
  const sheet = ['bizom-token', 'client-get', 'bizom-post', 'mapping', 'job'].map((id) => stepFromPreset(id))
  const oip = [
    { stepId: 29109, order: 2, role: 'destination' as const, bizom: true },
    { stepId: 29107, order: 0, role: 'token' as const, bizom: true },
    { stepId: 29108, order: 1, role: 'source' as const, bizom: false },
  ]

  it('pairs them by role and order; checks stay unmatched', () => {
    const m = matchSteps(sheet, oip)
    expect(m).toEqual({ [sheet[0]!.id]: 29107, [sheet[1]!.id]: 29108, [sheet[2]!.id]: 29109 })
  })

  it('prefers the same side when two sheet steps share a role', () => {
    const two = ['client-get', 'bizom-get'].map((id) => stepFromPreset(id))
    expect(matchSteps(two, [{ stepId: 1, order: 0, role: 'source', bizom: true }])).toEqual({ [two[1]!.id]: 1 })
  })

  it('leaves an OIP step out when the sheet has no step like it', () => {
    expect(matchSteps([stepFromPreset('bizom-post')], [{ stepId: 5, order: 0, role: 'token', bizom: true }])).toEqual({})
  })
})

describe('filling a sheet from a run', () => {
  const steps = ['bizom-token', 'client-get', 'bizom-post'].map((id) => stepFromPreset(id))
  steps[1]!.apiUsed = ''
  const match = { [steps[0]!.id]: 1, [steps[1]!.id]: 2, [steps[2]!.id]: 3 }
  const run = { runId: 777, start: new Date(2026, 11, 14, 16, 28).getTime() }
  const call = (stepId: number, c: { request: string; response: string }, status = 'SUCCESS'): OipCall => ({ stepId, status, start: run.start, end: run.start, header: '{}', ...c })
  const calls = [call(1, tokenCall), call(2, getCall), call(3, postCall), call(3, { ...postCall, response: '' }, 'FAILURE')]

  it('fills empty cells only, marks passed only when every call passed', () => {
    const typed = steps.map((s, i) => (i === 0 ? { ...s, cases: s.cases.map((c, j) => (j === 0 ? { ...c, actual: 'typed by hand' } : c)) } : s))
    const r = fillFromRun(typed, match, run, calls, { markPassed: true })
    const [tok, get, post] = r.steps
    expect(tok!.cases[0]!.actual).toBe('typed by hand')
    const pos = get!.cases.find((c) => c.testType === 'Positive')!
    expect(pos.actual).toContain('"material": "M0"')
    expect(pos.status).toBe('Passed')
    expect(pos.remarks).toContain('OIP run 777 (14-12-2026 16:28), step 2: 1 call, 1 passed, 0 failed')
    expect(get!.apiUsed).toBe(getCall.request)
    const postPos = post!.cases.find((c) => c.testType === 'Positive')!
    expect(postPos.status).not.toBe('Passed') // one of its two calls failed
    expect(postPos.actual).toContain('Saved')
    expect(post!.cases.find((c) => /payload is as per/i.test(c.expected))!.actual).toContain('<warehouseERPID>W1')
    expect(r.notes).toContain('Post_API: 1 of 2 calls failed in this run')
    expect(r.filled).toBeGreaterThan(4)
  })

  it('takes the counts from the run itself (only the first calls of each step are fetched)', () => {
    const big = { ...run, steps: [{ stepId: 2, calls: 2500, ok: 2500, failed: 0 }, { stepId: 3, calls: 2500, ok: 2499, failed: 1 }] }
    const r = fillFromRun(steps, match, big, calls, { markPassed: true })
    expect(r.steps[1]!.cases.find((c) => c.testType === 'Positive')!.remarks).toContain('step 2: 2500 calls, 2500 passed, 0 failed')
    expect(r.notes).toContain('Post_API: 1 of 2500 calls failed in this run')
  })

  it('counts a case marked Passed as filled', () => {
    const done = steps.map((s) => ({ ...s, apiUsed: 'x', cases: s.cases.map((c) => ({ ...c, actual: 'a', remarks: 'r' })) }))
    const r = fillFromRun(done, match, run, calls, { markPassed: true })
    expect(r.filled).toBeGreaterThan(0)
  })

  it('picks the latest run where everything passed', () => {
    const runs = [{ runId: 3, failed: 2, calls: 5 }, { runId: 2, failed: 0, calls: 5 }, { runId: 1, failed: 0, calls: 5 }] as OipRun[]
    expect(bestRun(runs)?.runId).toBe(2)
  })
})

describe('reading step history', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('summarises a job and masks every call it hands out', async () => {
    const hit = (s: object) => ({ hits: { hits: [{ _source: s }] } })
    const agg = {
      aggregations: {
        clients: { buckets: [{ key: 301, doc_count: 3 }] },
        steps: { buckets: [
          { key: 11, doc_count: 1, st: { buckets: [{ key: 'SUCCESS', doc_count: 1 }] }, runs: { value: 1 }, good: { hit: hit(tokenCall) }, any: hit(tokenCall) },
          { key: 12, doc_count: 2, st: { buckets: [{ key: 'SUCCESS', doc_count: 1 }, { key: 'FAILURE', doc_count: 1 }] }, runs: { value: 1 }, good: { hit: hit(postCall) }, any: hit(postCall) },
        ] },
        runs: { buckets: [{ key: 900, doc_count: 3, first: { value: 1000 }, last: { value: 2000 }, st: { buckets: [{ key: 'SUCCESS', doc_count: 2 }] }, steps: { buckets: [
          { key: 12, doc_count: 2, first: { value: 1500 }, st: { buckets: [{ key: 'SUCCESS', doc_count: 1 }] } },
          { key: 11, doc_count: 1, first: { value: 1000 }, st: { buckets: [{ key: 'SUCCESS', doc_count: 1 }] } },
        ] } }] },
      },
    }
    const calls = { aggregations: { steps: { buckets: [{ key: 11, first: { hits: { hits: [{ _source: { stepId: 11, jobRunId: 900, stepHistoryStatus: 'SUCCESS', creationDate: 1000, lastUpdateDate: 1001, header: '{"Content-Type":["application/json"],"Authorization":["Basic dXNlcjpwYXNz"]}', ...tokenCall } }] } } }] } } }
    const sent: string[] = []
    vi.stubGlobal('fetch', async (url: string, init: { body: string }) => {
      sent.push(`${url} ${init.body}`)
      return new Response(JSON.stringify(init.body.includes('{"term":{"jobRunId":900}}') ? calls : agg), { status: 200 })
    })
    const h = new StepHistory('https://es.example.com')
    const job = await h.job(6906, 7)
    expect(sent[0]).toContain('https://es.example.com/step_history/_search')
    expect(sent[0]).toContain('"jobId":6906')
    expect(job.clientIds).toEqual([301])
    expect(job.steps.map((s) => [s.stepId, s.order, s.role])).toEqual([[11, 0, 'token'], [12, 1, 'destination']])
    expect(job.runs[0]).toMatchObject({ runId: 900, calls: 3, ok: 2, failed: 1 })
    expect(job.runs[0]!.steps.map((s) => s.stepId)).toEqual([11, 12])
    const got = await h.run(6906, 900)
    expect(got.map((c) => c.stepId)).toEqual([11])
    const out = JSON.stringify([job, got])
    expect(out).not.toMatch(/Secr3tPw|tok123456|cs98765|dXNlcjpwYXNz/)
  })

  it('says plainly when it cannot be reached', async () => {
    vi.stubGlobal('fetch', async () => { throw new TypeError('fetch failed') })
    await expect(new StepHistory('https://es.example.com').job(1, 7)).rejects.toMatchObject({ code: 'unreachable' })
    await expect(new StepHistory('').job(1, 7)).rejects.toMatchObject({ code: 'not-configured' })
  })
})

describe('sheet steps and flow from a job', () => {
  const os = (stepId: number, order: number, role: OipStep['role'], kind: OipStep['kind'], bizom?: boolean): OipStep =>
    ({ stepId, order, role, kind, bizom, calls: 1, ok: 1, failed: 0, runs: 1, why: 'test' })

  it('API to API: token, client get, Bizom post, then mapping and job settings', () => {
    const p = planFromJob({ steps: [os(12, 2, 'destination', 'API', true), os(10, 0, 'token', 'API', true), os(11, 1, 'source', 'API', false)] })
    expect(p.flow).toBe('API to API')
    expect(p.steps.map(({ presetId, stepId }) => ({ presetId, stepId }))).toEqual([
      { presetId: 'bizom-token', stepId: 10 }, { presetId: 'client-get', stepId: 11 }, { presetId: 'bizom-post', stepId: 12 },
      { presetId: 'mapping', stepId: undefined }, { presetId: 'job', stepId: undefined },
    ])
    expect(p.steps[1]!.oip).toEqual([{ stepId: 11, label: 'Get API', place: 2 }])
    expect(p.notes).toEqual([])
  })

  it('File to API and API to DB', () => {
    expect(planFromJob({ steps: [os(1, 0, 'source', 'SFTP'), os(2, 1, 'token', 'API', true), os(3, 2, 'destination', 'API', true)] }).flow).toBe('File to API')
    const db = planFromJob({ steps: [os(1, 0, 'token', 'API', true), os(2, 1, 'source', 'API', true), os(3, 2, 'destination', 'DB')] })
    expect(db.flow).toBe('API to DB')
    expect(db.steps.map((s) => s.presetId)).toEqual(['bizom-token', 'bizom-get', 'dest-db', 'mapping', 'job'])
  })

  it('a Bizom report: report and S3 steps, no mapping', () => {
    const p = planFromJob({ steps: [os(1, 0, 'token', 'API', true), os(2, 1, 'source', 'Report', true), os(3, 2, 'source', 'Report', true), os(4, 3, 'destination', 'SFTP')] })
    expect(p.flow).toBe('API to File')
    expect(p.steps.map((s) => s.presetId)).toEqual(['bizom-token', 'bizom-report', 'bizom-report-s3', 'file-write', 'job'])
  })

  it('API to File with global variables and a GraalVM script: read and save become one step, create and upload two', () => {
    // Calls shaped like a real job's step history (made-up values).
    const calls = [
      tokenCall,
      { request: '["DemoLastRunKey"]', response: '["2026-12-01 00R00R00"]' },
      { request: 'https://api.example-bizom.in/orders/list/?fromdate=2026-12-01', response: '{"Result":"true","Reason":"","Orders":[]}' },
      { request: 'com.example.contracts.ObjectHolder@6017a826', response: '[]' },
      { request: 'Orders.csv Merged Successfully', response: '"Orders.csv Merged Successfully"' },
      { request: 'Orders_20261216.csv Uploaded Successfully', response: '"Orders_20261216.csv Uploaded Successfully"' },
      { request: '{"DemoLastRunKey":" 2026-12-14 17R36R29"}', response: '[" 2026-12-14 17R36R29"]' },
    ]
    const guesses = calls.map(guessStep)
    expect(guesses.map((g) => [g.role, g.kind])).toEqual([
      ['token', 'API'], ['variable', 'Variable'], ['source', 'API'], ['script', 'Script'], ['destination', 'SFTP'], ['destination', 'SFTP'], ['variable', 'Variable'],
    ])
    expect(guesses[4]!.fileCreate).toBe(true)
    expect(guesses[5]!.fileCreate).toBeUndefined()
    expect(guesses[1]!.why).toBe('Reads global variable DemoLastRunKey')
    expect(guesses[6]!.why).toBe('Saves global variable DemoLastRunKey')
    const p = planFromJob({ steps: guesses.map((g, i) => ({ ...os(100 + i, i, g.role, g.kind, g.bizom), ...(g.fileCreate ? { fileCreate: true } : {}), ...(g.varWrite ? { varWrite: true } : {}) })) })
    expect(p.flow).toBe('API to File')
    // Listed: every OIP step with its ID, in run order.
    expect(p.steps.map((s) => `${s.presetId} ${s.oip?.map((o) => `${o.label} ${o.stepId}`).join('') ?? ''}`.trim())).toEqual([
      'bizom-token Token 100', 'global-variable Global variable read 101', 'bizom-get Get API 102', 'graalvm GraalVM script 103',
      'file-write File create 104', 'file-write File upload 105', 'global-variable Global variable write 106', 'mapping', 'job',
    ])
    // The sheet: one File Write (the upload's) and one Global Variable (the read's) at the end, as in the QA documents.
    const rows = p.steps.map((s, i) => ({ id: `r${i}`, presetId: s.presetId, create: !!s.oip?.[0]?.fileCreate }))
    const sheet = sheetSteps(rows, (r) => r.create)
    expect(sheet.steps.map((r) => `${r.presetId}@${r.id}`)).toEqual(['bizom-token@r0', 'bizom-get@r2', 'graalvm@r3', 'file-write@r5', 'global-variable@r1', 'mapping@r7', 'job@r8'])
    expect(sheet.into).toMatchObject({ r4: 'r5', r5: 'r5', r1: 'r1', r6: 'r1' })
    // Two uploads (two files) stay two steps.
    expect(sheetSteps([{ id: 'a', presetId: 'file-write' }, { id: 'b', presetId: 'file-write' }], () => false).steps.map((r) => r.id)).toEqual(['a', 'b'])
    expect(p.notes).toEqual([])
  })

  it('names the steps it could not tell, and a missing source or destination', () => {
    const p = planFromJob({ steps: [os(1, 0, 'token', 'API', true), os(2, 1, 'unknown', '?')] })
    expect(p.flow).toBe('')
    expect(p.steps.map((s) => s.presetId)).toEqual(['bizom-token', 'mapping', 'job'])
    expect(p.notes.join(' ')).toMatch(/OIP step 2 .*could not be told apart/)
    expect(p.notes.join(' ')).toMatch(/source/)
    expect(p.notes.join(' ')).toMatch(/destination/)
  })
})
