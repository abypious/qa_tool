import { available, presetById } from './library.ts'
import type { Step } from './types.ts'
import { pretty, type OipCall, type OipJob, type OipRole, type OipRun, type OipStep } from './oip.ts'

export * from './oip.ts'


/**
 * OIP step history: every API call a job's steps made, kept in the staging Elasticsearch (VPN only).
 * One record = one call; a run (jobRunId) is one trigger of the job. The server (server/stepHistory.ts)
 * reads it and masks secrets; this file holds what both sides share and the sheet logic.
 */

/** The role of a sheet step, from the library entry it was made from (checks have none). */
export function roleOfStep(step: Pick<Step, 'presetId'>): { role: OipRole; bizom?: boolean } | undefined {
  const p = presetById(step.presetId)
  const group = p?.group
  const id = step.presetId
  const role: OipRole | undefined = group === 'Authentication' ? 'token' : group === 'Source' ? 'source' : group === 'Destination' ? 'destination'
    : id === 'global-variable' ? 'variable' : id === 'graalvm' ? 'script' : undefined
  if (!role) return undefined
  const bizom = id.startsWith('bizom') ? true : id.startsWith('client') ? false : undefined
  return { role, bizom }
}

/**
 * Suggests which OIP step is which sheet step: in the order the job calls them, each OIP step takes the
 * first free sheet step with the same role (token / source / destination), preferring the same side
 * (Bizom or client). OIP steps with no such sheet step stay unmatched, as do sheet checks.
 */
export function matchSteps(steps: Pick<Step, 'id' | 'presetId'>[], oip: Pick<OipStep, 'stepId' | 'order' | 'role' | 'bizom'>[]): Record<string, number> {
  const out: Record<string, number> = {}
  const free = steps.map((s) => ({ id: s.id, r: roleOfStep(s) })).filter((s) => s.r)
  for (const o of [...oip].sort((a, b) => a.order - b.order)) {
    if (o.role === 'unknown') continue
    let best: { id: string; score: number } | undefined
    for (const s of free) {
      if (out[s.id] !== undefined || s.r!.role !== o.role) continue
      const side = s.r!.bizom === undefined || o.bizom === undefined ? 1 : s.r!.bizom === o.bizom ? 2 : 0
      if (!best || side > best.score) best = { id: s.id, score: side }
    }
    if (best) out[best.id] = o.stepId
  }
  return out
}


/** One sheet step worked out from an OIP step (`stepId` undefined for the checks added at the end). */
/** An OIP step as shown on the steps page: its ID, what it does and where it sits in a run (1 = first). */
export interface JobOipStep { stepId: number; label: string; place: number; /** OIP File create: joins the File upload after it in the sheet. */ fileCreate?: boolean }
/** A sheet step; `stepId` is the OIP step it is linked to, `oip` every OIP step it stands for. */
export interface JobStep { presetId: string; stepId?: number; oip?: JobOipStep[] }
export interface JobPlan { steps: JobStep[]; flow: string; notes: string[] }

/** What an OIP step does, in a few words. */
export function oipLabel(o: Pick<OipStep, 'role' | 'kind' | 'fileCreate' | 'varWrite'>): string {
  if (o.role === 'token') return 'Token'
  if (o.role === 'variable') return o.varWrite ? 'Global variable write' : 'Global variable read'
  if (o.role === 'script') return 'GraalVM script'
  const file = o.role === 'source' ? 'File read' : o.fileCreate ? 'File create' : 'File upload'
  const word: Record<OipStep['kind'], string> = { API: o.role === 'source' ? 'Get API' : 'Post API', SFTP: file, DB: o.role === 'source' ? 'DB read' : 'DB write', Report: 'Bizom report', Variable: 'Global variable', Script: 'GraalVM script', '?': 'Not known' }
  return word[o.kind]
}

const flowWord = (k: OipStep['kind']) => (k === 'SFTP' ? 'File' : k === 'DB' ? 'DB' : 'API')

/**
 * The steps and flow from what a job's steps do in step history: one step per OIP step, in the order the job
 * runs them, so each can be checked by its step ID. token → Bizom / Client Token, source → Get API / File Read /
 * DB Read / Bizom Report, destination → Post API / File Write (create and upload) / DB Write, script → GraalVM,
 * global variable read / write → Global Variable; then Mapping (not for reports) and Job Settings.
 * The sheet itself joins some of them, as the QA documents do: see `sheetSteps`.
 * Steps whose role or kind could not be told are left out and named in `notes`.
 */
