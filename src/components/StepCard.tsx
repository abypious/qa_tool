import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, ChevronDown, Copy, GripVertical, MoreVertical, Plus, Trash2 } from 'lucide-react'
import { CaseRow } from './CaseRow.tsx'
import { PresetIcon } from './PresetIcon.tsx'
import { DND_STEP } from './LibraryPanel.tsx'
import { cx, IconButton } from './ui.tsx'
import { blankCase, caseFrom, nextTcId, presetById } from '../lib/library.ts'
import type { Evidence, Step, TestCase } from '../lib/types.ts'

export interface StepActions {
  rename: (title: string) => void
  setApi: (v: string) => void
  addCase: (c: TestCase) => void
  updateCase: (caseId: string, patch: Partial<TestCase>) => void
  removeCase: (caseId: string) => void
  addImages: (caseId: string, files: File[]) => void
  removeImage: (caseId: string, evId: string) => void
  remove: () => void
  duplicate: () => void
  move: (delta: -1 | 1) => void
}

export function StepCard({ step, number, isFirst, isLast, allTcIds, evidence, expanded, onToggleCase, onViewImage, onDragState, actions }: {
  step: Step
  number: number | null
  isFirst: boolean
  isLast: boolean
  allTcIds: string[]
  evidence: Map<string, Evidence>
  expanded: Set<string>
  onToggleCase: (id: string) => void
  onViewImage: (e: Evidence) => void
  onDragState: (dragging: boolean) => void
  actions: StepActions
}) {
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

  const done = step.cases.filter((c) => c.status).length
  const extras = (preset?.extras ?? []).filter((x) => !step.cases.some((c) => c.tcId === x.tcId))
  const familyPrefix = step.presetId === 'requirement' ? 'TC_REQ_' : step.presetId === 'mapping' ? 'TC_MAP_' : step.presetId === 'job' ? 'TC_JOB_' : ''

  return (
    <section
      draggable={draggable}
      onDragStart={(e) => { e.dataTransfer.setData(DND_STEP, step.id); e.dataTransfer.effectAllowed = 'move'; onDragState(true) }}
      onDragEnd={() => { setDraggable(false); onDragState(false) }}
      className="rounded-2xl border border-line bg-surface"
    >
      <header className="flex items-center gap-2 py-2 pr-2 pl-1">
        <span
          onMouseDown={() => setDraggable(true)}
          onMouseUp={() => setDraggable(false)}
          className="grid h-8 w-6 cursor-grab place-items-center text-faint hover:text-muted active:cursor-grabbing"
          title="Drag to reorder"
        >
          <GripVertical size={16} />
        </span>
        <PresetIcon id={step.presetId} size="sm" />
        <span className={cx('rounded-md px-1.5 py-0.5 text-xs font-medium', number ? 'bg-primary-soft text-[#001d35]' : 'bg-pill text-muted')}>
          {number ? `Step ${number}` : 'Check'}
        </span>
        <input
          value={step.title}
          onChange={(e) => actions.rename(e.target.value)}
          aria-label="Step label"
          className="w-40 rounded-md border border-transparent px-1.5 py-1 text-[15px] font-medium hover:border-line focus:border-primary focus:outline-none"
        />
        <span className="hidden truncate text-xs text-faint lg:inline">{preset?.name}</span>
        <span className="ml-auto text-xs text-muted">{done}/{step.cases.length} done</span>
        <div className="relative" ref={menuRef}>
          <IconButton label="Step actions" onClick={() => setMenu(!menu)}><MoreVertical size={18} /></IconButton>
          {menu && (
            <div className="absolute top-10 right-0 z-20 w-48 rounded-lg bg-white py-2 shadow-[0_2px_6px_2px_rgba(0,0,0,.15)]">
              <MenuBtn icon={<ArrowUp size={16} />} disabled={isFirst} onClick={() => { actions.move(-1); setMenu(false) }}>Move up</MenuBtn>
              <MenuBtn icon={<ArrowDown size={16} />} disabled={isLast} onClick={() => { actions.move(1); setMenu(false) }}>Move down</MenuBtn>
              <MenuBtn icon={<Copy size={16} />} onClick={() => { actions.duplicate(); setMenu(false) }}>Duplicate step</MenuBtn>
              <MenuBtn icon={<Trash2 size={16} />} onClick={() => { actions.remove(); setMenu(false) }}>Remove step</MenuBtn>
            </div>
          )}
        </div>
      </header>

      {(preset?.apiLabel || step.apiUsed) && (
        <div className="flex items-center gap-3 border-t border-line px-4 py-2">
          <span className="w-28 shrink-0 text-xs font-medium text-muted">{preset?.apiLabel || 'API used'}</span>
          <input
            value={step.apiUsed}
            onChange={(e) => actions.setApi(e.target.value)}
            placeholder={preset?.apiLabel === 'SFTP connection' ? 'user|*****|host|22|/path|New|Processed|InProcess' : 'https://…'}
            className="h-8 flex-1 rounded-lg border border-line bg-white px-2.5 font-mono text-xs focus:border-primary focus:outline-none"
          />
        </div>
      )}

      <div className="border-t border-line">
        {step.cases.map((c) => (
          <CaseRow
            key={c.id}
            c={c}
            images={c.evidence.map((id) => evidence.get(id)).filter((e): e is Evidence => !!e)}
            expanded={expanded.has(c.id)}
            onToggle={() => onToggleCase(c.id)}
            onChange={(p) => actions.updateCase(c.id, p)}
            onRemove={() => actions.removeCase(c.id)}
            onAddImages={(f) => actions.addImages(c.id, f)}
            onRemoveImage={(id) => actions.removeImage(c.id, id)}
            onViewImage={onViewImage}
          />
        ))}
        {!step.cases.length && <p className="px-4 py-3 text-sm text-faint">No test cases — this step is left out of the sheet.</p>}
      </div>

      <div ref={addRef} className="relative border-t border-line px-2 py-1.5">
        <button onClick={() => (extras.length ? setAddMenu(!addMenu) : actions.addCase(blankCase(familyPrefix ? nextTcId(familyPrefix, allTcIds) : '')))} className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium text-primary hover:bg-hover">
          <Plus size={16} /> Add test case {extras.length > 0 && <ChevronDown size={14} />}
        </button>
        {addMenu && (
          <div className="absolute bottom-11 left-2 z-20 w-96 rounded-lg bg-white py-2 shadow-[0_2px_6px_2px_rgba(0,0,0,.15)]">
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
