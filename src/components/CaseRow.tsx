import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, ArrowLeft, ArrowRight, ChevronRight, Copy, CopyPlus, EyeOff, GripVertical, ImagePlus, Image as ImageIcon, Link2, MoreVertical, MoveRight, ShieldAlert, Trash2, X } from 'lucide-react'
import { AutoText, Collapse, cx, Field, IconButton, Skeleton, STATUS_STYLE } from './ui.tsx'
import { imagesFrom } from '../lib/images.ts'
import { hasSecrets, maskSecrets } from '../lib/mask.ts'
import { STATUSES, TEST_TYPES, type Evidence, type Status, type TestCase } from '../lib/types.ts'

const SHORT: Record<Exclude<Status, ''>, string> = { Passed: 'Pass', 'Partially passed': 'Partial', Failed: 'Fail' }

/** Drag type for test cases (between steps too). */
export const DND_CASE = 'application/x-qa-case'
/** Holding Ctrl (or ⌥ / ⌘) while dropping copies instead of moving. */
export const copyKey = (e: { ctrlKey: boolean; altKey: boolean; metaKey: boolean }) => e.ctrlKey || e.altKey || e.metaKey

export interface CaseMoves {
  steps: { id: string; title: string }[]
  currentStepId: string
  onDropCase: (draggedId: string, copy: boolean) => void
  onCopy: () => void
  onDuplicate: () => void
  onMoveTo: (stepId: string) => void
}

/** The test cases before and after this one in the sheet (across steps), for the buttons at the bottom. */
export interface CaseNav {
  prev?: { label: string; go: () => void }
  next?: { label: string; go: () => void }
  /** "4 of 12" */
  position: string
}

/** This case's ID is also used by another test case in the sheet; `suggest` is the next free one. */
export interface RepeatedId { suggest?: string }

