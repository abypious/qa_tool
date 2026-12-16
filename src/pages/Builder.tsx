import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { AlertCircle, ArrowLeft, Check, ChevronDown, CloudUpload, Download, ExternalLink, Eye, FileSpreadsheet, Loader2, TriangleAlert } from 'lucide-react'
import { go } from '../App.tsx'
import { LibraryPanel, DND_PRESET, DND_STEP } from '../components/LibraryPanel.tsx'
import { StepCard, type StepActions } from '../components/StepCard.tsx'
import { AutoText, Button, cx, Dialog, Field, inputCls, Toast, OwnerSelect } from '../components/ui.tsx'
import { SheetEditor } from './SheetEditor.tsx'
import { takeNotice } from '../lib/notice.ts'
import { copyCase, findCase, moveCase, removeCase, removeImage } from '../lib/docOps.ts'
import { RedactDialog } from '../components/RedactDialog.tsx'
import { reviewDoc, type Issue } from '../lib/checks.ts'
import { FLOWS } from '../lib/detect.ts'
import { driveConfigured, isSignedIn, loadGis, preloadDriveToken, saveToDrive, signIn } from '../lib/drive.ts'
import { fingerprint, hash } from '../lib/dupes.ts'
import { readImage } from '../lib/images.ts'
import { presetById, stepFromPreset, useLibrary } from '../lib/library.ts'
import { backupSync, getDoc, saveDoc, saveExport } from '../lib/store.ts'
import { progress, sheetFileName, uid, type Evidence, type QaDoc, type Step, ownerOf, type TestCase, ticketUrl } from '../lib/types.ts'

type SaveState = 'saved' | 'saving' | 'error'

