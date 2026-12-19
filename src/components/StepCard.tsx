import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, ChevronDown, Copy, GripVertical, MoreVertical, Plus, Trash2, ClipboardPaste } from 'lucide-react'
import { CaseRow } from './CaseRow.tsx'
import { PresetIcon } from './PresetIcon.tsx'
import { DND_STEP } from './LibraryPanel.tsx'
import { copyKey, DND_CASE, type CaseNav } from './CaseRow.tsx'
import { AutoText, cx, IconButton } from './ui.tsx'
import { normalizeApiUsed } from '../lib/clean.ts'
import { apiSide, baseTcId, blankCase, caseFrom, freeTcId, nextTcId, presetById, sideTcId, tcIdCounts } from '../lib/library.ts'
import { STAGE, stageOf } from '../lib/stage.ts'
import type { Evidence, Step, TestCase } from '../lib/types.ts'

export interface StepActions {
  rename: (title: string) => void
  setApi: (v: string) => void
  addCase: (c: TestCase) => void
  updateCase: (caseId: string, patch: Partial<TestCase>) => void
  removeCase: (caseId: string) => void
  addImages: (caseId: string, files: File[]) => void
  removeImage: (caseId: string, evId: string) => void
  maskImage: (caseId: string, image: Evidence) => void
  remove: () => void
  duplicate: () => void
  /** Test cases between steps: drop (move, or copy with Ctrl), copy / paste, duplicate, move to another step. */
  dropCase: (draggedId: string, beforeCaseId: string | null, copy: boolean) => void
  copyCase: (caseId: string) => void
  pasteCase: () => void
  duplicateCase: (caseId: string) => void
  moveCaseTo: (caseId: string, stepId: string) => void
  move: (delta: -1 | 1) => void
}

