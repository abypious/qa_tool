import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowRight, ChevronDown, ChevronRight, Link2Off, Loader2, Search, WifiOff } from 'lucide-react'
import { Button, cx, inputCls, nextFrame, Skeleton, WaitPanel, type Wait } from './ui.tsx'
import { PresetIcon } from './PresetIcon.tsx'
import { presetById } from '../lib/library.ts'
import { NETWORK_HINTS, bestRun, fillFromRun, loadJob, loadRun, matchSteps, parseJobRef, pretty, roleOfStep, StepHistoryError, when, type FillResult, type OipCall, type OipJob, type OipKind, type OipLink, type OipRole, type OipRun, type OipStep } from '../lib/stepHistory.ts'
import type { Step } from '../lib/types.ts'

const ROLE: Record<OipRole, string> = { token: 'Login / token', source: 'Source (gets data)', destination: 'Destination (sends data)', variable: 'Global variable', script: 'Script (GraalVM)', unknown: 'Not sure' }
const KIND: Record<OipKind, { label: string; cls: string }> = {
  API: { label: 'API', cls: 'bg-[#e8f0fe] text-[#0b57d0]' },
  SFTP: { label: 'SFTP file', cls: 'bg-[#fef7e0] text-[#8d5c00]' },
  DB: { label: 'Database', cls: 'bg-[#e6f4ea] text-[#137333]' },
  Report: { label: 'Bizom report', cls: 'bg-[#f3e8fd] text-[#8430ce]' },
  Variable: { label: 'Global variable', cls: 'bg-[#e4f7fb] text-[#007b83]' },
  Script: { label: 'GraalVM', cls: 'bg-[#e4f7fb] text-[#007b83]' },
  '?': { label: 'Unknown', cls: 'bg-pill text-muted' },
}
const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`
const side = (b?: boolean) => (b === true ? 'Bizom' : b === false ? 'Client' : '')
const secs = (ms: number) => (ms < 1000 ? `${ms} ms` : ms < 60000 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 60000)} min`)
const DAYS = [[1, 'Last 24 hours'], [7, 'Last 7 days'], [30, 'Last 30 days'], [60, 'Last 60 days']] as const
const runWait = (r: OipRun, then: { label: string; detail?: string }[] = []): Wait => ({
  title: `Getting run ${r.runId}`,
  stages: [{ label: `Get the ${r.calls} call${r.calls === 1 ? '' : 's'} of run ${r.runId} (${when(r.start)})`, detail: 'Requests and responses, with passwords and tokens masked' }, ...then],
  at: 0, hints: NETWORK_HINTS,
})

export interface RunChoice { run: OipRun; markPassed: boolean }

/**
 * What the panel had, per sheet (or the new-sheet wizard), so closing and reopening it – or a stray
 * click – does not lose the lookup, the chosen run or the calls already fetched. A lookup still
 * running when the panel closes finishes into here.
 */
interface Kept { ref: string; days: number; job?: OipJob; runId?: number; open?: number; showAll: boolean; fillOn: boolean; markPassed: boolean; calls: Map<number, OipCall[]>; pending?: Promise<void>; wait?: Wait; error?: { message: string; code: string } }
const kept = new Map<string, Kept>()
/** Starts the panel afresh (a new sheet being made). */
export const forgetHistory = (key: string) => { kept.delete(key) }
/** Starts the panel on a job already read elsewhere (the new-sheet wizard), so it is not read again. */
export const rememberJob = (key: string, job: OipJob, ref: string, days: number) => {
  kept.set(key, { ref, days, job, runId: bestRun(job.runs)?.runId, showAll: false, fillOn: true, markPassed: true, calls: new Map() })
}

/**
 * OIP step history for one sheet: paste the job (ID or admin link), see which OIP step is which sheet
 * step (suggested, changeable), browse runs and their calls, and fill the test cases from a run.
 *  - wizard: used while creating a sheet; the chosen run is filled in when the sheet is created
 *  - sheet:  on an existing sheet; fills right away, and single calls can be put into a case
 */