export function Builder({ id }: { id: string }) {
  useLibrary() // team entries: steps show their labels and icons once the library has loaded
  const [doc, setDoc] = useState<QaDoc | null | undefined>(undefined)
  const [saveState, setSaveState] = useState<SaveState>('saved')
  const [error, setError] = useState<string>()
  const [toast, setToast] = useState<ReactNode>(null)
  const [dragging, setDragging] = useState(false)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [viewing, setViewing] = useState<Evidence | null>(null)
  const [dialog, setDialog] = useState<null | 'share'>(null)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [copiedCase, setCopiedCase] = useState<TestCase | null>(null)
  const [showNotes, setShowNotes] = useState(false)
  const loaded = useRef(false)

  // Load
  useEffect(() => {
    getDoc(id).then((d) => { setDoc(d ?? null); setShowNotes(!!d?.ticketNotes); const n = takeNotice(); if (n) setToast(n) }, (e: Error) => setError(e.message))
  }, [id])

  // Autosave (debounced), flushed right away when leaving the page or closing the tab.
  const pending = useRef<QaDoc | null>(null)
  const flush = useCallback(() => {
    const d = pending.current
    if (!d) return
    pending.current = null
    saveDoc(d).then(
      () => { setSaveState((s) => (pending.current ? s : 'saved')); setError(undefined) },
      (e: Error) => {
        setSaveState('error')
        setError(`Not saved: ${e.message} Retrying…`)
        // Try again with the newest version unless the user has already changed something (that save retries anyway).
        if (!pending.current) { pending.current = d; retry.current = setTimeout(() => flushRef.current(), 5000) }
      },
    )
  }, [])
  const retry = useRef<ReturnType<typeof setTimeout>>(undefined)
  const flushRef = useRef(flush)
  flushRef.current = flush
  useEffect(() => () => clearTimeout(retry.current), [])
  useEffect(() => {
    if (!doc) return
    if (!loaded.current) { loaded.current = true; return }
    pending.current = doc
    setSaveState('saving')
    const t = setTimeout(flush, 400)
    return () => clearTimeout(t)
  }, [doc, flush])
  useEffect(() => {
    const onHide = () => { if (pending.current) backupSync(pending.current); flush() }
    window.addEventListener('pagehide', onHide)
    return () => { window.removeEventListener('pagehide', onHide); flush() }
  }, [flush])

  const mutate = useCallback((fn: (d: QaDoc) => QaDoc) => setDoc((d) => (d ? { ...fn(d), updatedAt: new Date().toISOString() } : d)), [])
  const mapStep = useCallback((stepId: string, fn: (s: Step) => Step) => mutate((d) => ({ ...d, steps: d.steps.map((s) => (s.id === stepId ? fn(s) : s)) })), [mutate])

  const insertPreset = useCallback((presetId: string, index?: number) => {
    const step = stepFromPreset(presetId)
    mutate((d) => {
      const steps = [...d.steps]
      steps.splice(index ?? steps.length, 0, step)
      return { ...d, steps }
    })
    setTimeout(() => document.getElementById(`step-${step.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 50)
  }, [mutate])

  const moveStep = useCallback((stepId: string, to: number) => mutate((d) => {
    const from = d.steps.findIndex((s) => s.id === stepId)
    if (from < 0) return d
    const steps = [...d.steps]
    const [s] = steps.splice(from, 1)
    steps.splice(to > from ? to - 1 : to, 0, s!)
    return { ...d, steps }
  }), [mutate])

  // Every screenshot goes through the "hide secrets" editor before it is attached (or replaced).
  const [redactQueue, setRedactQueue] = useState<{ stepId: string; caseId: string; image: Evidence; replaces?: string }[]>([])
  const addImages = useCallback(async (stepId: string, caseId: string, files: File[]) => {
    try {
      const imgs = await Promise.all(files.map((f, i) => readImage(f, f.name || `screenshot-${i + 1}`)))
      setRedactQueue((q) => [...q, ...imgs.map((image) => ({ stepId, caseId, image }))])
    } catch (e) {
      setToast((e as Error).message)
    }
  }, [])
  const attachMasked = useCallback((item: (typeof redactQueue)[number], masked: Evidence) => {
    mutate((d) => ({
      ...d,
      evidence: [...d.evidence.filter((e) => e.id !== item.replaces), masked],
      steps: d.steps.map((s) => (s.id !== item.stepId ? s : {
        ...s,
        cases: s.cases.map((c) => (c.id !== item.caseId ? c : {
          ...c,
          evidence: item.replaces ? c.evidence.map((x) => (x === item.replaces ? masked.id : x)) : [...c.evidence, masked.id],
        })),
      })),
    }))
    setRedactQueue((q) => q.slice(1))
    setToast(item.replaces ? 'Screenshot updated' : 'Screenshot added')
  }, [mutate])

  const evidenceMap = useMemo(() => new Map((doc?.evidence ?? []).map((e) => [e.id, e])), [doc?.evidence])
  const stepList = useMemo(() => (doc?.steps ?? []).map((s) => ({ id: s.id, title: s.title })), [doc?.steps])
  const allTcIds = useMemo(() => (doc?.steps ?? []).flatMap((s) => s.cases.map((c) => c.tcId)), [doc?.steps])

  if (doc === undefined) return <div className="grid h-full place-items-center text-muted"><Loader2 className="animate-spin" /></div>
  if (doc === null) {
    return (
      <div className="grid h-full place-items-center text-center">
        <div>
          <p className="text-lg">This QA sheet was not found in this browser.</p>
          <Button variant="primary" className="mt-4" onClick={() => go({ page: 'home' })}>Back to home</Button>
        </div>
      </div>
    )
  }

  const stepActions = (step: Step, index: number): StepActions => ({
    rename: (title) => mapStep(step.id, (s) => ({ ...s, title })),
    setApi: (apiUsed) => mapStep(step.id, (s) => ({ ...s, apiUsed })),
    addCase: (c) => { mapStep(step.id, (s) => ({ ...s, cases: [...s.cases, c] })); setExpanded(new Set([c.id])) },
    updateCase: (caseId, patch) => mapStep(step.id, (s) => ({ ...s, cases: s.cases.map((c) => (c.id === caseId ? { ...c, ...patch } : c)) })),
    removeCase: (caseId) => mutate((d) => removeCase(d, caseId)),
    addImages: (caseId, files) => addImages(step.id, caseId, files),
    maskImage: (caseId, image) => setRedactQueue((q) => [...q, { stepId: step.id, caseId, image, replaces: image.id }]),
    removeImage: (caseId, evId) => mutate((d) => removeImage(d, evId, caseId)),
    dropCase: (dragged, before, copy) => {
      if (!dragged) return
      mutate((d) => {
        if (!copy) return moveCase(d, dragged, step.id, before)
        const src = findCase(d, dragged)
        return src ? copyCase(d, src.c, step.id, before).doc : d
      })
      setToast(copy ? `Copied into ${step.title}` : `Moved to ${step.title}`)
    },
    copyCase: (caseId) => {
      const f = findCase(doc, caseId)
      if (!f) return
      setCopiedCase(structuredClone(f.c))
      setToast(`Copied ${f.c.tcId || 'test case'} — use “Paste” on any step`)
    },
    pasteCase: () => {
      if (!copiedCase) return
      let id = ''
      mutate((d) => { const r = copyCase(d, copiedCase, step.id, null); id = r.id; return r.doc })
      setExpanded(new Set([id]))
    },
    duplicateCase: (caseId) => {
      let id = ''
      mutate((d) => {
        const f = findCase(d, caseId)
        if (!f) return d
        const r = copyCase(d, f.c, f.step.id, f.step.cases[f.index + 1]?.id ?? null)
        id = r.id
        return r.doc
      })
      setExpanded(new Set([id]))
    },
    moveCaseTo: (caseId, stepId) => {
      mutate((d) => moveCase(d, caseId, stepId, null))
      setToast(`Moved to ${doc.steps.find((s) => s.id === stepId)?.title ?? 'step'}`)
    },
    remove: () => mutate((d) => {
      const gone = new Set(step.cases.flatMap((c) => c.evidence))
      return { ...d, evidence: d.evidence.filter((e) => !gone.has(e.id)), steps: d.steps.filter((s) => s.id !== step.id) }
    }),
    duplicate: () => mutate((d) => {
      const copy: Step = { ...structuredClone(step), id: uid(), cases: step.cases.map((c) => ({ ...c, id: uid(), evidence: [], status: '', actual: '' })) }
      const steps = [...d.steps]
      steps.splice(index + 1, 0, copy)
      return { ...d, steps }
    }),
    move: (delta) => moveStep(step.id, delta < 0 ? index - 1 : index + 2),
  })

  const p = progress(doc)
  let n = 0
  const numbers = doc.steps.map((s) => ((presetById(s.presetId)?.numbered ?? true) && s.cases.length ? ++n : null))

  return (
    <div className="flex h-full flex-col">
      {/* Top bar */}
      <header className="flex h-16 shrink-0 items-center gap-3 border-b border-line bg-surface px-3">
        <Button variant="text" className="px-2 text-muted" onClick={() => go({ page: 'home' })} aria-label="Back to home"><ArrowLeft size={20} /></Button>
        <FileSpreadsheet size={28} className="shrink-0 text-[#188038]" />
        <div className="min-w-0">
          <div className="truncate text-[17px]">{sheetFileName(doc)}</div>
          <div className="flex items-center gap-1.5 text-xs text-faint">
            {saveState === 'saving' ? <><Loader2 size={12} className="animate-spin" /> Saving…</> : saveState === 'error' ? <span className="text-fail">Not saved</span> : <><Check size={12} /> Saved to server</>}
            {doc.drive && <> · <a href={doc.drive.link} target="_blank" rel="noreferrer" className="text-primary hover:underline">Google Sheet</a></>}
          </div>
        </div>
        <div className="ml-auto flex items-center gap-4">
          <div className="hidden items-center gap-3 text-xs lg:flex">
            <span className="text-pass">{p.passed} passed</span>
            {p.partial > 0 && <span className="text-part">{p.partial} partial</span>}
            {p.failed > 0 && <span className="text-fail">{p.failed} failed</span>}
            <span className="text-faint">{p.open} open</span>
          </div>
          <Button variant="outline" icon={<Eye size={18} />} onClick={() => setSheetOpen(true)}>Preview</Button>
          <Button variant="primary" icon={<CloudUpload size={18} />} onClick={() => setDialog('share')}>Share</Button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <LibraryPanel onAdd={(pid) => insertPreset(pid)} onDragState={setDragging} />

        <main className="min-h-0 flex-1 overflow-auto">
          <div className="mx-auto max-w-7xl space-y-3 px-6 py-5">
            {error && <p className="flex items-center gap-2 rounded-lg bg-fail-soft p-3 text-sm text-fail"><AlertCircle size={16} /> {error}</p>}

            {/* Sheet header */}
            <section className="rounded-2xl border border-line bg-surface p-4">
              <div className="grid gap-3 md:grid-cols-[1fr_2fr]">
                <Field label="Client"><input className={inputCls} value={doc.client} onChange={(e) => mutate((d) => ({ ...d, client: e.target.value }))} /></Field>
                <Field label="Interface"><input className={inputCls} value={doc.interfaceName} onChange={(e) => mutate((d) => ({ ...d, interfaceName: e.target.value }))} /></Field>
              </div>
              <div className="mt-3 grid gap-3 md:grid-cols-4">
                <Field label="Flow">
                  <select className={inputCls} value={doc.flow} onChange={(e) => mutate((d) => ({ ...d, flow: e.target.value }))}>
                    {!FLOWS.includes(doc.flow) && <option>{doc.flow}</option>}
                    {FLOWS.map((f) => <option key={f}>{f}</option>)}
                  </select>
                </Field>
                <Field label="Ticket No">
                  <div className="relative">
                    <input className={cx(inputCls, 'pr-10')} value={doc.ticketNo} onChange={(e) => mutate((d) => ({ ...d, ticketNo: e.target.value }))} />
                    {ticketUrl(doc.ticketNo) && (
                      <a href={ticketUrl(doc.ticketNo)!} target="_blank" rel="noreferrer" title="Open the ticket in Redmine" aria-label="Open the ticket in Redmine" className="absolute top-1/2 right-2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-full text-primary hover:bg-hover">
                        <ExternalLink size={16} />
                      </a>
                    )}
                  </div>
                </Field>
                <Field label="Date (in file name)"><input className={inputCls} value={doc.date} onChange={(e) => mutate((d) => ({ ...d, date: e.target.value }))} placeholder="dd-mm-yyyy" /></Field>
                <Field label="Owner"><OwnerSelect value={ownerOf(doc)} onChange={(v) => mutate((d) => ({ ...d, owner: v }))} /></Field>
              </div>
              <button onClick={() => setShowNotes(!showNotes)} className="mt-3 flex items-center gap-1 text-xs font-medium text-primary">
                <ChevronDown size={14} className={cx('transition-transform', !showNotes && '-rotate-90')} /> Ticket details {doc.ticketNotes ? '' : '(empty)'}
              </button>
              {showNotes && <AutoText className="mt-2 min-h-20" value={doc.ticketNotes} onChange={(e) => mutate((d) => ({ ...d, ticketNotes: e.target.value }))} placeholder="Paste the Redmine description and comments here for reference." />}
            </section>

            {/* Steps with drop zones */}
            <DropZone active={dragging} onDrop={(t) => (t.preset ? insertPreset(t.preset, 0) : t.step && moveStep(t.step, 0))} />
            {doc.steps.map((s, i) => (
              <div key={s.id} id={`step-${s.id}`} className="space-y-3">
                <StepCard
                  step={s}
                  number={numbers[i] ?? null}
                  isFirst={i === 0}
                  isLast={i === doc.steps.length - 1}
                  allTcIds={allTcIds}
                  evidence={evidenceMap}
                  expanded={expanded}
                  onToggleCase={(cid) => setExpanded((x) => {
                    if (x.has(cid)) return new Set()
                    // one case open at a time: keep the newly opened one in view after the previous one collapses
                    requestAnimationFrame(() => document.getElementById(`case-${cid}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
                    return new Set([cid])
                  })}
                  onViewImage={setViewing}
                  onDragState={setDragging}
                  actions={stepActions(s, i)}
                  steps={stepList}
                  copied={copiedCase ? copiedCase.tcId || 'test case' : null}
                />
                <DropZone active={dragging} onDrop={(t) => (t.preset ? insertPreset(t.preset, i + 1) : t.step && moveStep(t.step, i + 1))} />
              </div>
            ))}
            {!doc.steps.length && <p className="rounded-2xl border-2 border-dashed border-line p-10 text-center text-muted">Drag steps here from the library on the left.</p>}
          </div>
        </main>
      </div>

      {redactQueue[0] && (
        <RedactDialog
          key={redactQueue[0].image.id}
          image={redactQueue[0].image}
          note={redactQueue.length > 1 ? `Screenshot 1 of ${redactQueue.length}` : undefined}
          onApply={(masked) => attachMasked(redactQueue[0]!, masked)}
          onSkip={() => setRedactQueue((q) => q.slice(1))}
        />
      )}
      {viewing && (
        <Dialog title={viewing.name} onClose={() => setViewing(null)} wide>
          <img src={viewing.dataUrl} alt={viewing.name} className="mx-auto max-w-full" />
        </Dialog>
      )}
      {sheetOpen && (
        <SheetEditor doc={doc} mutate={mutate} onAddImages={addImages} onClose={() => setSheetOpen(false)} onShare={() => setDialog('share')} />
      )}
      {dialog === 'share' && (
        <ShareDialog
          doc={doc}
          onClose={() => setDialog(null)}
          onJump={(caseId) => {
            setSheetOpen(false)
            setDialog(null)
            setExpanded(new Set([caseId]))
            setTimeout(() => document.getElementById(`case-${caseId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60)
          }}
          onSaved={(drive, opened, warning) => {
            mutate((d) => ({ ...d, drive }))
            setDialog(null)
            setToast(warning
              ? <span>{warning} <a className="font-medium text-[#a8c7fa] underline" href={drive.link} target="_blank" rel="noreferrer">Open sheet</a></span>
              : opened
              ? <span>Opened in Google Sheets (new tab).</span>
              : <span>Your Google Sheet is ready. <a className="font-medium text-[#a8c7fa] underline" href={drive.link} target="_blank" rel="noreferrer">Open in Google Sheets</a></span>)
          }}
          onDownloaded={(where) => { setDialog(null); setToast(where ? `Downloaded .xlsx · copy saved to ${where}` : 'Downloaded .xlsx') }}
        />
      )}
      {toast && <Toast onClose={() => setToast(null)}>{toast}</Toast>}
    </div>
  )
}

function DropZone({ active, onDrop }: { active: boolean; onDrop: (t: { preset?: string; step?: string }) => void }) {
  const [over, setOver] = useState(false)
  const accepts = (e: DragEvent) => e.dataTransfer.types.includes(DND_PRESET) || e.dataTransfer.types.includes(DND_STEP)
  return (
    <div
      onDragOver={(e) => { if (accepts(e)) { e.preventDefault(); setOver(true) } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        onDrop({ preset: e.dataTransfer.getData(DND_PRESET) || undefined, step: e.dataTransfer.getData(DND_STEP) || undefined })
      }}
      className={cx('rounded-xl transition-all', active ? 'h-12 border-2 border-dashed' : 'h-0', over ? 'border-primary bg-primary-soft/50' : 'border-line')}
    >
      {active && <div className="grid h-full place-items-center text-xs text-muted">Drop here</div>}
    </div>
  )
}

/** Content of the sheet as last put in Google Sheets. Bump the suffix when the upload itself changes (v2: links between tabs; v3: clean text, DB masking). */
const driveHash = (doc: QaDoc) => `${hash(fingerprint(doc))}:v3`

function ShareDialog({ doc, onClose, onJump, onSaved, onDownloaded }: {
  doc: QaDoc
  onClose: () => void
  onJump: (caseId: string) => void
  onSaved: (d: NonNullable<QaDoc['drive']>, opened: boolean, warning?: string) => void
  onDownloaded: (serverCopy: string | null) => void
}) {
  const issues = useMemo(() => reviewDoc(doc), [doc])
  const [busy, setBusy] = useState<'' | 'drive' | 'xlsx'>('')
  const [error, setError] = useState<string>()
  const errors = issues.filter((i) => i.level === 'error')
  // Google's script ready before the click, so its sign-in window can open straight away.
  // Drive token fetched now (from the server, no Google window), so the click can open the tab at once.
  useEffect(() => { if (driveConfigured()) { void preloadDriveToken(); loadGis().catch(() => undefined) } }, [])

  /**
   * Opens the QA sheet in Google Sheets. Google Sheets can only open a file that is in Drive, so the
   * sheet is put in your Drive first (the same file every time, so the link never changes); when
   * nothing changed since then, the existing Google Sheet just opens.
   */
  const openInSheets = async () => {
    const contentHash = driveHash(doc)
    if (doc.drive?.hash === contentHash) {
      window.open(doc.drive.link, '_blank', 'noopener')
      onClose()
      return
    }
    setBusy('drive')
    setError(undefined)
    // Browsers only allow a new window right after a click, so whatever needs one happens first:
    //  - not yet signed in to Drive: Google's sign-in window (the slow work comes after it);
    //  - signed in: the tab the Google Sheet will open in.
    const signedIn = isSignedIn() || (await preloadDriveToken()) // already loaded when the dialog opened
    const access = signedIn ? null : signIn()
    const tab = signedIn ? window.open('', '_blank') : null
    if (tab) tab.document.write('<title>Opening in Google Sheets…</title><p style="font:16px system-ui,sans-serif;margin:2rem;color:#444">Preparing the Google Sheet…</p>')
    try {
      if (access) await access
      const { buildWorkbook, sheetLinks } = await import('../lib/exportXlsx.ts')
      const blob = await buildWorkbook(doc, { forGoogle: true })
      const { warning, ...r } = await saveToDrive(blob, sheetFileName(doc), doc.drive?.fileId, sheetLinks(doc))
      // Backup copy on the server, as downloaded (with Excel's own links); not worth waiting for.
      void buildWorkbook(doc).then((x) => saveExport(`${sheetFileName(doc)}.xlsx`, x)).catch(() => undefined)
      let opened = false
      if (tab) { tab.location.href = r.link; opened = true } else opened = !!window.open(r.link, '_blank')
      // Links not set: don't mark it up to date, so opening again retries them.
      onSaved({ ...r, savedAt: new Date().toISOString(), hash: warning ? '' : contentHash }, opened, warning)
    } catch (e) {
      tab?.close()
      setError((e as Error).message)
      setBusy('')
    }
  }
  const toXlsx = async () => {
    setBusy('xlsx')
    setError(undefined)
    try {
      const { buildWorkbook, downloadBlob } = await import('../lib/exportXlsx.ts')
      const blob = await buildWorkbook(doc)
      const name = `${sheetFileName(doc)}.xlsx`
      downloadBlob(blob, name)
      const where = await saveExport(name, blob).catch(() => null)
      onDownloaded(where)
    } catch (e) {
      setError(`Could not build the workbook: ${(e as Error).message}`)
      setBusy('')
    }
  }

  return (
    <Dialog
      title="Share QA sheet"
      onClose={onClose}
      footer={<>
        <Button variant="outline" icon={busy === 'xlsx' ? <Loader2 size={18} className="animate-spin" /> : <Download size={18} />} disabled={!!busy} onClick={toXlsx}>Download .xlsx</Button>
        <Button variant="primary" icon={busy === 'drive' ? <Loader2 size={18} className="animate-spin" /> : <ExternalLink size={18} />} disabled={!!busy || !driveConfigured()} onClick={openInSheets} title={driveConfigured() ? 'Opens it as a Google Sheet in a new tab (kept in your Google Drive, same link every time)' : 'Google sign-in is not set up yet (see README)'}>
          {busy === 'drive' ? 'Opening…' : 'Open in Google Sheets'}
        </Button>
      </>}
    >
      <div className="space-y-3 text-sm">
        <p className="text-muted">File name: <b className="text-ink">{sheetFileName(doc)}</b></p>
        {doc.drive && (
          <p className="flex items-center gap-2 text-muted">
            {doc.drive.hash === driveHash(doc) ? 'The Google Sheet is up to date.' : 'Changed since it was last opened in Google Sheets — opening updates it (same link).'}
          </p>
        )}
        {!driveConfigured() && <p className="rounded-lg bg-part-soft p-3 text-part">Google sign-in is not set up yet, so only Download is available. See README → “Google Drive”.</p>}
        {issues.length ? (
          <div className="rounded-2xl border border-line">
            <div className="border-b border-line px-4 py-2 font-medium">
              {errors.length ? `${errors.length} thing${errors.length > 1 ? 's' : ''} to finish` : 'Looks complete'}{issues.length - errors.length ? ` · ${issues.length - errors.length} to check` : ''}
            </div>
            <ul className="max-h-72 overflow-auto py-1">
              {issues.map((i: Issue, k) => (
                <li key={k} className="flex items-start gap-2 px-4 py-1.5">
                  {i.level === 'error' ? <AlertCircle size={16} className="mt-0.5 shrink-0 text-fail" /> : <TriangleAlert size={16} className="mt-0.5 shrink-0 text-part" />}
                  <span className="flex-1">{i.text}</span>
                  {i.caseId && <button className="shrink-0 text-xs font-medium text-primary hover:underline" onClick={() => onJump(i.caseId!)}>Go to</button>}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="flex items-center gap-2 rounded-lg bg-pass-soft p-3 text-pass"><Check size={16} /> Every test case has a status and evidence.</p>
        )}
        {error && <p className="rounded-lg bg-fail-soft p-3 text-fail">{error}</p>}
      </div>
    </Dialog>
  )
}