export function StepCard({ step, number, isFirst, isLast, allTcIds, evidence, imageUses, expanded, activeCase, onActivateCase, onToggleCase, onViewImage, onLinkImage, onDragState, actions, steps, copied, caseNav }: {
  step: Step
  number: number | null
  isFirst: boolean
  isLast: boolean
  allTcIds: string[]
  evidence: Map<string, Evidence>
  /** How many test cases use each screenshot. */
  imageUses: Map<string, number>
  expanded: Set<string>
  /** The open test case that a pasted screenshot goes to. */
  activeCase: string | null
  onActivateCase: (id: string) => void
  onToggleCase: (id: string) => void
  /** Previous / next test case buttons inside an open test case. */
  caseNav?: (caseId: string) => CaseNav | undefined
  onViewImage: (e: Evidence) => void
  onLinkImage: (e: Evidence) => void
  onDragState: (dragging: boolean) => void
  actions: StepActions
  /** All steps, for "Move to step". */
  steps: { id: string; title: string }[]
  /** TC ID of a copied test case, if any (shows "Paste"). */
  copied: string | null
}) {
  const [endOver, setEndOver] = useState(false)
  const preset = presetById(step.presetId)
  const [menu, setMenu] = useState(false)
  const [addMenu, setAddMenu] = useState(false)
  const [draggable, setDraggable] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const addRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!menu && !addMenu) return
    const close = (e: MouseEvent) => {
      const t = e.target as Node
      if (!menuRef.current?.contains(t)) setMenu(false)
      if (!addRef.current?.contains(t)) setAddMenu(false)
    }
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [menu, addMenu])

  const stage = STAGE[stageOf(step.presetId)]
  const done = step.cases.filter((c) => c.status).length
  // Extra test cases not in the step yet; API ones named for whose API the URL calls (TC_BZ_API_… / TC_CL_API_…).
  const side = preset?.apiLabel === 'API URL' ? apiSide(step.apiUsed) : undefined
  const extras = (preset?.extras ?? [])
    .filter((x) => !step.cases.some((c) => baseTcId(c.tcId) === baseTcId(x.tcId)))
    .map((x) => ({ ...x, tcId: sideTcId(x.tcId, side) }))
  // A blank test case continues the step's own numbering (TC_CL_API_001 → TC_CL_API_002); checks have a fixed family.
  const idCounts = useMemo(() => tcIdCounts(allTcIds), [allTcIds])
  const repeatedOf = (id: string) => ((idCounts.get(id.trim().toUpperCase()) ?? 0) > 1 ? { suggest: freeTcId(id, allTcIds) } : undefined)
  const lastNumbered = [...step.cases].reverse().find((c) => /_\d+$/.test(c.tcId.trim()))?.tcId.trim()
  const familyPrefix = step.presetId === 'requirement' ? 'TC_REQ_' : step.presetId === 'mapping' ? 'TC_MAP_' : step.presetId === 'job' ? 'TC_JOB_' : step.presetId === 'subloop' ? 'TC_SUB_' : lastNumbered ? lastNumbered.replace(/\d+$/, '') : ''

  return (
    <section
      draggable={draggable}
      onDragStart={(e) => { if (e.target !== e.currentTarget) return; e.dataTransfer.setData(DND_STEP, step.id); e.dataTransfer.effectAllowed = 'move'; onDragState(true) }}
      onDragEnd={() => { setDraggable(false); onDragState(false) }}
      className="rounded-2xl border border-line border-l-4 bg-surface"
      style={{ borderLeftColor: stage.edge }}
    >
      {/* Tinted by what the step does: token, get, post, SFTP file, database or check. Rounded itself (not
          clipped by the card), so menus of the test cases can open past the card's edge. */}
      <header className="flex items-center gap-2 rounded-tl-[12px] rounded-tr-[15px] py-2 pr-2 pl-1" style={{ background: stage.soft }}>
        <span
          onMouseDown={() => setDraggable(true)}
          onMouseUp={() => setDraggable(false)}
          className="grid h-8 w-6 cursor-grab place-items-center text-faint hover:text-muted active:cursor-grabbing"
          title="Drag to reorder"
        >
          <GripVertical size={16} />
        </span>
        <PresetIcon id={step.presetId} size="sm" />
        <span className="rounded-md bg-white/80 px-1.5 py-0.5 text-xs font-medium" style={{ color: stage.strong }}>
          {number ? `Step ${number} · ${stage.label}` : stage.label}
        </span>
        <input
          value={step.title}
          onChange={(e) => actions.rename(e.target.value)}
          aria-label="Step label"
          className="w-40 rounded-md border border-transparent bg-transparent px-1.5 py-1 text-[15px] font-medium hover:border-line hover:bg-white focus:border-primary focus:bg-white focus:outline-none"
        />
        <span className="hidden truncate text-xs text-faint lg:inline">{preset?.name}</span>
        <span className="ml-auto text-xs text-muted">{done}/{step.cases.length} done</span>
        <div className="relative" ref={menuRef}>
          <IconButton label="Step actions" onClick={() => setMenu(!menu)}><MoreVertical size={18} /></IconButton>
          {menu && (
            <div className="qa-menu absolute top-10 right-0 z-20 w-48 rounded-lg bg-white py-2 shadow-[0_2px_6px_2px_rgba(0,0,0,.15)]">
              <MenuBtn icon={<ArrowUp size={16} />} disabled={isFirst} onClick={() => { actions.move(-1); setMenu(false) }}>Move up</MenuBtn>
              <MenuBtn icon={<ArrowDown size={16} />} disabled={isLast} onClick={() => { actions.move(1); setMenu(false) }}>Move down</MenuBtn>
              <MenuBtn icon={<Copy size={16} />} onClick={() => { actions.duplicate(); setMenu(false) }}>Duplicate step</MenuBtn>
              <MenuBtn icon={<Trash2 size={16} />} onClick={() => { actions.remove(); setMenu(false) }}>Remove step</MenuBtn>
            </div>
          )}
        </div>
      </header>

      {(preset?.apiLabel || step.apiUsed) && (
        <div className="flex items-start gap-3 border-t border-line px-4 py-2">
          <span className="mt-2 w-28 shrink-0 text-xs font-medium text-muted">{preset?.apiLabel || 'API used'}</span>
          <div className="flex-1">
            <AutoText
              value={step.apiUsed}
              onChange={(e) => actions.setApi(e.target.value)}
              // Pasted OIP text is cleaned at once: base URL only / labelled SFTP details with the password hidden.
              onPaste={(e) => {
                const t = e.currentTarget
                const pasted = e.clipboardData.getData('text')
                if (!pasted) return
                e.preventDefault()
                const next = t.value.slice(0, t.selectionStart) + pasted + t.value.slice(t.selectionEnd)
                actions.setApi(normalizeApiUsed(next, preset?.apiLabel ?? ''))
              }}
              onBlur={() => {
                const clean = normalizeApiUsed(step.apiUsed, preset?.apiLabel ?? '')
                if (clean !== step.apiUsed) actions.setApi(clean)
              }}
              placeholder={preset?.apiLabel === 'SFTP connection' ? 'Paste user|password|host|port|/path|folders… from OIP' : preset?.apiLabel === 'DB connection' ? 'Database type, host, port, database / schema (passwords are masked in the sheet)' : 'Paste the URL from OIP; settings and parameters are removed'}
              className="py-1.5 font-mono text-xs"
            />
          </div>
        </div>
      )}

      <div className="border-t border-line">
        {step.cases.map((c) => (
          <CaseRow
            key={c.id}
            c={c}
            repeated={repeatedOf(c.tcId)}
            images={c.evidence.map((id) => evidence.get(id)).filter((e): e is Evidence => !!e)}
            uses={imageUses}
            expanded={expanded.has(c.id)}
            active={activeCase === c.id}
            onActivate={() => onActivateCase(c.id)}
            onToggle={() => onToggleCase(c.id)}
            nav={expanded.has(c.id) ? caseNav?.(c.id) : undefined}
            onLinkImage={onLinkImage}
            onChange={(p) => actions.updateCase(c.id, p)}
            onRemove={() => actions.removeCase(c.id)}
            onAddImages={(f) => actions.addImages(c.id, f)}
            onRemoveImage={(id) => actions.removeImage(c.id, id)}
            onMaskImage={(img) => actions.maskImage(c.id, img)}
            onViewImage={onViewImage}
            moves={{
              steps,
              currentStepId: step.id,
              onDropCase: (id, copy) => actions.dropCase(id, c.id, copy),
              onCopy: () => actions.copyCase(c.id),
              onDuplicate: () => actions.duplicateCase(c.id),
              onMoveTo: (stepId) => actions.moveCaseTo(c.id, stepId),
            }}
          />
        ))}
        {!step.cases.length && <p className="px-4 py-3 text-sm text-faint">No test cases — this step is left out of the sheet.</p>}
      </div>

      <div
        ref={addRef}
        className={cx('relative flex items-center gap-1 border-t border-line px-2 py-1.5', endOver && 'bg-primary-soft/40 shadow-[inset_0_2px_0_var(--color-primary)]')}
        onDragOver={(e) => { if (e.dataTransfer.types.includes(DND_CASE)) { e.preventDefault(); e.dataTransfer.dropEffect = copyKey(e) ? 'copy' : 'move'; setEndOver(true) } }}
        onDragLeave={() => setEndOver(false)}
        onDrop={(e) => { if (!e.dataTransfer.types.includes(DND_CASE)) return; e.preventDefault(); setEndOver(false); actions.dropCase(e.dataTransfer.getData(DND_CASE), null, copyKey(e)) }}
      >
        <button onClick={() => (extras.length ? setAddMenu(!addMenu) : actions.addCase(blankCase(familyPrefix ? nextTcId(familyPrefix, allTcIds) : '')))} className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium text-primary hover:bg-hover">
          <Plus size={16} /> Add test case {extras.length > 0 && <ChevronDown size={14} />}
        </button>
        {copied && (
          <button onClick={() => actions.pasteCase()} className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium text-primary hover:bg-hover" title="Paste the copied test case at the end of this step">
            <ClipboardPaste size={16} /> Paste {copied}
          </button>
        )}
        {endOver && <span className="ml-auto pr-2 text-xs text-primary">Drop here to add at the end of this step</span>}
        {addMenu && (
          <div className="qa-menu-up absolute bottom-11 left-2 z-20 w-96 origin-bottom-left rounded-lg bg-white py-2 shadow-[0_2px_6px_2px_rgba(0,0,0,.15)]">
            {extras.map((x) => (
              <button key={x.tcId} onClick={() => { actions.addCase(caseFrom(x)); setAddMenu(false) }} className="flex w-full gap-3 px-4 py-2 text-left text-sm hover:bg-hover">
                <span className="w-28 shrink-0 font-mono text-xs leading-5 text-primary">{x.tcId}</span>
                <span className="text-muted">{x.input || x.expected.split('\n')[0]}</span>
              </button>
            ))}
            <div className="my-1 border-t border-line" />
            <button onClick={() => { actions.addCase(blankCase(familyPrefix ? nextTcId(familyPrefix, allTcIds) : '')); setAddMenu(false) }} className="w-full px-4 py-2 text-left text-sm hover:bg-hover">Blank test case</button>
          </div>
        )}
      </div>
    </section>
  )
}

function MenuBtn({ icon, children, onClick, disabled }: { icon: ReactNode; children: ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button disabled={disabled} onClick={onClick} className="flex w-full items-center gap-3 px-4 py-2 text-sm hover:bg-hover disabled:opacity-40">
      <span className="text-muted">{icon}</span>
      {children}
    </button>
  )
}
