import { useState } from 'react'
import { BookOpen, GripVertical, Lock, PanelLeftClose, Plus, Search } from 'lucide-react'
import { GROUPS, useLibrary } from '../lib/library.ts'
import { PresetIcon } from './PresetIcon.tsx'
import { cx } from './ui.tsx'

export const DND_PRESET = 'application/x-qa-preset'
export const DND_STEP = 'application/x-qa-step'

export function LibraryPanel({ onAdd, onDragState, hide = [] }: { onAdd: (presetId: string) => void; onDragState: (dragging: boolean) => void; /** Groups not offered here. */ hide?: string[] }) {
  const [q, setQ] = useState('')
  const { all } = useLibrary()
  const match = (s: string) => s.toLowerCase().includes(q.toLowerCase())
  // Folded away to give the sheet more room; remembered in this browser.
  const [open, setOpen] = useState(() => localStorage.getItem(OPEN_KEY) !== '0')
  const toggle = (v: boolean) => { setOpen(v); try { localStorage.setItem(OPEN_KEY, v ? '1' : '0') } catch { /* private mode */ } }
  return (
    <aside
      aria-label="Step library"
      className={cx('relative shrink-0 overflow-hidden border-r border-line bg-surface transition-[width] duration-300 ease-[cubic-bezier(.2,0,0,1)] motion-reduce:transition-none', open ? 'w-72' : 'w-14')}
    >
      {/* Folded: a slim strip; the whole strip opens the library. */}
      <button
        onClick={() => toggle(true)}
        aria-label="Show step library"
        aria-expanded={false}
        tabIndex={open ? -1 : 0}
        className={cx('absolute inset-0 flex flex-col items-center gap-3 pt-4 text-muted transition-opacity duration-200 hover:bg-hover hover:text-ink', open ? 'pointer-events-none opacity-0' : 'opacity-100 delay-100')}
        title="Show step library"
      >
        <span className="grid h-9 w-9 place-items-center rounded-full bg-primary-soft text-primary"><BookOpen size={18} /></span>
        <span className="text-xs font-medium tracking-wide [writing-mode:vertical-rl]">Step library</span>
      </button>

      {/* Open: fixed width inside, so nothing reflows while the panel slides. */}
      <div className={cx('flex h-full w-72 flex-col transition-opacity duration-200', open ? 'opacity-100 delay-100' : 'pointer-events-none opacity-0')} aria-hidden={!open} inert={!open}>
      <div className="px-4 pt-4 pb-2">
        <div className="flex items-center gap-2">
          <div className="text-sm font-medium">Step library</div>
          <button onClick={() => toggle(false)} aria-label="Hide step library" aria-expanded title="Hide step library" className="ml-auto grid h-8 w-8 place-items-center rounded-full text-muted hover:bg-hover hover:text-ink">
            <PanelLeftClose size={18} />
          </button>
        </div>
        <div className="mt-0.5 text-xs text-faint">Drag a step into the sheet, or click +. <a href="#/library" className="text-primary hover:underline">Edit library</a></div>
        <div className="mt-3 flex h-9 items-center gap-2 rounded-full bg-pill px-3">
          <Search size={16} className="text-muted" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a step" className="flex-1 bg-transparent text-sm outline-none" />
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-3 pb-4">
        {GROUPS.filter((g) => !hide.includes(g)).map((g) => {
          const items = all.filter((p) => p.group === g && (!q || match(p.name) || match(p.description) || match(p.owner ?? '')))
          if (!items.length) return null
          return (
            <div key={g} className="mt-3">
              <div className="px-1 pb-1 text-[11px] font-medium tracking-wide text-faint uppercase">{g}</div>
              <div className="space-y-1.5">
                {items.map((p) => (
                  <div
                    key={p.id}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData(DND_PRESET, p.id)
                      e.dataTransfer.effectAllowed = 'copy'
                      onDragState(true)
                    }}
                    onDragEnd={() => onDragState(false)}
                    className="group flex cursor-grab items-center gap-2.5 rounded-xl border border-line bg-white p-2 hover:border-primary/40 hover:shadow-sm active:cursor-grabbing"
                  >
                    <GripVertical size={14} className="shrink-0 text-line group-hover:text-faint" />
                    <PresetIcon id={p.id} size="sm" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1 truncate text-sm">{p.name}{p.builtIn && <Lock size={11} className="shrink-0 text-faint" aria-label="Standard step" />}</div>
                      <div className="truncate text-[11px] text-faint">{p.cases.length} test case{p.cases.length === 1 ? '' : 's'}{p.extras.length ? ` + ${p.extras.length} optional` : ''}{p.owner ? ` · ${p.owner}` : ''}</div>
                    </div>
                    <button onClick={() => onAdd(p.id)} aria-label={`Add ${p.name}`} title="Add to the end" className="grid h-7 w-7 place-items-center rounded-full text-primary opacity-0 group-hover:opacity-100 hover:bg-hover focus:opacity-100">
                      <Plus size={16} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )
        })}
      </div>
      </div>
    </aside>
  )
}

const OPEN_KEY = 'qa.libraryPanel.open'