export function StepHistoryPanel({ steps, link, onLink, mode, onFill, onUseCall, onRunChoice, sheetId, lockJob }: {
  steps: Step[]
  link?: OipLink
  onLink: (l: OipLink | undefined) => void
  mode: 'wizard' | 'sheet'
  onFill?: (r: FillResult, run: OipRun) => void
  onUseCall?: (caseId: string, text: string) => void
  onRunChoice?: (c: RunChoice | undefined) => void
  /** Sheet mode: which sheet, so the panel keeps its state per sheet when closed and reopened. */
  sheetId?: string
  /** The job was chosen before (new-sheet wizard): no box to look up another one, no unlink. */
  lockJob?: boolean
}) {
  const key = mode === 'wizard' ? 'wizard' : (sheetId ?? 'sheet')
  const mem = useMemo(() => {
    let k = kept.get(key)
    // Another job linked since: start from that one.
    if (k && link && k.job && k.job.jobId !== link.jobId && !k.pending) k = undefined
    if (!k) { k = { ref: link ? String(link.jobId) : '', days: 30, showAll: false, fillOn: true, markPassed: true, calls: new Map() }; kept.set(key, k) }
    return k
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  const [ref, setRef] = useState(mem.ref)
  const [days, setDays] = useState(mem.days)
  const [job, setJob] = useState<OipJob | undefined>(mem.job)
  const [loading, setLoading] = useState<Wait | undefined>(mem.pending ? mem.wait : undefined)
  const [fillWait, setFillWait] = useState<Wait>()
  const [error, setError] = useState<{ message: string; code: string } | undefined>(mem.error)
  const [runId, setRunId] = useState<number | undefined>(mem.runId)
  const [open, setOpen] = useState<number | undefined>(mem.open)
  const [showAll, setShowAll] = useState(mem.showAll)
  const [fillOn, setFillOn] = useState(mem.fillOn)
  const [markPassed, setMarkPassed] = useState(mem.markPassed)
  const [done, setDone] = useState<string>()
  const calls = useRef(mem.calls)
  useEffect(() => { Object.assign(mem, { ref, days, runId, open, showAll, fillOn, markPassed, error }) }, [mem, ref, days, runId, open, showAll, fillOn, markPassed, error])
  const alive = useRef(true)
  // Set again on every mount: React's development mode mounts twice, and a stale false would hide every result.
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const [, bump] = useState(0)
  const linkRef = useRef(link)
  linkRef.current = link

  const lookup = async (text = ref, d = days) => {
    const parsed = parseJobRef(text)
    if (!parsed) { setError({ message: 'Paste a job ID (e.g. 6906) or the job’s admin link (…/jobDetail/6906/edit?clientId=301).', code: 'input' }); return }
    const label = DAYS.find(([x]) => x === d)?.[1].toLowerCase() ?? `last ${d} days`
    const wait: Wait = {
      title: `Looking up OIP job ${parsed.jobId}`,
      stages: [
        { label: `Read job ${parsed.jobId}’s calls of the ${label} from step history`, detail: 'Staging Elasticsearch, over the VPN: which steps ran, how often, and a sample call of each' },
        { label: 'Work out what each OIP step does', detail: 'API, SFTP, database or report; Bizom or client; login, source or destination' },
        { label: steps.length ? 'Match the OIP steps to this sheet’s steps' : 'Suggest which OIP step is which sheet step' },
      ],
      at: 0, hints: NETWORK_HINTS,
    }
    // State goes to the panel while it is open, and always to `mem`, so a closed panel finds it on reopening.
    const show = (w: Wait | undefined) => { mem.wait = w; if (alive.current) setLoading(w) }
    show(wait); setError(undefined); setDone(undefined); mem.error = undefined
    let finish!: () => void
    mem.pending = new Promise<void>((r) => { finish = r })
    try {
      const j = await loadJob(parsed.jobId, d)
      show({ ...wait, at: 1 }); await nextFrame()
      show({ ...wait, at: 2 }); await nextFrame()
      // Another job than before: nothing of the old one (its calls, the open run) carries over.
      if (mem.job && mem.job.jobId !== j.jobId) { calls.current.clear(); mem.open = undefined; if (alive.current) setOpen(undefined) }
      mem.job = j
      if (alive.current) setJob(j)
      const prev = linkRef.current
      const ids = new Set(j.steps.map((s) => s.stepId))
      const kept = prev?.jobId === j.jobId ? Object.fromEntries(Object.entries(prev.match).filter(([sid, oid]) => steps.some((s) => s.id === sid) && ids.has(oid))) : {}
      const match = Object.keys(kept).length ? kept : matchSteps(steps, j.steps)
      const clientId = parsed.clientId ?? (prev?.jobId === j.jobId ? prev.clientId : undefined) ?? j.clientIds[0]
      onLink({ jobId: j.jobId, ...(clientId !== undefined ? { clientId } : {}), match })
      mem.runId = bestRun(j.runs)?.runId
      if (alive.current) setRunId(mem.runId)
    } catch (e) {
      mem.job = undefined
      mem.error = { message: (e as Error).message, code: e instanceof StepHistoryError ? e.code : 'failed' }
      if (alive.current) { setJob(undefined); setError(mem.error) }
    } finally { mem.pending = undefined; show(undefined); finish() }
  }

  // Reopened while a lookup was still running: show it, and its result when it comes.
  // A sheet that already has its job, not looked up yet: look it up straight away.
  useEffect(() => {
    if (mem.pending) {
      void mem.pending.then(() => { if (!alive.current) return; setLoading(undefined); setJob(mem.job); setRunId(mem.runId); setError(mem.error) })
      return
    }
    // Only when the box still holds that job: if another ID was typed (and its lookup failed), keep that
    // in front of the person instead of quietly fetching the linked job again.
    const typed = parseJobRef(mem.ref)?.jobId
    if (link && !mem.job && (!mem.ref.trim() || typed === link.jobId)) void lookup(String(link.jobId))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  /** Wrong job: the sheet forgets it, and the panel starts again from an empty box. */
  const unlink = () => {
    onLink(undefined)
    calls.current.clear()
    Object.assign(mem, { job: undefined, runId: undefined, open: undefined, error: undefined, ref: '' })
    setJob(undefined); setRunId(undefined); setOpen(undefined); setError(undefined); setDone(undefined); setRef('')
    requestAnimationFrame(() => document.getElementById('oip-job-ref')?.focus())
  }

  const run = job?.runs.find((r) => r.runId === runId)
  useEffect(() => { if (mode === 'wizard') onRunChoice?.(run && fillOn ? { run, markPassed } : undefined) }, [run, fillOn, markPassed, mode]) // eslint-disable-line react-hooks/exhaustive-deps

  const match = link?.match ?? {}
  const sheetOf = useMemo(() => { const m = new Map<number, Step>(); for (const s of steps) if (match[s.id] !== undefined) m.set(match[s.id]!, s); return m }, [steps, match])
  const setMatch = (stepId: number, sheetStepId: string) => {
    if (!link) return
    const next = Object.fromEntries(Object.entries(link.match).filter(([sid, oid]) => oid !== stepId && sid !== sheetStepId))
    if (sheetStepId) next[sheetStepId] = stepId
    onLink({ ...link, match: next })
  }
  const candidates = steps.filter((s) => roleOfStep(s))
  const unmatched = candidates.filter((s) => match[s.id] === undefined)

  const loadCalls = async (r: OipRun) => {
    if (!calls.current.has(r.runId)) { calls.current.set(r.runId, await loadRun(job!.jobId, r.runId)); bump((n) => n + 1) }
    return calls.current.get(r.runId)!
  }
  const toggle = async (r: OipRun) => {
    if (open === r.runId) { setOpen(undefined); return }
    setOpen(r.runId)
    try { await loadCalls(r) } catch (e) { setError({ message: (e as Error).message, code: e instanceof StepHistoryError ? e.code : 'failed' }) }
  }
  const fill = async () => {
    if (!run || !link) return
    const fillStage = [{ label: 'Fill the empty cells of the matched steps', detail: 'ACTUAL OUTPUT, REMARKS and the API used; cells with text are left alone' }]
    const w = runWait(run, fillStage)
    const cached = calls.current.has(run.runId)
    setFillWait({ ...w, title: `Filling from run ${run.runId}`, at: cached ? 1 : 0 }); setDone(undefined)
    try {
      const got = await loadCalls(run)
      setFillWait({ ...w, title: `Filling from run ${run.runId}`, at: 1 }); await nextFrame()
      const r = fillFromRun(steps, link.match, run, got, { markPassed })
      onFill?.(r, run)
      setDone(r.filled ? `Filled ${r.filled} empty cell${r.filled === 1 ? '' : 's'} from run ${run.runId}.${r.notes.length ? ` ${r.notes.join('. ')}.` : ''}` : `Nothing to fill: the matched cells already have text.${r.notes.length ? ` ${r.notes.join('. ')}.` : ''}`)
    } catch (e) { setError({ message: (e as Error).message, code: e instanceof StepHistoryError ? e.code : 'failed' }) } finally { setFillWait(undefined) }
  }

  const runs = job ? (showAll ? job.runs : job.runs.slice(0, 8)) : []
  return (
    <div className="space-y-4">
      {!lockJob && <div>
        <div className="mb-1.5 text-sm font-medium">OIP job</div>
        <div className="flex gap-2">
          <input id="oip-job-ref" aria-label="OIP job" className={inputCls} value={ref} onChange={(e) => setRef(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && lookup()} placeholder="6906  or  http://…/admin/jobDetail/6906/edit?clientId=301" />
          <select className="h-10 shrink-0 rounded-lg border border-line bg-white px-2 text-sm" value={days} onChange={(e) => { const d = Number(e.target.value); setDays(d); if (job) void lookup(ref, d) }}>
            {DAYS.map(([d, l]) => <option key={d} value={d}>{l}</option>)}
          </select>
          <Button variant="tonal" className="shrink-0 whitespace-nowrap" disabled={!!loading || !ref.trim()} onClick={() => lookup()} icon={loading ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />}>Look up</Button>
        </div>
        {link && !loading && (!job || job.jobId !== link.jobId) && (
          <p className="mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-part-soft/70 px-3 py-2 text-sm">
            <span className="flex-1">This {mode === 'wizard' ? 'new sheet' : 'sheet'} is still linked to job {link.jobId}.{error ? ' The lookup above did not finish, so that link was kept.' : ''}</span>
            <button onClick={() => { setRef(String(link.jobId)); void lookup(String(link.jobId)) }} className="rounded-full px-3 py-1 text-xs font-medium text-primary hover:bg-hover">Show job {link.jobId}</button>
            <button onClick={unlink} className="flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium text-fail hover:bg-fail-soft"><Link2Off size={14} /> Unlink job {link.jobId}</button>
          </p>
        )}
      </div>}

      {error && (
        <div className={cx('flex items-start gap-2 rounded-2xl p-3 text-sm', error.code === 'unreachable' || error.code === 'not-configured' ? 'bg-part-soft/70' : 'bg-fail-soft text-fail')}>
          {error.code === 'unreachable' || error.code === 'not-configured' ? <WifiOff size={18} className="mt-0.5 shrink-0 text-part" /> : <AlertTriangle size={18} className="mt-0.5 shrink-0" />}
          <span>{error.message}</span>
        </div>
      )}

      {loading && (
        <WaitPanel wait={loading}>
          <div className="space-y-2" aria-hidden>
            <div className="text-xs text-faint">Which OIP step is which sheet step</div>
            {[0, 1, 2].map((i) => <div key={i} className="flex items-center gap-3 rounded-xl bg-canvas p-3"><Skeleton className="h-6 w-14 rounded-full" /><Skeleton className="h-4" style={{ width: `${40 - i * 6}%` }} /><Skeleton className="ml-auto h-8 w-48" /></div>)}
            <div className="pt-1 text-xs text-faint">Runs</div>
            {[0, 1].map((i) => <div key={i} className="flex items-center gap-3 px-1"><Skeleton className="h-4 w-4 rounded-full" /><Skeleton className="h-4 w-32" /><Skeleton className="h-5 w-20 rounded-full" /><Skeleton className="h-5 w-20 rounded-full" /></div>)}
          </div>
        </WaitPanel>
      )}

      {job && !loading && (job.steps.length === 0 ? (
        <p className="rounded-2xl bg-canvas p-4 text-sm text-muted">Job {job.jobId} made no calls in this period.</p>
      ) : (<>
        <div>
          <div className="mb-1.5 flex items-baseline gap-2">
            <span className="text-sm font-medium">Which OIP step is which sheet step</span>
            <span className="text-xs text-muted">Job {job.jobId}{job.clientIds.length ? ` · client ${job.clientIds.join(', ')}` : ''}</span>
            {!lockJob && <button onClick={unlink} title={`Wrong job? Remove job ${job.jobId} from this ${mode === 'wizard' ? 'new sheet' : 'sheet'} and type another`} className="ml-auto flex shrink-0 items-center gap-1 rounded-full border border-fail/30 bg-fail-soft px-3 py-1 text-xs font-medium text-fail hover:border-fail">
              <Link2Off size={14} /> Wrong job? Unlink
            </button>}
          </div>
          <div className="space-y-2">
            {job.steps.map((s, i) => <OipStepCard key={s.stepId} step={s} place={i} steps={steps} chosen={sheetOf.get(s.stepId)} onChoose={(id) => setMatch(s.stepId, id)} />)}
          </div>
          {unmatched.length > 0 && <p className="mt-1.5 text-xs text-part">No OIP step for: {unmatched.map((s) => s.title).join(', ')}</p>}
        </div>

        <div>
          <div className="mb-1.5 flex items-baseline gap-2">
            <span className="text-sm font-medium">Runs</span>
            <span className="text-xs text-muted">{job.runs.length} in this period, newest first</span>
          </div>
          <div className="overflow-hidden rounded-2xl border border-line">
            {runs.map((r) => (
              <div key={r.runId} className="border-b border-line last:border-0">
                <div className={cx('flex items-center gap-3 px-3 py-2 text-sm', r.runId === runId && 'bg-primary-soft/40')}>
                  <input type="radio" name="oip-run" checked={r.runId === runId} onChange={() => setRunId(r.runId)} aria-label={`Use run ${r.runId}`} />
                  <div className="w-36 shrink-0">
                    <div>{when(r.start)}</div>
                    <div className="text-xs text-faint">run {r.runId} · {secs(r.end - r.start)}</div>
                  </div>
                  <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
                    {r.steps.map((s) => {
                      const st = sheetOf.get(s.stepId)
                      return (
                        <span key={s.stepId} className={cx('rounded-full px-2 py-0.5 text-xs', s.failed ? 'bg-fail-soft text-fail' : 'bg-pass-soft text-pass')} title={`OIP step ${s.stepId}: ${s.ok} passed, ${s.failed} failed`}>
                          {st?.title ?? s.stepId} {s.failed ? `${s.ok}/${s.calls}` : `✓${s.calls > 1 ? ` ${s.calls}` : ''}`}
                        </span>
                      )
                    })}
                  </div>
                  <Button variant="text" className="h-8 px-2" onClick={() => toggle(r)} icon={open === r.runId ? <ChevronDown size={16} /> : <ChevronRight size={16} />}>Calls</Button>
                </div>
                {open === r.runId && <Calls run={r} calls={calls.current.get(r.runId)} steps={steps} sheetOf={sheetOf} onUse={mode === 'sheet' ? onUseCall : undefined} />}
              </div>
            ))}
          </div>
          {job.runs.length > 8 && !showAll && <Button className="mt-1" onClick={() => setShowAll(true)}>Show all {job.runs.length} runs</Button>}
        </div>

        {run && (
          <div className="rounded-2xl bg-canvas p-3 text-sm">
            {mode === 'wizard' ? (
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-1" checked={fillOn} onChange={(e) => setFillOn(e.target.checked)} />
                <span>Fill the test cases from run {run.runId} ({when(run.start)}) when the sheet is created</span>
              </label>
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                <span className="flex-1">Fill empty cells from run {run.runId} ({when(run.start)})</span>
                <Button variant="primary" disabled={!!fillWait || !Object.keys(match).length} onClick={fill} icon={fillWait ? <Loader2 size={16} className="animate-spin" /> : undefined}>Fill from this run</Button>
              </div>
            )}
            <label className="mt-2 flex items-center gap-2 text-xs text-muted">
              <input type="checkbox" checked={markPassed} onChange={(e) => setMarkPassed(e.target.checked)} disabled={mode === 'wizard' && !fillOn} />
              Mark a positive case Passed when every call of its step passed in that run
            </label>
            {fillWait && <div className="mt-2"><WaitPanel wait={fillWait} compact /></div>}
            {done && <p className="mt-2 text-sm text-pass">{done}</p>}
          </div>
        )}

      </>))}
    </div>
  )
}

function Calls({ run, calls, steps, sheetOf, onUse }: { run: OipRun; calls?: OipCall[]; steps: Step[]; sheetOf: Map<number, Step>; onUse?: (caseId: string, text: string) => void }) {
  const [openCall, setOpenCall] = useState<number>()
  if (!calls) return <div className="bg-canvas/60 px-3 py-2"><WaitPanel wait={runWait(run)} compact><div className="space-y-1" aria-hidden>{Array.from({ length: Math.min(run.calls, 3) }, (_, i) => <Skeleton key={i} className="h-8 rounded-xl" />)}</div></WaitPanel></div>
  if (!calls.length) return <p className="px-10 pb-3 text-sm text-muted">No calls recorded.</p>
  return (
    <div className="space-y-1 bg-canvas/60 px-3 py-2">
      {calls.map((c, i) => {
        const st = sheetOf.get(c.stepId)
        const ok = c.status === 'SUCCESS'
        const cases = st?.cases ?? steps.flatMap((s) => s.cases)
        return (
          <div key={i} className="rounded-xl bg-white">
            <button className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm" onClick={() => setOpenCall(openCall === i ? undefined : i)}>
              {openCall === i ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              {st && <PresetIcon id={st.presetId} size="sm" />}
              <span className="w-40 truncate">{st?.title ?? `OIP step ${c.stepId}`}</span>
              <span className={cx('rounded-full px-2 py-0.5 text-xs', ok ? 'bg-pass-soft text-pass' : 'bg-fail-soft text-fail')}>{ok ? 'Passed' : 'Failed'}</span>
              <span className="text-xs text-faint">{when(c.start).slice(11)}:{String(new Date(c.start).getSeconds()).padStart(2, '0')}</span>
              {!ok && !c.response.trim() && <span className="text-xs text-muted">no response recorded</span>}
            </button>
            {openCall === i && (
              <div className="grid gap-2 px-3 pb-3 md:grid-cols-2">
                {(['request', 'response'] as const).map((k) => (
                  <div key={k} className="min-w-0">
                    <div className="mb-1 flex items-center gap-2 text-xs font-medium text-muted">
                      <span className="flex-1">{k === 'request' ? 'Request (sent)' : 'Response (got back)'}</span>
                      {onUse && c[k].trim() && (
                        <select className="h-7 max-w-52 rounded-md border border-line bg-white px-1 text-xs" value="" onChange={(e) => e.target.value && onUse(e.target.value, pretty(c[k]))}>
                          <option value="">Put in ACTUAL OUTPUT of…</option>
                          {cases.map((tc) => <option key={tc.id} value={tc.id}>{tc.tcId} · {tc.testType}</option>)}
                        </select>
                      )}
                    </div>
                    <pre className="max-h-64 overflow-auto rounded-lg border border-line bg-[#f8f9fa] p-2 font-mono text-xs whitespace-pre-wrap break-all">{pretty(c[k]) || '(empty)'}</pre>
                  </div>
                ))}
                {c.header && c.header !== '{}' && <pre className="col-span-full overflow-auto rounded-lg bg-[#f8f9fa] p-2 font-mono text-[11px] text-muted whitespace-pre-wrap break-all">Headers: {c.header}</pre>}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

/** One OIP step, told apart by what it talks to, where, why we think so and a sample call; and the sheet step it is. */
function OipStepCard({ step: s, place, steps, chosen, onChoose }: { step: OipStep; place: number; steps: Step[]; chosen?: Step; onChoose: (sheetStepId: string) => void }) {
  const [full, setFull] = useState(false)
  const kind = KIND[s.kind ?? '?']
  const preset = chosen ? presetById(chosen.presetId) : undefined
  const chosenRole = chosen ? roleOfStep(chosen)?.role : undefined
  const clash = chosen && s.role !== 'unknown' && chosenRole !== s.role
  const lines = (t: string) => (full ? pretty(t, 4000) : pretty(t, 600).split('\n').slice(0, 6).join('\n'))
  return (
    <div className={cx('rounded-2xl border bg-white p-3', clash ? 'border-part' : chosen ? 'border-line' : 'border-dashed border-line')}>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5 text-sm">
            <span className={cx('rounded-md px-2 py-0.5 text-xs font-semibold', kind.cls)}>{s.fileCreate ? 'File create' : kind.label}</span>
            {side(s.bizom) && <span className="rounded-md bg-pill px-2 py-0.5 text-xs">{side(s.bizom)}</span>}
            <b className="ml-1">{ROLE[s.role]}</b>
            <span className="text-muted">· OIP step {s.stepId} · {ordinal(place + 1)} in each run</span>
          </div>
          <dl className="mt-2 grid grid-cols-[110px_1fr] gap-x-3 gap-y-1 text-[13px]">
            <dt className="text-muted">Endpoint</dt>
            <dd className="min-w-0 truncate font-mono text-xs leading-5" title={s.url ?? s.endpoint}>{s.endpoint ?? <span className="font-sans text-faint">not in the log</span>}</dd>
            <dt className="text-muted">How we know</dt>
            <dd>{s.why}</dd>
            <dt className="text-muted">Calls</dt>
            <dd>{s.calls} in {s.runs} run{s.runs === 1 ? '' : 's'} · <span className="text-pass">{s.ok} passed</span>{s.failed ? <> · <span className="text-fail">{s.failed} failed</span></> : ''}</dd>
          </dl>
        </div>
        <div className="w-64 shrink-0">
          <div className="mb-1 text-xs text-muted">This is the sheet step</div>
          <div className="flex items-center gap-2">
            {chosen ? <PresetIcon id={chosen.presetId} size="sm" /> : <ArrowRight size={16} className="text-faint" />}
            <select className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-white px-2 text-sm" value={chosen?.id ?? ''} onChange={(e) => onChoose(e.target.value)} aria-label={`Sheet step for OIP step ${s.stepId}`}>
              <option value="">Not in the sheet</option>
              {steps.map((st) => { const p = presetById(st.presetId); return <option key={st.id} value={st.id}>{st.title}{p ? ` — ${p.name}` : ''}</option> })}
            </select>
          </div>
          {clash && <p className="mt-1 text-xs text-part">That is a {preset?.name ?? 'different'} step, but this OIP step looks like {ROLE[s.role].toLowerCase()}.</p>}
        </div>
      </div>
      {s.sample && (s.sample.request || s.sample.response) && (
        <div className="mt-2">
          <div className="grid gap-2 md:grid-cols-2">
            {(['request', 'response'] as const).map((k) => (
              <div key={k} className="min-w-0">
                <div className="mb-0.5 text-[11px] font-medium tracking-wide text-faint uppercase">{k === 'request' ? 'Sample sent' : 'Sample got back'}</div>
                <pre className={cx('overflow-auto rounded-lg bg-[#f8f9fa] p-2 font-mono text-[11px] leading-4 whitespace-pre-wrap break-all', full ? 'max-h-72' : 'max-h-28')}>{lines(s.sample![k]) || '(empty)'}</pre>
              </div>
            ))}
          </div>
          <button className="mt-1 text-xs text-primary hover:underline" onClick={() => setFull(!full)}>{full ? 'Show less' : 'Show more of the sample'}</button>
        </div>
      )}
    </div>
  )
}