export function planFromJob(job: Pick<OipJob, 'steps'>): JobPlan {
  const out: JobStep[] = []
  const notes: string[] = []
  const ordered = [...job.steps].sort((a, b) => a.order - b.order)
  let source: OipStep | undefined
  let dest: OipStep | undefined
  let reports = 0
  for (const o of ordered) {
    let id: string | undefined
    if (o.role === 'variable') id = 'global-variable'
    else if (o.role === 'script') id = 'graalvm'
    else if (o.role === 'token') id = o.bizom === false ? 'client-token' : 'bizom-token'
    else if (o.role === 'source') {
      if (o.kind === 'Report') id = reports++ === 0 ? 'bizom-report' : 'bizom-report-s3'
      else if (o.kind === 'API') id = o.bizom === true ? 'bizom-get' : 'client-get'
      else if (o.kind === 'SFTP') id = 'file-read'
      else if (o.kind === 'DB') id = 'source-db'
      if (id) source ??= o
    } else if (o.role === 'destination') {
      if (o.kind === 'API' || o.kind === 'Report') id = o.bizom === false ? 'client-post' : 'bizom-post'
      else if (o.kind === 'SFTP') id = 'file-write'
      else if (o.kind === 'DB') id = 'dest-db'
      if (id) dest = o
    }
    if (id) out.push({ presetId: available(id), stepId: o.stepId, oip: [{ stepId: o.stepId, label: oipLabel(o), place: o.order + 1, ...(o.fileCreate ? { fileCreate: true } : {}) }] })
    else notes.push(`OIP step ${o.stepId} (number ${o.order + 1} in each run) could not be told apart: ${o.why || 'no calls that show what it does'}. Add it by hand if the sheet needs it.`)
  }
  if (!source) notes.push('No step that gets the data (source) was found in the job’s calls.')
  if (!dest) notes.push('No step that sends the data on (destination) was found in the job’s calls.')
  if (source?.kind !== 'Report') out.push({ presetId: available('mapping') })
  out.push({ presetId: available('job') })
  const flow = source && dest ? `${flowWord(source.kind)} to ${flowWord(dest.kind)}` : ''
  return { steps: out, flow, notes }
}

/**
 * The sheet's steps from the steps as listed (one per OIP step), joined the way the QA documents have them:
 *  - an OIP File create and the File Write right after it (the File upload) → one File Write, where the create was;
 *    the upload's step is kept, so the sheet links to the upload. Two uploads stay two steps.
 *  - every Global Variable step (read before the run, write after it) → one Global Variable, where the last was;
 *    the first one's step is kept, so the sheet links to the read
 * `into` says which kept step each listed step went into.
 */
export function sheetSteps<T extends { id: string; presetId: string }>(rows: T[], isCreate: (row: T) => boolean): { steps: T[]; into: Record<string, string> } {
  const into: Record<string, string> = {}
  const out: T[] = []
  const gv = rows.filter((r) => r.presetId === 'global-variable')
  const lastGv = gv[gv.length - 1]
  rows.forEach((r, i) => {
    if (r.presetId === 'global-variable') {
      into[r.id] = gv[0]!.id
      if (r === lastGv) out.push(gv[0]!)
      return
    }
    const before = rows[i - 1]
    if (r.presetId === 'file-write' && before?.presetId === 'file-write' && isCreate(before)) {
      // Joins the File Write just above: this one (the later, the upload) takes its place.
      const kept = into[before.id]!
      for (const k of Object.keys(into)) if (into[k] === kept) into[k] = r.id
      into[r.id] = r.id
      out[out.findIndex((x) => x.id === kept)] = r
      return
    }
    into[r.id] = r.id
    out.push(r)
  })
  return { steps: out, into }
}

