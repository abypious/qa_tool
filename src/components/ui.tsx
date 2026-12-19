import { useEffect, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode, type TextareaHTMLAttributes } from 'react'
import { signOut, useMe, useOwnerNames } from '../lib/auth.ts'
import { Avatar } from './Avatar.tsx'
import { Check, Loader2, LogOut, UserRound, X } from 'lucide-react'
import type { Status } from '../lib/types.ts'

const cx = (...c: (string | false | undefined | null)[]) => c.filter(Boolean).join(' ')
export { cx }

type Variant = 'primary' | 'tonal' | 'text' | 'outline'
export function Button({ variant = 'text', icon, children, className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; icon?: ReactNode }) {
  return (
    <button
      {...p}
      className={cx(
        'inline-flex h-9 items-center gap-2 rounded-full px-4 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        variant === 'primary' && 'bg-primary text-white hover:bg-[#0842a0] hover:shadow',
        variant === 'tonal' && 'bg-primary-soft text-[#001d35] hover:shadow',
        variant === 'outline' && 'border border-line text-primary hover:bg-hover',
        variant === 'text' && 'text-primary hover:bg-hover',
        className,
      )}
    >
      {icon}
      {children}
    </button>
  )
}

export function IconButton({ label, children, className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button {...p} aria-label={label} title={label} className={cx('grid h-9 w-9 shrink-0 place-items-center rounded-full text-muted hover:bg-hover disabled:opacity-40', className)}>
      {children}
    </button>
  )
}

export const STATUS_STYLE: Record<Exclude<Status, ''>, string> = {
  Passed: 'bg-pass-soft text-pass',
  'Partially passed': 'bg-part-soft text-part',
  Failed: 'bg-fail-soft text-fail',
}

export function StatusPill({ status }: { status: Status }) {
  if (!status) return <span className="rounded-full bg-pill px-2.5 py-0.5 text-xs text-faint">Not run</span>
  return <span className={cx('rounded-full px-2.5 py-0.5 text-xs font-medium', STATUS_STYLE[status])}>{status}</span>
}

/** Textarea that grows with its content. */
export function AutoText({ className, value, maxHeight = 420, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement> & { value: string; maxHeight?: number }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight + 2, maxHeight)}px`
  }, [value, maxHeight])
  return (
    <textarea
      ref={ref}
      rows={1}
      value={value}
      {...p}
      className={cx('w-full rounded-lg border border-line bg-white px-3 py-2 text-sm leading-5 placeholder:text-faint focus:border-primary focus:outline-none', className)}
    />
  )
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-muted">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-faint">{hint}</span>}
    </label>
  )
}

/** Owner picker: the team list, plus the current name if it is someone else. */
export function OwnerSelect({ value, onChange, className }: { value: string; onChange: (v: string) => void; className?: string }) {
  const names: string[] = [...useOwnerNames()]
  if (value && !names.includes(value)) names.push(value)
  return (
    <select className={cx(inputCls, 'px-2', className)} value={value} onChange={(e) => onChange(e.target.value)}>
      {names.map((n) => <option key={n}>{n}</option>)}
    </select>
  )
}

export const inputCls = 'h-10 w-full rounded-lg border border-line bg-white px-3 text-sm placeholder:text-faint focus:border-primary focus:outline-none'

export function Dialog({ title, onClose, children, footer, wide }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return (
    // A click outside does not close it: work in a dialog (a lookup, typed details) is easily lost that way.
    <div className="qa-backdrop fixed inset-0 z-50 grid place-items-center bg-black/40 p-4">
      <div role="dialog" aria-modal className={cx('qa-dialog flex max-h-[92vh] w-full flex-col rounded-3xl bg-surface shadow-2xl', wide ? 'max-w-[1400px]' : 'max-w-xl')}>
        <div className="flex items-center gap-3 px-6 pt-5 pb-3">
          <h2 className="flex-1 text-[22px] text-ink">{title}</h2>
          <IconButton label="Close" onClick={onClose}><X size={20} /></IconButton>
        </div>
        <div className="min-h-0 flex-1 overflow-auto px-6 pb-4">{children}</div>
        {footer && <div className="flex items-center justify-end gap-2 border-t border-line px-6 py-3">{footer}</div>}
      </div>
    </div>
  )
}

/** What a confirmation asks; `run` may be async (the dialog shows it working and any error it throws). */
export interface Confirm {
  title: ReactNode; body?: ReactNode; confirm: string; busyLabel?: string; run: () => void | Promise<void>
  /** Red confirm button (default) for removing things; false for a change that keeps everything. */
  danger?: boolean
}

/** "Are you sure?" before something that cannot be undone. */
export function ConfirmDialog({ ask, onClose }: { ask: Confirm; onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const go = async () => {
    setBusy(true); setErr('')
    try { await ask.run(); onClose() } catch (e) { setErr((e as Error).message); setBusy(false) }
  }
  return (
    <Dialog
      title={ask.title}
      onClose={() => { if (!busy) onClose() }}
      footer={<>
        {err && <span className="mr-auto text-sm text-fail">{err}</span>}
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="primary" className={ask.danger === false ? undefined : 'bg-fail hover:bg-[#a50e0e]'} disabled={busy} onClick={() => void go()} icon={busy ? <Loader2 size={16} className="animate-spin" /> : undefined} autoFocus>
          {busy ? ask.busyLabel ?? `${ask.confirm}…` : ask.confirm}
        </Button>
      </>}
    >
      {ask.body && <div className="text-sm text-muted">{ask.body}</div>}
    </Dialog>
  )
}

export function Toast({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  useEffect(() => {
    const t = setTimeout(onClose, 6000)
    return () => clearTimeout(t)
  }, [onClose, children])
  return (
    <div key={String(children)} className="qa-toast fixed bottom-6 left-6 z-[60] flex max-w-md items-center gap-4 rounded-lg bg-[#303030] px-5 py-3.5 text-sm text-white shadow-xl" role="status">
      <div className="flex-1">{children}</div>
      <button onClick={onClose} aria-label="Dismiss" className="text-white/80 hover:text-white"><X size={18} /></button>
    </div>
  )
}

// ───────── Skeletons: grey shapes where content is about to appear, so waiting does not look like nothing happens ─────────

export function Skeleton({ className, style }: { className?: string; style?: CSSProperties }) {
  return <div aria-hidden className={cx('animate-pulse rounded-md bg-[#e8eaed]', className)} style={style} />
}

export interface WaitStage { label: string; detail?: string }
/** What is said while a stage has been running for that many seconds. */
export type WaitHint = [seconds: number, text: string]
export interface Wait { title: string; stages: WaitStage[]; /** index of the running stage */ at: number; hints?: WaitHint[] }

/**
 * A wait that says what is happening: the stages of the work (done, running, still to come), how
 * long the running one has taken, and what that means when it gets long. `children` is a preview
 * of what will appear.
 */
export function WaitPanel({ wait, children, compact }: { wait: Wait; children?: ReactNode; compact?: boolean }) {
  const [secs, setSecs] = useState(0)
  useEffect(() => {
    setSecs(0)
    const t0 = Date.now()
    const id = setInterval(() => setSecs(Math.floor((Date.now() - t0) / 1000)), 500)
    return () => clearInterval(id)
  }, [wait.at, wait.title])
  const hint = [...(wait.hints ?? [])].reverse().find(([s]) => secs >= s)?.[1]
  return (
    <div role="status" aria-live="polite" aria-label={wait.title} className={cx('rounded-2xl border border-line bg-white', compact ? 'p-3' : 'p-4')}>
      <div className="mb-2 flex items-center gap-2 text-sm font-medium">
        <Loader2 size={16} className="animate-spin text-primary" />
        <span className="flex-1">{wait.title}</span>
        {secs >= 2 && <span className="text-xs font-normal tabular-nums text-faint">{secs} s</span>}
      </div>
      <ol className="space-y-1.5">
        {wait.stages.map((st, i) => {
          const state = i < wait.at ? 'done' : i === wait.at ? 'now' : 'todo'
          return (
            <li key={i} className="flex items-start gap-2 text-sm" data-stage={state}>
              <span className={cx('mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full', state === 'done' ? 'bg-pass text-white' : state === 'now' ? 'border-2 border-primary' : 'border border-line')}>
                {state === 'done' && <Check size={11} strokeWidth={3} />}
                {state === 'now' && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary" />}
              </span>
              <span className={cx(state === 'todo' && 'text-faint', state === 'done' && 'text-muted')}>
                {st.label}
                {st.detail && state === 'now' && <span className="block text-xs text-muted">{st.detail}</span>}
              </span>
            </li>
          )
        })}
      </ol>
      {hint && <p className="mt-2 rounded-lg bg-canvas px-2.5 py-1.5 text-xs text-muted">{hint}</p>}
      {children && <div className="mt-3">{children}</div>}
    </div>
  )
}
/** Lets the browser paint before going on; a hidden tab paints nothing, so it never waits more than 100 ms. */
export const nextFrame = () => new Promise<void>((r) => {
  const t = setTimeout(r, 100)
  requestAnimationFrame(() => setTimeout(() => { clearTimeout(t); r() }, 0))
})

/** Rows of the sheet list while it loads. */
export function SkeletonRows({ rows = 6 }: { rows?: number }) {
  return (
    <div role="status" aria-label="Loading QA sheets" className="divide-y divide-line">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-4 px-4 py-3.5">
          <Skeleton className="h-5 w-5 shrink-0" />
          <Skeleton className="h-4" style={{ width: `${34 - (i % 3) * 5}%` }} />
          <Skeleton className="ml-auto h-4 w-24" />
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-2 w-36 rounded-full" />
          <Skeleton className="h-4 w-28" />
        </div>
      ))}
    </div>
  )
}

/** The sheet editor's layout while a QA sheet opens. */
export function BuilderSkeleton() {
  return (
    <div role="status" aria-label="Opening QA sheet" className="flex h-full flex-col">
      <div className="flex h-16 shrink-0 items-center gap-3 border-b border-line bg-surface px-4">
        <Skeleton className="h-7 w-7 rounded-full" />
        <Skeleton className="h-7 w-7" />
        <div className="space-y-1.5"><Skeleton className="h-4 w-80" /><Skeleton className="h-3 w-28" /></div>
        <Skeleton className="ml-auto h-9 w-28 rounded-full" />
        <Skeleton className="h-9 w-24 rounded-full" />
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="hidden w-72 shrink-0 space-y-2.5 border-r border-line p-4 md:block">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-9 w-full rounded-full" />
          {Array.from({ length: 7 }, (_, i) => <Skeleton key={i} className="h-14 w-full rounded-xl" />)}
        </div>
        <div className="mx-auto w-full max-w-7xl space-y-3 px-6 py-5">
          <div className="space-y-3 rounded-2xl border border-line bg-surface p-4">
            <div className="grid grid-cols-3 gap-3"><Skeleton className="h-10" /><Skeleton className="col-span-2 h-10" /></div>
            <div className="grid grid-cols-4 gap-3">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-10" />)}</div>
          </div>
          {[4, 3, 5].map((n, s) => (
            <div key={s} className="overflow-hidden rounded-2xl border border-l-4 border-line bg-surface">
              <div className="flex items-center gap-2 bg-[#f8f9fa] px-3 py-2.5"><Skeleton className="h-8 w-8 rounded-xl" /><Skeleton className="h-4 w-24" /><Skeleton className="h-4 w-32" /></div>
              {Array.from({ length: n }, (_, i) => (
                <div key={i} className="flex items-center gap-3 border-t border-line px-4 py-2.5">
                  <Skeleton className="h-3.5 w-28" /><Skeleton className="h-3.5 flex-1" style={{ maxWidth: `${60 - i * 7}%` }} /><Skeleton className="ml-auto h-6 w-36 rounded-full" />
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

/** The app frame while sign-in is checked. */
export function AppSkeleton() {
  return (
    <div role="status" aria-label="Loading" className="flex h-full">
      <div className="hidden w-64 shrink-0 space-y-3 p-4 md:block">
        <Skeleton className="h-8 w-36" />
        <Skeleton className="h-12 w-40 rounded-2xl" />
        {Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-8 w-full rounded-full" />)}
      </div>
      <div className="flex-1 space-y-4 p-6">
        <Skeleton className="h-11 w-full max-w-xl rounded-full" />
        <div className="rounded-2xl border border-line bg-surface"><SkeletonRows /></div>
      </div>
    </div>
  )
}

// ───────── Sortable tables: click a column name to sort by it, again to reverse ─────────

export type Sort = { key: string; dir: 'asc' | 'desc' } | null

/** The sort of one table, remembered in this browser. `fallback` is the order before any column is clicked. */
export function useSort(table: string, fallback: Sort = null): [Sort, (key: string, firstDir?: 'asc' | 'desc') => void] {
  const storeKey = `qa.sort.${table}`
  const [sort, setSort] = useState<Sort>(() => {
    try { return (JSON.parse(localStorage.getItem(storeKey) ?? 'null') as Sort) ?? fallback } catch { return fallback }
  })
  const toggle = (key: string, firstDir: 'asc' | 'desc' = 'asc') => setSort((s) => {
    const next: Sort = s?.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: firstDir }
    localStorage.setItem(storeKey, JSON.stringify(next))
    return next
  })
  return [sort, toggle]
}

/** Sorted copy: numbers by value, text alphabetically (numbers inside text in order: Sheet2 before Sheet10); blanks last. */
export function sortRows<T>(rows: T[], sort: Sort, value: (row: T, key: string) => string | number | null | undefined): T[] {
  if (!sort) return rows
  const sign = sort.dir === 'asc' ? 1 : -1
  return [...rows].sort((a, b) => {
    const x = value(a, sort.key), y = value(b, sort.key)
    const xe = x === null || x === undefined || x === '', ye = y === null || y === undefined || y === ''
    if (xe || ye) return xe && ye ? 0 : xe ? 1 : -1
    if (typeof x === 'number' && typeof y === 'number') return (x - y) * sign
    return String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' }) * sign
  })
}

/** A column heading that sorts its table. */
export function SortTh({ label, k, sort, onSort, firstDir, className, align }: {
  label: string
  k: string
  sort: Sort
  onSort: (key: string, firstDir?: 'asc' | 'desc') => void
  /** Direction of the first click (dates and counts: newest / biggest first). */
  firstDir?: 'asc' | 'desc'
  className?: string
  align?: 'right'
}) {
  const on = sort?.key === k
  return (
    <th className={cx('font-medium', className)} aria-sort={on ? (sort!.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button
        onClick={() => onSort(k, firstDir)}
        title={`Sort by ${label.toLowerCase()}`}
        className={cx('group/sort inline-flex items-center gap-1 rounded-md py-0.5 hover:text-primary', align === 'right' && 'flex-row-reverse', on && 'text-primary')}
      >
        {label}
        <span className={cx('text-[11px] leading-none', on ? 'opacity-100' : 'opacity-0 group-hover/sort:opacity-50')}>{on && sort!.dir === 'desc' ? '▼' : '▲'}</span>
      </button>
    </th>
  )
}

const ROLE_LABEL = { admin: 'Admin', member: 'Member', reviewer: 'Client reviewer' } as const
/** The signed-in person, top right: a round badge that opens their name, email, role and Sign out. */
export function ProfileMenu() {
  const me = useMe()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const outside = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('mousedown', outside)
    window.addEventListener('keydown', esc)
    return () => { window.removeEventListener('mousedown', outside); window.removeEventListener('keydown', esc) }
  }, [open])
  if (!me) return null
  const badge = (size: string) => <Avatar who={me} size={size} />
  return (
    <div ref={box} className="relative">
      <button onClick={() => setOpen(!open)} aria-label={`Account: ${me.name}`} aria-expanded={open} title={`${me.name}\n${me.email}`}
        className={cx('rounded-full p-1 hover:bg-hover', open && 'bg-hover')}>
        {badge('h-9 w-9')}
      </button>
      {open && (
        <div role="dialog" aria-label="Account" className="qa-menu absolute top-full right-0 z-40 mt-2 w-72 rounded-3xl bg-white p-4 text-center shadow-[0_2px_6px_2px_rgba(0,0,0,.15),0_1px_2px_rgba(0,0,0,.3)]">
          <div className="mx-auto w-fit">{badge('h-20 w-20')}</div>
          <div className="mt-2 truncate text-base">{me.name}</div>
          <div className="truncate text-sm text-muted">{me.email}</div>
          <span className="mt-2 inline-block rounded-full bg-[#e8f0fe] px-2.5 py-0.5 text-xs text-[#1967d2]">{ROLE_LABEL[me.role]}</span>
          <a href="#/profile" onClick={() => setOpen(false)} className="mt-4 flex w-full items-center justify-center gap-2 rounded-full bg-primary py-2 text-sm font-medium text-white hover:bg-[#0842a0]">
            <UserRound size={16} /> Your profile
          </a>
          <button onClick={() => void signOut()} className="mt-2 flex w-full items-center justify-center gap-2 rounded-full border border-line py-2 text-sm font-medium hover:bg-hover">
            <LogOut size={16} /> Sign out
          </button>
        </div>
      )}
    </div>
  )
}

/**
 * A section that opens and closes smoothly (its height glides, nothing below it jumps). Its content is
 * only rendered while open or closing, so closed sections cost nothing.
 */
export function Collapse({ open, children, className }: { open: boolean; children: ReactNode; className?: string }) {
  const [render, setRender] = useState(open)
  const [shown, setShown] = useState(open)
  const [settled, setSettled] = useState(open)
  useEffect(() => {
    if (open) {
      setRender(true)
      // Drawn closed first, then opened on the next frames, so the change animates.
      let b = 0
      const a = requestAnimationFrame(() => { b = requestAnimationFrame(() => setShown(true)) })
      const done = setTimeout(() => setSettled(true), 360) // in case the browser skips the transition
      return () => { cancelAnimationFrame(a); cancelAnimationFrame(b); clearTimeout(done) }
    }
    setSettled(false)
    setShown(false)
    const t = setTimeout(() => setRender(false), 280)
    return () => clearTimeout(t)
  }, [open])
  if (!render) return null
  return (
    <div className={cx('qa-collapse', className)} data-open={shown} data-settled={settled && shown}
      onTransitionEnd={(e) => { if (e.target === e.currentTarget && e.propertyName === 'grid-template-rows') setSettled(shown) }}>
      <div>{children}</div>
    </div>
  )
}
