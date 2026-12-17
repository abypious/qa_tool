import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { AlertCircle, ArrowLeft, Check, ChevronDown, CloudUpload, Download, ExternalLink, Eye, FileSpreadsheet, LayoutGrid, List, Loader2, TriangleAlert } from 'lucide-react'
import { go } from '../App.tsx'
import { LibraryPanel, DND_PRESET, DND_STEP } from '../components/LibraryPanel.tsx'
import { StepCard, type StepActions } from '../components/StepCard.tsx'
import { AutoText, BuilderSkeleton, Button, cx, Dialog, Field, inputCls, Toast, OwnerSelect } from '../components/ui.tsx'
import { SheetEditor } from './SheetEditor.tsx'
import { takeNotice } from '../lib/notice.ts'
import { copyCase, findCase, moveCase, removeCase, removeImage } from '../lib/docOps.ts'
import { RedactDialog } from '../components/RedactDialog.tsx'
import { reviewDoc, type Issue } from '../lib/checks.ts'
import { FLOWS } from '../lib/detect.ts'
import { driveConfigured, isSignedIn, loadGis, preloadDriveToken, saveToDrive, signIn } from '../lib/drive.ts'
import { fingerprint, hash } from '../lib/dupes.ts'
import { imagesFrom, readImage } from '../lib/images.ts'
import { STAGE, stageOf } from '../lib/stage.ts'
import { PresetIcon } from '../components/PresetIcon.tsx'
import { apiSide, idsOutside, presetById, sideTcId, stepFromPreset, tagApiCases, uniqueTcIds, useLibrary } from '../lib/library.ts'
import { backupSync, getDoc, loadImages, saveDoc, saveExport } from '../lib/store.ts'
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
  // The test case a pasted screenshot goes to: the one opened last (not wherever the keyboard focus was left).
  const [activeCase, setActiveCase] = useState<string | null>(null)
  const openCase = useCallback((caseId: string) => { setExpanded(new Set([caseId])); setActiveCase(caseId) }, [])
  // Screenshot being linked to more test cases.
  const [linking, setLinking] = useState<Evidence | null>(null)
  // List: every step one under the other. Blocks: a tile per step; the chosen one opens below.
  const [view, setView] = useState<'list' | 'blocks'>(() => (localStorage.getItem('qa.builderView') === 'blocks' ? 'blocks' : 'list'))
  const [chosenStep, setChosenStep] = useState<string | null>(null)
  useEffect(() => { localStorage.setItem('qa.builderView', view) }, [view])
  const loaded = useRef(false)

  // Load
  useEffect(() => {
    let live = true
    // The text first; the screenshots fill in as they arrive (grey boxes until then).
    getDoc(id, { lazyImages: true }).then((d) => {
      if (!live) return
      setDoc(d ?? null); setShowNotes(!!d?.ticketNotes); const n = takeNotice(); if (n) setToast(n)
      if (!d) return
      lastSaved.current = saveSig(d)
      const waiting = d.evidence.filter((e) => !e.dataUrl && e.file).length
      setImagesLeft(waiting)
      if (waiting) void loadImages(id, d.evidence, (img) => {
        if (!live) return
        setImagesLeft((n) => Math.max(0, n - 1))
        if (img.dataUrl) setDoc((cur) => cur && { ...cur, evidence: cur.evidence.map((x) => (x.id === img.id && !x.dataUrl ? { ...x, dataUrl: img.dataUrl } : x)) })
      })
    }, (e: Error) => setError(e.message))
    return () => { live = false }
  }, [id])
  const [imagesLeft, setImagesLeft] = useState(0)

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
  // Only real changes are saved (a screenshot arriving from the server is not one).
  const lastSaved = useRef('')
  useEffect(() => {
    if (!doc) return
    if (!loaded.current) { loaded.current = true; return }
    const sig = saveSig(doc)
    if (sig === lastSaved.current) return
    lastSaved.current = sig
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
    const fresh = stepFromPreset(presetId)
    mutate((d) => {
      const steps = [...d.steps]
      // Its test case numbers must not repeat ones already in the sheet.
      steps.splice(index ?? steps.length, 0, uniqueTcIds(fresh, d.steps.flatMap((s) => s.cases.map((c) => c.tcId))))
      return { ...d, steps }
    })
    setTimeout(() => document.getElementById(`step-${fresh.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 50)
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
      // Found by id wherever the case is now (it may have moved while the screenshot was being checked).
      // A screenshot with secrets hidden replaces it in every test case it is linked to.
      steps: d.steps.map((s) => ({
        ...s,
        cases: s.cases.map((c) => item.replaces
          ? (c.evidence.includes(item.replaces) ? { ...c, evidence: c.evidence.map((x) => (x === item.replaces ? masked.id : x)) } : c)
          : (c.id === item.caseId ? { ...c, evidence: [...c.evidence, masked.id] } : c)),
      })),
    }))
    setRedactQueue((q) => q.slice(1))
    setToast(item.replaces ? 'Screenshot updated' : 'Screenshot added')
  }, [mutate])

  // Ctrl+V with a screenshot anywhere on the page goes to the open test case.
  const pasteState = useRef({ doc, expanded, activeCase, busy: false })
  pasteState.current = { doc, expanded, activeCase, busy: sheetOpen || !!dialog || !!viewing || !!linking || redactQueue.length > 0 }
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const { doc: d, expanded: open, activeCase: active, busy } = pasteState.current
      if (busy || !d) return // the sheet preview and dialogs handle their own pastes
      const files = imagesFrom(e.clipboardData)
      if (!files.length) return
      // Cells copied from Excel come with a picture of them too: in a text field, paste the text.
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT') && e.clipboardData?.getData('text/plain')) return
      e.preventDefault()
      const target = active && open.has(active) ? active : open.size === 1 ? [...open][0]! : null
      const found = target ? findCase(d, target) : undefined
      if (!found) { setToast('Open the test case the screenshot is for, then paste it'); return }
      void addImages(found.step.id, found.c.id, files)
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [addImages])

  // How many test cases use each screenshot.
  const imageUses = useMemo(() => {
    const m = new Map<string, number>()
    for (const s of doc?.steps ?? []) for (const c of s.cases) for (const id of c.evidence) m.set(id, (m.get(id) ?? 0) + 1)
    return m
  }, [doc?.steps])

  const evidenceMap = useMemo(() => new Map((doc?.evidence ?? []).map((e) => [e.id, e])), [doc?.evidence])
  const stepList = useMemo(() => (doc?.steps ?? []).map((s) => ({ id: s.id, title: s.title })), [doc?.steps])
  const allTcIds = useMemo(() => (doc?.steps ?? []).flatMap((s) => s.cases.map((c) => c.tcId)), [doc?.steps])

  if (doc === undefined) return error ? <div className="grid h-full place-items-center p-6 text-center text-fail">{error}</div> : <BuilderSkeleton />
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
    // The URL tells whose API it is: its API test cases become TC_BZ_API_… (Bizom) or TC_CL_API_… (client).
    setApi: (apiUsed) => mutate((d) => ({ ...d, steps: d.steps.map((s) => (s.id === step.id ? uniqueTcIds(tagApiCases({ ...s, apiUsed }), idsOutside(d.steps, s.id)) : s)) })),
    addCase: (c) => {
      mutate((d) => ({
        ...d,
        steps: d.steps.map((s) => {
          if (s.id !== step.id) return s
          const named = presetById(s.presetId)?.apiLabel === 'API URL' ? { ...c, tcId: sideTcId(c.tcId, apiSide(s.apiUsed)) } : c
          // A number already in the sheet gets the next free one.
          const [unique] = uniqueTcIds({ ...s, cases: [named] }, d.steps.flatMap((x) => x.cases.map((y) => y.tcId))).cases
          return { ...s, cases: [...s.cases, unique!] }
        }),
      }))
      openCase(c.id)
    },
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
      setTimeout(() => openCase(id))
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
      setTimeout(() => openCase(id))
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
      steps.splice(index + 1, 0, uniqueTcIds(copy, d.steps.flatMap((s) => s.cases.map((c) => c.tcId))))
      return { ...d, steps }
    }),
    move: (delta) => moveStep(step.id, delta < 0 ? index - 1 : index + 2),
  })

  const p = progress(doc)
  // Blocks view: the chosen step (the first one until a block is clicked).
  const shownStep = doc.steps.find((s) => s.id === chosenStep) ?? doc.steps[0]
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
            {imagesLeft > 0 && <><Loader2 size={12} className="animate-spin" /> Loading {imagesLeft} screenshot{imagesLeft === 1 ? '' : 's'} · </>}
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
            {doc.steps.length > 0 && (
              <div className="flex items-center gap-3 pt-1">
                <span className="text-xs font-medium text-muted">{doc.steps.length} step{doc.steps.length > 1 ? 's' : ''}</span>
                <div className="ml-auto flex overflow-hidden rounded-full border border-line bg-surface" role="radiogroup" aria-label="Show steps as">
                  {([['list', 'List', <List size={15} key="l" />], ['blocks', 'Blocks', <LayoutGrid size={15} key="b" />]] as const).map(([v, label, icon]) => (
                    <button key={v} role="radio" aria-checked={view === v} onClick={() => setView(v)} className={cx('flex h-8 items-center gap-1.5 border-l border-line px-3 text-xs first:border-l-0', view === v ? 'bg-primary-soft font-medium text-[#001d35]' : 'text-muted hover:bg-hover')}>
                      {icon} {label}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {view === 'blocks' && doc.steps.length > 0 && (
              <StepBlocks
                steps={doc.steps}
                numbers={numbers}
                chosen={shownStep?.id ?? null}
                onChoose={setChosenStep}
              />
            )}
            {view === 'list' && <DropZone active={dragging} onDrop={(t) => (t.preset ? insertPreset(t.preset, 0) : t.step && moveStep(t.step, 0))} />}
            {doc.steps.map((s, i) => (view === 'list' || s.id === shownStep?.id) && (
              <div key={s.id} id={`step-${s.id}`} className="space-y-3">
                <StepCard
                  step={s}
                  number={numbers[i] ?? null}
                  isFirst={i === 0}
                  isLast={i === doc.steps.length - 1}
                  allTcIds={allTcIds}
                  evidence={evidenceMap}
                  imageUses={imageUses}
                  expanded={expanded}
                  activeCase={activeCase}
                  onActivateCase={setActiveCase}
                  onToggleCase={(cid) => {
                    if (expanded.has(cid)) { setExpanded(new Set()); return }
                    // one case open at a time: keep the newly opened one in view after the previous one collapses
                    openCase(cid)
                    requestAnimationFrame(() => document.getElementById(`case-${cid}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
                  }}
                  onViewImage={setViewing}
                  onLinkImage={setLinking}
                  onDragState={setDragging}
                  actions={stepActions(s, i)}
                  steps={stepList}
                  copied={copiedCase ? copiedCase.tcId || 'test case' : null}
                />
                {view === 'list' && <DropZone active={dragging} onDrop={(t) => (t.preset ? insertPreset(t.preset, i + 1) : t.step && moveStep(t.step, i + 1))} />}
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
      {linking && (
        <LinkImageDialog
          doc={doc}
          image={linking}
          onToggle={(caseId, on) => mutate((d) => {
            const f = findCase(d, caseId)
            if (!f) return d
            if (!on) return removeImage(d, linking.id, caseId)
            if (f.c.evidence.includes(linking.id)) return d
            return { ...d, steps: d.steps.map((s) => ({ ...s, cases: s.cases.map((c) => (c.id === caseId ? { ...c, evidence: [...c.evidence, linking.id] } : c)) })) }
          })}
          onClose={() => setLinking(null)}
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
          imagesLeft={imagesLeft}
          onClose={() => setDialog(null)}
          onJump={(caseId) => {
            setSheetOpen(false)
            setDialog(null)
            openCase(caseId)
            const f = findCase(doc, caseId)
            if (f) setChosenStep(f.step.id)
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

/** What a save stores: everything but the screenshot pictures (those are saved once, when added). */
function saveSig(d: QaDoc): string {
  return JSON.stringify({ ...d, evidence: d.evidence.map((e) => [e.id, e.name, e.width, e.height]) })
}

/** Content of the sheet as last put in Google Sheets. Bump the suffix when the upload itself changes (v2: links between tabs; v3: clean text, DB masking). */
const driveHash = (doc: QaDoc) => `${hash(fingerprint(doc))}:v3`

function ShareDialog({ doc, imagesLeft, onClose, onJump, onSaved, onDownloaded }: {
  doc: QaDoc
  /** Screenshots still downloading: the workbook waits for them. */
  imagesLeft: number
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
        <Button variant="outline" icon={busy === 'xlsx' ? <Loader2 size={18} className="animate-spin" /> : <Download size={18} />} disabled={!!busy || imagesLeft > 0} onClick={toXlsx}>Download .xlsx</Button>
        <Button variant="primary" icon={busy === 'drive' ? <Loader2 size={18} className="animate-spin" /> : <ExternalLink size={18} />} disabled={!!busy || imagesLeft > 0 || !driveConfigured()} onClick={openInSheets} title={driveConfigured() ? 'Opens it as a Google Sheet in a new tab (kept in your Google Drive, same link every time)' : 'Google sign-in is not set up yet (see README)'}>
          {busy === 'drive' ? 'Opening…' : 'Open in Google Sheets'}
        </Button>
      </>}
    >
      <div className="space-y-3 text-sm">
        <p className="text-muted">File name: <b className="text-ink">{sheetFileName(doc)}</b></p>
        {imagesLeft > 0 && <p className="flex items-center gap-2 text-muted"><Loader2 size={14} className="animate-spin" /> Loading {imagesLeft} screenshot{imagesLeft === 1 ? '' : 's'} — the sheet can be shared once they are in.</p>}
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

/** A tile per step, coloured by what it does; clicking one opens that step below. */
function StepBlocks({ steps, numbers, chosen, onChoose }: { steps: Step[]; numbers: (number | null)[]; chosen: string | null; onChoose: (id: string) => void }) {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-2.5">
      {steps.map((s, i) => {
        const c = STAGE[stageOf(s.presetId)]
        const done = s.cases.filter((x) => x.status).length
        const failed = s.cases.some((x) => x.status === 'Failed')
        const on = s.id === chosen
        return (
          <button
            key={s.id}
            onClick={() => onChoose(s.id)}
            aria-pressed={on}
            style={{ borderColor: on ? c.edge : undefined, boxShadow: on ? `0 0 0 2px ${c.edge}` : undefined, background: on ? c.soft : undefined }}
            className="flex flex-col gap-2 rounded-2xl border border-line border-l-4 bg-surface p-3 text-left transition-shadow hover:shadow-md"
          >
            <span className="flex items-center gap-2">
              <PresetIcon id={s.presetId} size="sm" />
              <span className="min-w-0">
                <span className="block text-[11px] font-medium uppercase tracking-wide" style={{ color: c.strong }}>{numbers[i] ? `Step ${numbers[i]} · ${c.label}` : c.label}</span>
                <span className="block truncate text-sm font-medium text-ink">{s.title}</span>
              </span>
            </span>
            <span className="flex items-center gap-2 text-xs text-muted">
              <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-pill">
                <span className="block h-full rounded-full" style={{ width: `${s.cases.length ? (done / s.cases.length) * 100 : 0}%`, background: failed ? '#d93025' : c.edge }} />
              </span>
              {done}/{s.cases.length}
            </span>
          </button>
        )
      })}
    </div>
  )
}

/** Puts one screenshot on more test cases (the same picture is evidence for each of them). */
function LinkImageDialog({ doc, image, onToggle, onClose }: { doc: QaDoc; image: Evidence; onToggle: (caseId: string, on: boolean) => void; onClose: () => void }) {
  const [q, setQ] = useState('')
  const uses = doc.steps.flatMap((s) => s.cases).filter((c) => c.evidence.includes(image.id)).length
  const match = (c: TestCase) => !q.trim() || `${c.tcId} ${c.input} ${c.expected}`.toLowerCase().includes(q.trim().toLowerCase())
  return (
    <Dialog title="Use this screenshot for other test cases" onClose={onClose} footer={<Button variant="primary" onClick={onClose}>Done</Button>}>
      <div className="space-y-3 text-sm">
        <div className="flex items-center gap-3">
          <img src={image.dataUrl} alt={image.name} className="h-16 w-24 shrink-0 rounded-lg border border-line object-cover object-top" />
          <p className="text-muted">Tick every test case this screenshot is evidence for. It is used by <b className="text-ink">{uses}</b> test case{uses === 1 ? '' : 's'}; test cases with exactly the same screenshots share one sheet in the export.</p>
        </div>
        <input autoFocus className={inputCls} placeholder="Find a test case…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="max-h-96 overflow-auto rounded-2xl border border-line">
          {doc.steps.map((s) => {
            const cases = s.cases.filter(match)
            if (!cases.length) return null
            const c0 = STAGE[stageOf(s.presetId)]
            return (
              <div key={s.id}>
                <div className="sticky top-0 border-b border-line px-3 py-1.5 text-xs font-medium" style={{ background: c0.soft, color: c0.strong }}>{s.title}</div>
                {cases.map((c) => {
                  const on = c.evidence.includes(image.id)
                  const last = on && uses === 1
                  return (
                    <label key={c.id} className={cx('flex items-start gap-3 border-b border-line px-3 py-2 last:border-b-0', last ? 'opacity-60' : 'cursor-pointer hover:bg-hover')} title={last ? 'The screenshot has to stay on at least one test case (remove it from the test case instead)' : undefined}>
                      <input type="checkbox" className="mt-0.5" checked={on} disabled={last} onChange={(e) => onToggle(c.id, e.target.checked)} />
                      <span className="w-36 shrink-0 font-mono text-xs text-primary">{c.tcId || '(no ID)'}</span>
                      <span className="min-w-0 flex-1 truncate text-muted">{c.input || c.expected.split('\n')[0] || 'Not written yet'}</span>
                    </label>
                  )
                })}
              </div>
            )
          })}
        </div>
      </div>
    </Dialog>
  )
}