const stamp = (ms: number) => {
  const d = new Date(ms)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getDate())}-${p(d.getMonth() + 1)}-${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`
}
export const when = stamp

export interface FillResult { steps: Step[]; filled: number; notes: string[] }

/**
 * Fills a sheet's test cases from one run's calls (the calls come masked from the server):
 *  - positive case: ACTUAL OUTPUT = the response of the step's first successful call;
 *    marked Passed when every call of that step passed (and it had no status yet)
 *  - "payload as per the requirement" case: ACTUAL OUTPUT = the request that was sent
 *  - REMARKS of the positive case: the run and its counts
 *  - API USED: the URL, when the step logs one and the sheet has none
 * Only empty cells are filled, so nothing typed by hand is overwritten.
 */
export function fillFromRun(steps: Step[], match: Record<string, number>, run: Pick<OipRun, 'runId' | 'start'> & Partial<Pick<OipRun, 'steps'>>, calls: OipCall[], opts: { markPassed?: boolean } = {}): FillResult {
  let filled = 0
  const notes: string[] = []
  const next = steps.map((s) => {
    const stepId = match[s.id]
    if (stepId === undefined) return s
    const mine = calls.filter((c) => c.stepId === stepId)
    if (!mine.length) {
      notes.push(`${s.title}: OIP step ${stepId} made no calls in this run`)
      return s
    }
    const ok = mine.filter((c) => c.status === 'SUCCESS')
    // Counts: the run's own totals when known (only the first calls of each step are fetched).
    const counted = run.steps?.find((x) => x.stepId === stepId)
    const total = counted?.calls ?? mine.length
    const passed = counted?.ok ?? ok.length
    const failed = counted?.failed ?? mine.length - ok.length
    const sample = ok[0] ?? mine[0]!
    const r = roleOfStep(s)
    let changed = false
    const set = <K extends keyof Step['cases'][number]>(c: Step['cases'][number], k: K, v: Step['cases'][number][K]) => {
      if (!v || (typeof c[k] === 'string' && (c[k] as string).trim())) return c
      changed = true
      filled++
      return { ...c, [k]: v }
    }
    const positive = s.cases.find((c) => c.testType === 'Positive')
    const cases = s.cases.map((c) => {
      let x = c
      if (c === positive) {
        x = set(x, 'actual', pretty(sample.response) || '(empty response)')
        x = set(x, 'remarks', `OIP run ${run.runId} (${stamp(run.start)}), step ${stepId}: ${total} call${total === 1 ? '' : 's'}, ${passed} passed, ${failed} failed`)
        if (opts.markPassed && !x.status && passed && !failed) { x = { ...x, status: 'Passed' }; changed = true; filled++ }
      } else if (r?.role !== 'token' && /payload is as per/i.test(c.expected)) {
        x = set(x, 'actual', pretty(sample.request))
      }
      return x
    })
    const url = /^https?:\/\/\S+$/.test(sample.request.trim()) ? sample.request.trim() : ''
    const apiUsed = !s.apiUsed.trim() && url ? url : s.apiUsed
    if (apiUsed !== s.apiUsed) { changed = true; filled++ }
    if (failed) notes.push(`${s.title}: ${failed} of ${total} calls failed in this run`)
    return changed ? { ...s, apiUsed, cases } : s
  })
  return { steps: next, filled, notes }
}

/** The run to fill from by default: the latest one where every call passed, else the latest. */
export const bestRun = (runs: OipRun[]): OipRun | undefined => runs.find((r) => r.calls > 0 && r.failed === 0) ?? runs[0]

// ── API (team only; the server answers 503 when step history cannot be reached) ──

export class StepHistoryError extends Error {
  constructor(message: string, readonly code: string) { super(message) }
}

async function get<T>(path: string): Promise<T> {
  let res: Response
  try { res = await fetch(`/api/step-history${path}`) } catch { throw new StepHistoryError('The QA Tool server is not reachable.', 'server') }
  const body = (await res.json().catch(() => null)) as (T & { message?: string; code?: string }) | null
  if (!res.ok) throw new StepHistoryError(body?.message ?? `Server error ${res.status}.`, body?.code ?? String(res.status))
  return body as T
}

export const loadJob = (jobId: number, days = 30) => get<OipJob>(`/jobs/${jobId}?days=${days}`)
export const loadRun = (jobId: number, runId: number) => get<{ calls: OipCall[] }>(`/jobs/${jobId}/runs/${runId}`).then((r) => r.calls)

/** What a slow answer from staging means, by seconds waited (for the loading panels). */
export const NETWORK_HINTS: [number, string][] = [
  [4, 'Step history usually answers within a few seconds; a busy job or a long period takes longer.'],
  [10, 'Still waiting for staging. If the VPN is off, this stops on its own after about 15 seconds.'],
]
