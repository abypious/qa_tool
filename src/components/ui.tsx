import { useEffect, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode, type TextareaHTMLAttributes } from 'react'
import { useOwnerNames } from '../lib/auth.ts'
import { X } from 'lucide-react'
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
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal className={cx('flex max-h-[92vh] w-full flex-col rounded-3xl bg-surface shadow-2xl', wide ? 'max-w-[1400px]' : 'max-w-xl')}>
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

export function Toast({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  useEffect(() => {
    const t = setTimeout(onClose, 6000)
    return () => clearTimeout(t)
  }, [onClose, children])
  return (
    <div className="fixed bottom-6 left-6 z-[60] flex max-w-md items-center gap-4 rounded-lg bg-[#303030] px-5 py-3.5 text-sm text-white shadow-xl">
      <div className="flex-1">{children}</div>
      <button onClick={onClose} aria-label="Dismiss" className="text-white/80 hover:text-white"><X size={18} /></button>
    </div>
  )
}

// ───────── Skeletons: grey shapes where content is about to appear, so waiting does not look like nothing happens ─────────

export function Skeleton({ className, style }: { className?: string; style?: CSSProperties }) {
  return <div aria-hidden className={cx('animate-pulse rounded-md bg-[#e8eaed]', className)} style={style} />
}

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
