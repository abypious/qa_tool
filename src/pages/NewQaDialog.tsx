import { myName } from '../lib/auth.ts'
import { useEffect, useMemo, useState, type DragEvent } from 'react'
import { AlertTriangle, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Link2, Sparkles, Wand2, X } from 'lucide-react'
import { go } from '../App.tsx'
import { Button, Dialog, Field, inputCls, OwnerSelect, cx, nextFrame, WaitPanel, type Wait } from '../components/ui.tsx'
import { detectInterface } from '../lib/detect.ts'
import { baseTcId, presetById, stepFromPreset, tagApiCases, uniqueTcIds, useLibrary } from '../lib/library.ts'
import { loadClients, type Client } from '../lib/clients.ts'
import { ClientHint } from '../components/ClientHint.tsx'
import { PresetIcon } from '../components/PresetIcon.tsx'
import { DND_PRESET, DND_STEP, LibraryPanel } from '../components/LibraryPanel.tsx'
import { forgetHistory, rememberJob, StepHistoryPanel, type RunChoice } from '../components/StepHistoryPanel.tsx'
import { clientFromName, snapClient } from '../lib/issues.ts'
import { showNotice } from '../lib/notice.ts'
import { saveDoc } from '../lib/store.ts'
import { NETWORK_HINTS, fillFromRun, loadJob, loadRun, parseJobRef, planFromJob, sheetSteps, StepHistoryError, type JobOipStep, type JobPlan, type OipJob, type OipLink } from '../lib/stepHistory.ts'
import { normalizeName, sheetFileName, today, uid, type QaDoc, type Step } from '../lib/types.ts'
import { dupKey } from '../lib/dupes.ts'

type Page = 'details' | 'flow' | 'job'
const PAGES: [Page, string][] = [['details', 'Details'], ['flow', 'Steps'], ['job', 'OIP run']]

/**
 * New sheet in three steps: details (with the OIP job), the steps worked out from the job's step history
 * (to review), and the run to fill the test cases from. The flow comes from the job, not from a choice.
 */