export function CaseRow({ c, images, uses, expanded, active, onActivate, onToggle, onChange, onRemove, onAddImages, onRemoveImage, onMaskImage, onViewImage, onLinkImage, moves, nav, repeated }: {
  c: TestCase
  repeated?: RepeatedId
  images: Evidence[]
  /** How many test cases use each screenshot. */
  uses: Map<string, number>
  expanded: boolean
  /** Ctrl+V with a screenshot goes to this test case (Builder listens to the whole page). */
  active: boolean
  onActivate: () => void
  onToggle: () => void
  onLinkImage: (e: Evidence) => void
  onChange: (patch: Partial<TestCase>) => void
  onRemove: () => void
  onAddImages: (files: File[]) => void
  onRemoveImage: (id: string) => void
  onMaskImage: (e: Evidence) => void
  onViewImage: (e: Evidence) => void
  moves: CaseMoves
  nav?: CaseNav
}) {
  const [over, setOver] = useState(false)
  const [dropOver, setDropOver] = useState(false)
  const [menu, setMenu] = useState<null | 'main' | 'move'>(null)
  // Opens upwards when there is no room below (last rows of the page).
  const [menuUp, setMenuUp] = useState(false)
  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(null)
    window.addEventListener('click', close)
    return () => window.removeEventListener('click', close)
  }, [menu])
  const fileRef = useRef<HTMLInputElement>(null)
  const summary = (c.input || c.expected).split('\n').find((l) => l.trim()) ?? ''

  return (
    <div
      id={`case-${c.id}`}
      className={cx('border-t border-line first:border-t-0', expanded && 'bg-[#fafbfd]', dropOver && 'shadow-[inset_0_2px_0_var(--color-primary)]')}
      // Clicking or typing in an open test case makes it the one screenshots are pasted into.
      onPointerDown={() => { if (expanded && !active) onActivate() }}
      onFocus={() => { if (expanded && !active) onActivate() }}
      onDragOver={(e) => { if (e.dataTransfer.types.includes(DND_CASE)) { e.preventDefault(); e.dataTransfer.dropEffect = copyKey(e) ? 'copy' : 'move'; setDropOver(true) } }}
      onDragLeave={() => setDropOver(false)}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes(DND_CASE)) return
        e.preventDefault()
        setDropOver(false)
        const id = e.dataTransfer.getData(DND_CASE)
        if (id && (id !== c.id || copyKey(e))) moves.onDropCase(id, copyKey(e))
      }}
    >
      {/* Summary line — always visible */}
      <div className="group/case flex items-center gap-2 py-1.5 pr-3 pl-1">
        <span
          draggable
          onDragStart={(e) => { e.stopPropagation(); e.dataTransfer.setData(DND_CASE, c.id); e.dataTransfer.effectAllowed = 'copyMove' }}
          title="Drag to move this test case — onto another step too. Hold Ctrl while dropping to copy."
          className="grid h-7 w-5 shrink-0 cursor-grab place-items-center text-faint opacity-40 group-hover/case:opacity-100 active:cursor-grabbing"
        ><GripVertical size={16} /></span>
        <IconButton label={expanded ? 'Collapse' : 'Expand'} onClick={onToggle} className="h-7 w-7">
          <ChevronRight size={16} className={cx('transition-transform', expanded && 'rotate-90')} />
        </IconButton>
        <button onClick={onToggle} className="flex min-w-0 flex-1 items-center gap-3 text-left">
          <span className={cx('flex w-32 shrink-0 items-center gap-1 truncate font-mono text-xs', repeated ? 'text-fail' : 'text-primary')} title={repeated ? 'This ID is used by another test case too' : undefined}>{repeated && <AlertTriangle size={12} className="shrink-0" aria-label="Repeated ID" />}{c.tcId || '(no ID)'}</span>
          <span className="truncate text-sm text-ink">{summary || <i className="text-faint">Not written yet</i>}</span>
        </button>
        <span className="hidden shrink-0 rounded-md bg-pill px-1.5 py-0.5 text-[11px] text-muted md:inline">{c.testType}</span>
        {images.length > 0 && (
          <span className="flex shrink-0 items-center gap-1 text-xs text-muted" title={`${images.length} screenshot(s)`}>
            <ImageIcon size={14} /> {images.length}
          </span>
        )}
        <div className="flex shrink-0 overflow-hidden rounded-full border border-line" role="radiogroup" aria-label="Status">
          {STATUSES.map((s) => (
            <button
              key={s}
              role="radio"
              aria-checked={c.status === s}
              onClick={() => onChange({ status: c.status === s ? '' : s })}
              className={cx('h-7 border-l border-line px-2.5 text-xs first:border-l-0', c.status === s ? cx(STATUS_STYLE[s], 'font-medium') : 'text-muted hover:bg-hover')}
            >
              {SHORT[s]}
            </button>
          ))}
        </div>
        <div className="relative">
          <IconButton label="More" className="h-7 w-7" onClick={(e) => { e.stopPropagation(); setMenuUp(window.innerHeight - e.currentTarget.getBoundingClientRect().bottom < 340); setMenu(menu ? null : 'main') }}><MoreVertical size={16} /></IconButton>
          {menu && (
            <div className={cx('absolute right-0 z-30 max-h-80 w-60 overflow-auto rounded-lg bg-white py-1.5 text-sm shadow-[0_2px_6px_2px_rgba(0,0,0,.15)]', menuUp ? 'qa-menu-up bottom-8' : 'qa-menu top-8')} onClick={(e) => e.stopPropagation()}>
              {menu === 'main' ? (
                <>
                  <CaseMenuBtn icon={<Copy size={16} />} onClick={() => { moves.onCopy(); setMenu(null) }}>Copy test case</CaseMenuBtn>
                  <CaseMenuBtn icon={<CopyPlus size={16} />} onClick={() => { moves.onDuplicate(); setMenu(null) }}>Duplicate</CaseMenuBtn>
                  <CaseMenuBtn icon={<MoveRight size={16} />} disabled={moves.steps.length < 2} onClick={() => setMenu('move')}>Move to step…</CaseMenuBtn>
                  <div className="my-1 border-t border-line" />
                  <CaseMenuBtn icon={<Trash2 size={16} />} danger onClick={() => { onRemove(); setMenu(null) }}>Delete</CaseMenuBtn>
                </>
              ) : (
                <>
                  <div className="px-4 py-1 text-xs text-muted">Move {c.tcId || 'test case'} to</div>
                  {moves.steps.map((s) => (
                    <CaseMenuBtn key={s.id} disabled={s.id === moves.currentStepId} onClick={() => { moves.onMoveTo(s.id); setMenu(null) }}>{s.title}</CaseMenuBtn>
                  ))}
                </>
              )}
            </div>
          )}
        </div>
      </div>

      <Collapse open={expanded}>
        <div className="space-y-3 px-6 pt-1 pb-0 md:pl-12">
          <div className="grid gap-3 md:grid-cols-[10rem_9rem_1fr]">
            <Field label="Test case ID">
              <input value={c.tcId} onChange={(e) => onChange({ tcId: e.target.value })} aria-invalid={!!repeated} className={cx('h-9 w-full rounded-lg border bg-white px-2 font-mono text-xs focus:outline-none', repeated ? 'border-fail focus:border-fail' : 'border-line focus:border-primary')} />
              {repeated && (
                <div className="mt-1 text-xs text-fail" role="alert">
                  Already used in this sheet.
                  {repeated.suggest && <> <button type="button" onClick={() => onChange({ tcId: repeated.suggest })} className="font-medium text-primary hover:underline">Use {repeated.suggest}</button></>}
                </div>
              )}
            </Field>
            <Field label="Test type">
              <select value={c.testType} onChange={(e) => onChange({ testType: e.target.value as TestCase['testType'] })} className="h-9 w-full rounded-lg border border-line bg-white px-2 text-sm">
                {TEST_TYPES.map((t) => <option key={t}>{t}</option>)}
              </select>
            </Field>
            <Field label="Remarks"><AutoText value={c.remarks} maxHeight={120} onChange={(e) => onChange({ remarks: e.target.value })} /></Field>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="Input"><AutoText value={c.input} maxHeight={220} onChange={(e) => onChange({ input: e.target.value })} className="min-h-20" /></Field>
            <Field label="Expected output"><AutoText value={c.expected} maxHeight={220} onChange={(e) => onChange({ expected: e.target.value })} className="min-h-20" /></Field>
          </div>
          <Field
            label="Actual output"
            hint={hasSecrets(c.actual) ? (
              <span className="flex items-center gap-1.5 text-part">
                <ShieldAlert size={14} /> Looks like it contains credentials. They are masked in the sheet.
                <button className="font-medium text-primary underline" onClick={() => onChange({ actual: maskSecrets(c.actual) })}>Mask here too</button>
              </span>
            ) : 'Paste the response / log. Tokens and passwords are masked automatically.'}
          >
            <AutoText value={c.actual} onChange={(e) => onChange({ actual: e.target.value })} onBlur={() => hasSecrets(c.actual) && onChange({ actual: maskSecrets(c.actual) })} maxHeight={300} className="min-h-24 font-mono text-xs" />
          </Field>

          {/* Evidence */}
          <div>
            <span className="mb-1 block text-xs font-medium text-muted">Screenshots (exported to their own sheet; secrets are hidden before attaching)</span>
            <div className="flex flex-wrap gap-2">
              {images.map((img) => (
                <div key={img.id} className="group relative h-20 w-32 overflow-hidden rounded-lg border border-line bg-white">
                  {img.dataUrl
                    ? <button onClick={() => onViewImage(img)} className="h-full w-full"><img src={img.dataUrl} alt={img.name} className="h-full w-full object-cover object-top" /></button>
                    : <Skeleton className="h-full w-full rounded-none" />}
                  <span className={cx('absolute top-1 left-1 hidden gap-1', img.dataUrl && 'group-hover:flex')}>
                    <button onClick={() => onMaskImage(img)} aria-label="Hide secrets in screenshot" title="Hide secrets" className="flex h-6 items-center gap-1 rounded-full bg-black/60 px-2 text-[11px] text-white"><EyeOff size={12} /> Hide</button>
                    <button onClick={() => onLinkImage(img)} aria-label="Use for other test cases" title="Use this screenshot for other test cases too" className="flex h-6 items-center gap-1 rounded-full bg-black/60 px-2 text-[11px] text-white"><Link2 size={12} /> Link</button>
                  </span>
                  {(uses.get(img.id) ?? 0) > 1 && (
                    <button onClick={() => onLinkImage(img)} title="This screenshot is evidence for more test cases — click to see which" className="absolute bottom-1 left-1 flex h-5 items-center gap-1 rounded-full bg-primary px-1.5 text-[10px] font-medium text-white">
                      <Link2 size={11} /> {uses.get(img.id)} test cases
                    </button>
                  )}
                  <button onClick={() => onRemoveImage(img.id)} aria-label="Remove screenshot" className="absolute top-1 right-1 hidden h-6 w-6 place-items-center rounded-full bg-black/60 text-white group-hover:grid"><X size={14} /></button>
                </div>
              ))}
              <div
                tabIndex={0}
                onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true) } }}
                onDragLeave={() => setOver(false)}
                onDrop={(e) => { e.preventDefault(); setOver(false); onAddImages(imagesFrom(e.dataTransfer)) }}
                onClick={() => fileRef.current?.click()}
                onKeyDown={(e) => e.key === 'Enter' && fileRef.current?.click()}
                title="Secrets are hidden before attaching" className={cx('flex h-20 w-56 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-lg border-2 border-dashed text-center text-xs text-muted focus:border-primary focus:outline-none', over ? 'border-primary bg-primary-soft/40' : 'border-line hover:bg-hover')}
              >
                <ImagePlus size={18} className="text-primary" />
                <span><b>Ctrl+V</b> to paste a screenshot{active ? ' here' : ''}<br />or drop / click to choose</span>
              </div>
              <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => { onAddImages([...(e.target.files ?? [])]); e.target.value = '' }} />
            </div>
          </div>
          {/* Bottom row: previous / next test case, then (set apart) remove. */}
          <div className="sticky bottom-0 z-10 -mx-6 flex flex-wrap items-center gap-x-10 gap-y-2 border-t border-line bg-[#fafbfd]/95 px-6 py-2.5 backdrop-blur md:-ml-12 md:pl-12">
            {nav && (
              <nav aria-label="Go to another test case" className="flex min-w-0 flex-1 items-center gap-2">
                <button disabled={!nav.prev} onClick={nav.prev?.go} title={nav.prev ? `Open ${nav.prev.label}` : 'This is the first test case'} className="flex min-w-0 items-center gap-1.5 rounded-full border border-primary/30 bg-primary-soft px-3 py-1.5 text-sm font-medium text-[#001d35] hover:border-primary disabled:border-line disabled:bg-pill disabled:font-normal disabled:text-faint">
                  <ArrowLeft size={16} className="shrink-0" /> <span className="shrink-0">Previous</span>{nav.prev && <span className="hidden min-w-0 truncate font-normal xl:inline">{nav.prev.label}</span>}
                </button>
                <span className="shrink-0 rounded-full bg-pill px-2.5 py-1 text-xs text-muted">Test case {nav.position}</span>
                <button disabled={!nav.next} onClick={nav.next?.go} title={nav.next ? `Open ${nav.next.label}` : 'This is the last test case'} className="flex min-w-0 items-center gap-1.5 rounded-full bg-primary px-3 py-1.5 text-sm font-medium text-white shadow-sm hover:opacity-90 disabled:bg-pill disabled:font-normal disabled:text-faint disabled:shadow-none">
                  <span className="shrink-0">Next</span>{nav.next && <span className="hidden min-w-0 truncate font-normal opacity-90 xl:inline">{nav.next.label}</span>} <ArrowRight size={16} className="shrink-0" />
                </button>
              </nav>
            )}
            <button onClick={onRemove} className="ml-auto flex shrink-0 items-center gap-1.5 rounded-full border border-fail/30 bg-fail-soft px-3 py-1.5 text-sm text-fail hover:border-fail"><Trash2 size={15} /> Remove test case</button>
          </div>
        </div>
      </Collapse>
    </div>
  )
}

function CaseMenuBtn({ icon, children, onClick, disabled, danger }: { icon?: ReactNode; children: ReactNode; onClick: () => void; disabled?: boolean; danger?: boolean }) {
  return (
    <button disabled={disabled} onClick={onClick} className={cx('flex w-full items-center gap-3 px-4 py-1.5 text-left hover:bg-hover disabled:opacity-40', danger && 'text-fail')}>
      <span className="w-4 text-muted">{icon}</span>
      <span className="truncate">{children}</span>
    </button>
  )
}