export function NewQaDialog({ clients, existing = [], onClose }: { clients: string[]; existing?: QaDoc[]; onClose: () => void }) {
  useLibrary() // suggested steps only use entries that are in the library
  const [page, setPage] = useState<Page>('details')
  const [ticketNo, setTicketNo] = useState('')
  const [client, setClient] = useState('')
  const [owner, setOwner] = useState(myName)
  const [rawName, setRawName] = useState('')
  // The OIP job: a pasted admin link becomes its job ID as it is pasted (the client ID in it is kept).
  const [jobText, setJobText] = useState('')
  const [jobFrom, setJobFrom] = useState<{ jobId: number; clientId?: number }>()
  const jobRef = parseJobRef(jobText)
  const onJobText = (v: string) => {
    const p = parseJobRef(v)
    if (p && !/^#?\d+$/.test(v.trim())) { setJobText(String(p.jobId)); setJobFrom(p) }
    else { setJobText(v); if (jobFrom && p?.jobId !== jobFrom.jobId) setJobFrom(undefined) }
  }
  /** The job as read from step history, and the steps / flow worked out from it. */
  const [job, setJob] = useState<OipJob>()
  const [plan, setPlan] = useState<JobPlan>()
  /** Sheet step id → the OIP steps it stands for, shown with their step IDs. */
  const [oipOf, setOipOf] = useState<Record<string, JobOipStep[]>>({})
  const [reading, setReading] = useState<Wait>()
  const [readError, setReadError] = useState<{ message: string; code: string }>()
  /** Step history can't be reached (no VPN, or not set up on this server): steps come from the name, no run to fill from. */
  const [manual, setManual] = useState(false)
  // A new sheet starts with an empty step history panel (it keeps its state only while this wizard is open).
  useState(() => forgetHistory('wizard'))
  const [busy, setBusy] = useState<Wait>()
  const [error, setError] = useState<string>()
  const [known, setKnown] = useState<string[]>(clients)
  const [clientList, setClientList] = useState<Client[]>([])
  /** The steps as arranged on the Flow page; built from the suggestion until the user changes them. */
  const [steps, setSteps] = useState<Step[]>([])
  /** The sheet's steps: the listed ones joined as the QA documents have them (one File Write, one Global Variable). */
  const sheet = useMemo(() => sheetSteps(steps, (r) => !!oipOf[r.id]?.[0]?.fileCreate), [steps, oipOf])
  const [link, setLink] = useState<OipLink>()
  const sheetLink = useMemo(() => link && { ...link, match: Object.fromEntries(Object.entries(link.match).filter(([sid]) => sheet.into[sid] === sid)) }, [link, sheet])
  const [choice, setChoice] = useState<RunChoice>()
  useEffect(() => {
    loadClients().then((l) => (setClientList(l.clients), setKnown([...new Set([...l.clients.filter((c) => c.status !== 'Stopped').map((c) => c.name), ...clients])].sort((a, b) => a.localeCompare(b)))), () => undefined)
  }, [clients])

  const { name, date } = normalizeName(rawName)
  // The client, found from the interface name: filled in until the user types their own.
  const guess = useMemo(() => clientFromName(name, clientList, existing), [name, clientList, existing])
  const [autoClient, setAutoClient] = useState('')
  useEffect(() => {
    if (client.trim() && client !== autoClient) return
    setClient(guess.name); setAutoClient(guess.name)
  }, [guess]) // eslint-disable-line react-hooks/exhaustive-deps
  const WHY = { list: 'from the client list', sheet: 'from an earlier sheet of this interface', name: 'from the interface name', '': '' } as const
  // Only the report ID is taken from the name (Bizom report jobs); the flow comes from the job.
  const det = useMemo(() => detectInterface(name), [name])
  const flow = plan?.flow ?? (manual ? det.flow : '')

  const makeStep = (id: string) => {
    const s = stepFromPreset(id)
    if (det.reportId) {
      s.apiUsed = s.apiUsed.replace('<REPORT_ID>', det.reportId)
      for (const c of s.cases) if (baseTcId(c.tcId) === 'TC_API_011') c.expected = `Correct report id (${det.reportId}) is configured in the API`
    }
    return tagApiCases(s)
  }
  /** Reads the job from step history and works out its steps; the sheet cannot be made without it. */
  const readJob = async () => {
    if (!jobRef) return
    // Same job as last time: keep the steps as they were arranged.
    if (!manual && job?.jobId === jobRef.jobId && plan) { setPage('flow'); return }
    const wait: Wait = {
      title: `Reading OIP job ${jobRef.jobId}`,
      stages: [
        { label: `Read job ${jobRef.jobId}’s calls from step history`, detail: 'Staging Elasticsearch, over the VPN: which steps ran, and what each one sends and gets back' },
        { label: 'Work out the flow and the steps', detail: 'Token, source and destination; API, SFTP file, database or Bizom report; Bizom or client' },
      ],
      at: 0, hints: NETWORK_HINTS,
    }
    setReading(wait); setReadError(undefined)
    try {
      let days = 30
      let j = await loadJob(jobRef.jobId, days)
      if (!j.steps.length) { days = 60; setReading({ ...wait, stages: [{ ...wait.stages[0]!, detail: 'Nothing in the last 30 days: looking at the last 60' }, wait.stages[1]!] }); j = await loadJob(jobRef.jobId, days) }
      if (!j.steps.length) throw new StepHistoryError(`Job ${jobRef.jobId} made no calls in the last 60 days, so its flow and steps can’t be worked out. Check the job ID, or run the job once on staging and try again.`, 'no-calls')
      setReading({ ...wait, at: 1 }); await nextFrame()
      const p = planFromJob(j)
      const built = p.steps.filter((x) => presetById(x.presetId)?.group !== 'Checks').map((x) => ({ step: makeStep(x.presetId), stepId: x.stepId, oip: x.oip ?? [] }))
      const match = Object.fromEntries(built.filter((b) => b.stepId !== undefined).map((b) => [b.step.id, b.stepId!]))
      const clientId = (jobFrom?.jobId === j.jobId ? jobFrom.clientId : undefined) ?? j.clientIds[0]
      setManual(false); setJob(j); setPlan(p); setSteps(built.map((b) => b.step)); setOipOf(Object.fromEntries(built.map((b) => [b.step.id, b.oip])))
      setLink({ jobId: j.jobId, ...(clientId !== undefined ? { clientId } : {}), match })
      rememberJob('wizard', j, String(j.jobId), days)
      setPage('flow')
    } catch (e) {
      setReadError({ message: (e as Error).message, code: e instanceof StepHistoryError ? e.code : 'failed' })
    } finally { setReading(undefined) }
  }
  const offline = readError?.code === 'unreachable' || readError?.code === 'not-configured'
  /** Without step history: the steps the interface name suggests, edited by hand; the job ID is still kept. */
  const continueManually = () => {
    if (!jobRef) return
    const ids = det.ok ? det.presets : ['bizom-token', 'mapping', 'job']
    setManual(true); setJob(undefined); setOipOf({})
    setPlan({ flow: det.flow, notes: [], steps: ids.map((presetId) => ({ presetId })) })
    setSteps(ids.filter((id) => presetById(id)?.group !== 'Checks').map(makeStep))
    setLink({ jobId: jobRef.jobId, ...(jobFrom?.jobId === jobRef.jobId && jobFrom.clientId !== undefined ? { clientId: jobFrom.clientId } : {}), match: {} })
    setReadError(undefined)
    setPage('flow')
  }
  const move = (i: number, d: -1 | 1) => setSteps((s) => { const n = [...s]; const [x] = n.splice(i, 1); n.splice(i + d, 0, x!); return n })
  const remove = (i: number) => setSteps((s) => s.filter((_, j) => j !== i))
  /** Adds a library step at `at` (end when not given). */
  const add = (id: string, at?: number) => setSteps((s) => { const n = [...s]; n.splice(at ?? n.length, 0, makeStep(id)); return n })
  const [dragStep, setDragStep] = useState<number>()
  const [dropAt, setDropAt] = useState<number>()
  const onDrop = (e: DragEvent, at: number) => {
    e.preventDefault()
    const preset = e.dataTransfer.getData(DND_PRESET)
    if (preset) add(preset, at)
    else if (dragStep !== undefined) setSteps((s) => { const n = [...s]; const [x] = n.splice(dragStep, 1); n.splice(at > dragStep ? at - 1 : at, 0, x!); return n })
    setDragStep(undefined); setDropAt(undefined)
  }

  const create = async () => {
    const filling = !!(link && choice)
    const wait: Wait = {
      title: 'Creating the QA sheet',
      stages: [
        ...(filling ? [{ label: `Get the ${choice!.run.calls} calls of OIP run ${choice!.run.runId}`, detail: 'Step history on staging, over the VPN; secrets masked' }, { label: 'Fill the test cases from the run', detail: 'ACTUAL OUTPUT, REMARKS and the API used' }] : []),
        { label: `Save ${sheetFileName({ interfaceName: name, date: date ?? today() })}`, detail: 'To the shared QA folder' },
        { label: 'Open the sheet' },
      ],
      at: 0, hints: filling ? NETWORK_HINTS : [[5, 'Saving to the shared folder usually takes a few seconds.']],
    }
    const stage = async (at: number) => { setBusy({ ...wait, at }); await nextFrame() }
    setBusy(wait)
    setError(undefined)
    try {
      // The flow is only the steps data passes through; the sheet also gets the standard checks (Mapping, Job Settings).
      const checks = (plan?.steps ?? []).map((x) => x.presetId).filter((id) => presetById(id)?.group === 'Checks' && !sheet.steps.some((s) => s.presetId === id)).map(makeStep)
      let ordered = [...sheet.steps, ...checks].reduce<Step[]>((done, s) => [...done, uniqueTcIds(s, done.flatMap((x) => x.cases.map((c) => c.tcId)))], []) // no number twice
      let notice = ''
      const match = link ? Object.fromEntries(Object.entries(link.match).filter(([sid]) => ordered.some((s) => s.id === sid))) : {}
      if (link && choice && Object.keys(match).length) {
        const got = await loadRun(link.jobId, choice.run.runId)
        await stage(1)
        const r = fillFromRun(ordered, match, choice.run, got, { markPassed: choice.markPassed })
        ordered = r.steps
        notice = `Filled ${r.filled} cell${r.filled === 1 ? '' : 's'} from OIP run ${choice.run.runId}.${r.notes.length ? ` ${r.notes.join('. ')}.` : ''}`
      }
      const now = new Date().toISOString()
      const doc: QaDoc = {
        id: uid(), ticketNo: ticketNo.trim(), client: snapClient(client, clientList), interfaceName: name, flow, owner, date: date ?? today(), ticketNotes: '', steps: ordered, evidence: [], createdAt: now, updatedAt: now,
        ...(link ? { oip: { ...link, match } } : {}),
      }
      await stage(filling ? 2 : 0)
      await saveDoc(doc)
      await stage(filling ? 3 : 1)
      if (notice) showNotice(notice)
      go({ page: 'qa', id: doc.id })
    } catch (e) {
      setError((e as Error).message)
      setBusy(undefined)
    }
  }

  const twin = name ? existing.find((d) => dupKey(d) === dupKey({ interfaceName: name }) && (!ticketNo.trim() || !d.ticketNo || d.ticketNo === ticketNo.trim())) : undefined
  const detailsReady = !!name && !!jobRef && !reading
  const footer = page === 'details' ? (<>
    <Button onClick={onClose}>Cancel</Button>
    <Button variant="primary" disabled={!detailsReady} onClick={readJob} icon={<ArrowRight size={18} />}>{reading ? 'Reading the job…' : 'Next: steps'}</Button>
  </>) : page === 'flow' ? (<>
    <Button onClick={() => setPage('details')} icon={<ArrowLeft size={18} />}>Back</Button>
    <span className="flex-1" />
    {manual
      ? <Button variant="primary" disabled={!!busy || !steps.length} onClick={create} icon={<ArrowRight size={18} />}>{busy ? 'Creating…' : 'Create'}</Button>
      : <Button variant="primary" disabled={!steps.length} onClick={() => setPage('job')} icon={<ArrowRight size={18} />}>Next: OIP run</Button>}
  </>) : (<>
    <Button disabled={!!busy} onClick={() => setPage('flow')} icon={<ArrowLeft size={18} />}>Back</Button>
    <span className="flex-1" />
    <Button variant="primary" disabled={!!busy || !steps.length || !link} onClick={create} icon={<ArrowRight size={18} />}>{busy ? 'Creating…' : 'Create'}</Button>
  </>)

  return (
    <Dialog
      title={<span className="flex items-center gap-4">New QA sheet
        <span className="flex items-center gap-1 text-xs font-normal">
          {PAGES.filter(([p]) => !(manual && p === 'job')).map(([p, label], i) => (
            <span key={p} className="flex items-center gap-1">
              {i > 0 && <span className="h-px w-3 bg-line" />}
              <span className={cx('rounded-full px-2 py-0.5', p === page ? 'bg-primary text-white' : 'bg-pill text-muted')}>{i + 1}. {label}</span>
            </span>
          ))}
        </span>
      </span>}
      wide={page !== 'details'}
      onClose={onClose}
      footer={footer}
    >
      {page === 'details' && reading && <WaitPanel wait={reading} />}
      {page === 'details' && !reading && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Ticket No (Redmine)">
              <input autoFocus className={inputCls} value={ticketNo} onChange={(e) => setTicketNo(e.target.value)} placeholder="86326" inputMode="numeric" />
            </Field>
            <Field
              label="OIP job ID"
              hint={jobFrom && jobFrom.jobId === jobRef?.jobId
                ? <span className="flex items-center gap-1 text-primary"><Link2 size={13} /> Taken from the link{jobFrom.clientId ? ` · client ${jobFrom.clientId}` : ''}</span>
                : jobText.trim() && !jobRef ? <span className="text-fail">Type the job number (e.g. 6906) or paste the job’s OIP admin link.</span>
                : undefined}
            >
              <input className={cx(inputCls, jobText.trim() && !jobRef && 'border-fail')} value={jobText} onChange={(e) => onJobText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && detailsReady && readJob()} placeholder="6906  or  http://…/admin/jobDetail/6906/edit?clientId=301" />
            </Field>
          </div>
          <Field label="Interface name">
            <input className={inputCls} value={rawName} onChange={(e) => setRawName(e.target.value)} placeholder="PrimaryPriceMaster_Sunvale_API_To_Bizom_API_Dev" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Owner"><OwnerSelect value={owner} onChange={setOwner} /></Field>
            <Field label="Client">
              <input className={inputCls} value={client} onChange={(e) => setClient(e.target.value)} placeholder="Found from the interface name" list="known-clients" />
              <datalist id="known-clients">{known.map((c) => <option key={c} value={c} />)}</datalist>
            </Field>
          </div>
          {name && (client === autoClient || !client.trim()) && (guess.name || guess.others.length > 0) && (
            <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
              <Wand2 size={14} className="text-primary" />
              {guess.name ? <>Client “{guess.name}” {WHY[guess.why]}.</> : <>Earlier sheets with this name are filed under different clients. Pick one:</>}
              {guess.others.length > 0 && guess.name && <span>Or:</span>}
              {guess.others.slice(0, 4).map((n) => (
                <button key={n} type="button" onClick={() => { setClient(n); setAutoClient(n) }} className="rounded-full bg-white px-2.5 py-0.5 font-medium text-primary shadow-sm ring-1 ring-line hover:bg-primary-soft">{n}</button>
              ))}
            </p>
          )}
          <ClientHint client={client} interfaceName={name} clients={clientList} onUse={setClient} />
          {twin && (
            <div className="flex items-center gap-3 rounded-2xl bg-part-soft/70 p-3 text-sm">
              <AlertTriangle size={18} className="shrink-0 text-part" />
              <span className="flex-1">A QA sheet for this interface already exists: <b>{sheetFileName(twin)}</b></span>
              <Button variant="primary" onClick={() => go({ page: 'qa', id: twin.id })}>Open it</Button>
            </div>
          )}
          {readError && (
            <div className={cx('flex items-start gap-2 rounded-2xl p-3 text-sm', readError.code === 'unreachable' || readError.code === 'not-configured' ? 'bg-part-soft/70' : 'bg-fail-soft text-fail')}>
              <AlertTriangle size={18} className="mt-0.5 shrink-0" />
              <span className="flex-1">{readError.message}</span>
              {offline && <Button onClick={continueManually} icon={<ArrowRight size={16} />}>Continue without step history</Button>}
            </div>
          )}
        </div>
      )}

      {page === 'flow' && (
        <div className="flex h-[62vh] gap-4">
          <div className="overflow-hidden rounded-2xl border border-line [&>aside]:h-full [&>aside]:border-r-0"><LibraryPanel hide={['Checks']} onAdd={(id) => add(id)} onDragState={() => undefined} /></div>
          <div className="min-w-0 flex-1 overflow-auto">
            <p className="mb-3 text-sm text-muted">
              <Sparkles size={15} className="mr-1 inline align-[-3px] text-primary" />
              <b className="text-ink">{flow || 'Flow not known'}</b> · OIP job {link?.jobId}{manual && ' · without step history'}
            </p>
            {plan && plan.notes.length > 0 && (
              <ul className="mb-3 space-y-1 rounded-xl bg-part-soft/70 px-3 py-2 text-sm">
                {plan.notes.map((n) => <li key={n} className="flex items-start gap-2"><AlertTriangle size={15} className="mt-0.5 shrink-0 text-part" /> {n}</li>)}
              </ul>
            )}
            <div className="overflow-hidden rounded-2xl border border-line" onDragOver={(e) => { e.preventDefault(); if (dropAt === undefined) setDropAt(steps.length) }} onDrop={(e) => onDrop(e, dropAt ?? steps.length)} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropAt(undefined) }}>
              {steps.map((s, i) => {
                const p = presetById(s.presetId)
                const own = oipOf[s.id] ?? []
                const kept = sheet.into[s.id]
                const together = steps.filter((x) => x.id !== s.id && sheet.into[x.id] === kept)
                const ids = (xs: Step[]) => xs.flatMap((x) => oipOf[x.id] ?? []).map((o) => o.stepId)
                return (
                  <div
                    key={s.id}
                    data-flow-step
                    draggable
                    onDragStart={(e) => { e.dataTransfer.setData(DND_STEP, s.id); e.dataTransfer.effectAllowed = 'move'; setDragStep(i) }}
                    onDragEnd={() => { setDragStep(undefined); setDropAt(undefined) }}
                    onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); setDropAt(e.clientY < r.top + r.height / 2 ? i : i + 1) }}
                    onDrop={(e) => { e.stopPropagation(); onDrop(e, dropAt ?? i) }}
                    className={cx('flex cursor-grab items-center gap-3 border-b border-line bg-white px-3 py-2 last:border-0', dragStep === i && 'opacity-40', dropAt === i && 'shadow-[inset_0_2px_0_var(--color-primary)]', dropAt === i + 1 && i === steps.length - 1 && 'shadow-[inset_0_-2px_0_var(--color-primary)]')}
                  >
                    <span className="w-5 text-right text-xs text-faint">{i + 1}</span>
                    <PresetIcon id={s.presetId} size="sm" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        {own[0]?.label ?? p?.name ?? s.title}
                        {own.map((o) => <span key={o.stepId} className="rounded-md bg-primary-soft px-1.5 py-0.5 font-mono text-[11px] font-semibold text-primary" title={`OIP step ${o.stepId}: number ${o.place} in each run`}>Step ID {o.stepId}</span>)}
                        {!own.length && !manual && <span className="text-[11px] text-faint">Added by hand · no OIP step</span>}
                      </div>
                      <div className="text-xs text-muted">
                        {p?.group} · in the sheet: <b className="font-medium text-ink">{p?.name ?? s.title}</b>
                        {together.length > 0 && <> (one step with {ids(together).length ? `step ID ${ids(together).join(', ')}` : 'the step next to it'})</>}
                      </div>
                    </div>
                    <button className="rounded-full p-1.5 text-muted hover:bg-hover disabled:opacity-30" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${s.title} up`}><ArrowUp size={16} /></button>
                    <button className="rounded-full p-1.5 text-muted hover:bg-hover disabled:opacity-30" disabled={i === steps.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${s.title} down`}><ArrowDown size={16} /></button>
                    <button className="rounded-full p-1.5 text-muted hover:bg-hover" onClick={() => remove(i)} aria-label={`Remove ${s.title}`}><X size={16} /></button>
                  </div>
                )
              })}
              {!steps.length && <p className="p-6 text-center text-sm text-muted">No steps yet.</p>}
            </div>
          </div>
        </div>
      )}

      {busy && <div className="mb-4"><WaitPanel wait={busy} /></div>}
      {page === 'job' && !busy && (
        <StepHistoryPanel mode="wizard" steps={sheet.steps} link={sheetLink} onLink={setLink} onRunChoice={setChoice} lockJob />
      )}
      {error && <p className={cx('mt-4 rounded-lg bg-fail-soft p-3 text-sm text-fail')}>{error}</p>}
    </Dialog>
  )
}
